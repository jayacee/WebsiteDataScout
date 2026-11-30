/**
 * Creates, runs, pauses, resumes and stops extraction jobs. Job state is persisted in
 * chrome.storage.local after every step; in-memory state is only the control signals
 * of jobs running in this service worker instance.
 */

import type { ExtractionConfig, ScrapeJob } from '../types/scrape-job';
import type { DomExtractResult } from '../types/messages';
import { createId } from '../shared/paths';
import { getJob, getJobs, removeJob, saveJob } from '../storage/jobs';
import { addRecords, deleteRecords, getDedupeKeys } from '../storage/database';
import { runApiJob, logTo, type ControlSignal } from '../scraper/scraper-engine';
import { runDomJob } from '../scraper/dom-scraper';
import { initialCursorState } from '../scraper/pagination-engine';
import { extensionTransport, pageTransport } from '../scraper/api-client';
import { sleep } from '../scraper/rate-limiter';
import { parseInWorker } from './offscreen-client';
import { sendToTab, waitForTabComplete, ensureContentScript, pollTabComplete } from './tab-bridge';

const controls = new Map<string, ControlSignal>();
let keepAlive: ReturnType<typeof setInterval> | null = null;

/** Extension API calls reset the service worker idle timer while a job is running. */
function updateKeepAlive(): void {
  if (controls.size > 0 && !keepAlive) {
    keepAlive = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
  } else if (controls.size === 0 && keepAlive) {
    clearInterval(keepAlive);
    keepAlive = null;
  }
}

export function createJob(config: ExtractionConfig, isTest: boolean, scheduleId?: string): ScrapeJob {
  const now = new Date().toISOString();
  const warnings: string[] = [];
  let limits = { ...config.limits };
  if (isTest) limits = { ...limits, maxRequests: Math.min(2, limits.maxRequests), maxRecords: Math.min(100, limits.maxRecords) };
  const job: ScrapeJob = {
    jobId: createId('job'),
    status: 'pending',
    source: config.sourceOrigin,
    mode: config.mode,
    endpointId: config.mode === 'api' ? config.api?.endpointTemplate ?? '' : config.dom?.itemSelector ?? '',
    isTest,
    config: { ...config, limits },
    recordsCollected: 0,
    requestsCompleted: 0,
    requestsFailed: 0,
    duplicates: 0,
    pagesFetched: 0,
    state: initialCursorState(config.api?.pagination ?? { type: 'none', start: 0, end: null, increment: 1 }),
    scheduleId,
    warnings,
    log: [],
    createdAt: now,
    updatedAt: now,
  };
  logTo(job, 'info', isTest ? 'Test extraction created (limited to 2 requests).' : 'Extraction job created.');
  return job;
}

function domDeps(job: ScrapeJob) {
  const tabId = job.config.tabId;
  const dom = job.config.dom!;
  const navigate = async (url: string) => {
    const loaded = waitForTabComplete(tabId);
    await chrome.tabs.update(tabId, { url });
    await loaded;
    await ensureContentScript(tabId);
  };
  return {
    /** Multi-level scraping starts by opening the first URL of the list. */
    prepare: async () => {
      if (dom.pagination.type === 'url-list' && dom.pagination.urls?.length) await navigate(dom.pagination.urls[0]);
    },
    extractPage: async () => {
      const result = await sendToTab<DomExtractResult>(tabId, { type: 'dom:extract', config: { itemSelector: dom.itemSelector, fields: dom.fields } });
      return result;
    },
    paginate: async (pageIndex: number): Promise<{ ok: true } | { ok: false; reason: string }> => {
      const p = dom.pagination;
      if (p.type === 'next-click') {
        if (!p.nextSelector) return { ok: false, reason: 'No "next page" selector configured.' };
        let res: { ok: boolean; reason?: string };
        try {
          res = await sendToTab<{ ok: boolean; reason?: string }>(tabId, { type: 'dom:click', selector: p.nextSelector });
        } catch {
          // The click navigated to a new document, which closed the message channel.
          await pollTabComplete(tabId);
          await ensureContentScript(tabId);
          return { ok: true };
        }
        if (!res.ok) return { ok: false, reason: res.reason ?? 'Could not click the next-page control — stopping. Check the selector if more pages exist.' };
        return { ok: true };
      }
      if (p.type === 'scroll') {
        const res = await sendToTab<{ ok: boolean }>(tabId, { type: 'dom:scroll' });
        return res.ok ? { ok: true } : { ok: false, reason: 'Reached the bottom of the page.' };
      }
      if (p.type === 'url-list') {
        const next = p.urls?.[pageIndex];
        if (!next) return { ok: false, reason: `All ${p.urls?.length ?? 0} URLs were visited.` };
        await navigate(next);
        return { ok: true };
      }
      if (p.type === 'url-param') {
        if (!p.param) return { ok: false, reason: 'No URL parameter configured.' };
        const url = new URL(dom.pageUrl);
        url.searchParams.set(p.param, String(p.start + pageIndex * p.increment));
        const loaded = waitForTabComplete(tabId);
        await chrome.tabs.update(tabId, { url: url.toString() });
        await loaded;
        await ensureContentScript(tabId);
        return { ok: true };
      }
      return { ok: false, reason: 'No pagination configured.' };
    },
  };
}

async function execute(job: ScrapeJob): Promise<ScrapeJob> {
  controls.set(job.jobId, null);
  updateKeepAlive();
  const common = {
    storeRecords: addRecords,
    persist: saveJob,
    control: () => controls.get(job.jobId) ?? null,
    sleep,
    existingKeys: job.recordsCollected > 0 ? await getDedupeKeys(job.jobId) : [],
  };
  let result: ScrapeJob;
  try {
    if (job.mode === 'api') {
      const transport = job.config.api?.requestContext === 'page' ? pageTransport(job.config.tabId) : extensionTransport;
      result = await runApiJob(job, { ...common, transport, parse: parseInWorker });
    } else {
      result = await runDomJob(job, { ...common, ...domDeps(job) });
    }
  } catch (err) {
    result = (await getJob(job.jobId)) ?? job;
    result.status = 'failed';
    result.lastError = result.stopReason = `Unexpected error: ${err instanceof Error ? err.message : String(err)}`;
    logTo(result, 'error', result.lastError);
  } finally {
    controls.delete(job.jobId);
    updateKeepAlive();
  }
  await saveJob(result);
  return result;
}

/** Starts a job; `done` resolves with the finished job (used by schedules). */
export async function startJob(config: ExtractionConfig, isTest: boolean, scheduleId?: string): Promise<{ jobId: string; done: Promise<ScrapeJob> }> {
  const job = createJob(config, isTest, scheduleId);
  await saveJob(job);
  return { jobId: job.jobId, done: execute(job) };
}

export async function resumeJob(jobId: string): Promise<void> {
  if (controls.has(jobId)) {
    controls.set(jobId, null);
    return;
  }
  const job = await getJob(jobId);
  if (!job) throw new Error('Job not found.');
  if (!['paused', 'failed'].includes(job.status)) throw new Error(`A ${job.status} job cannot be resumed.`);
  void execute(job);
}

export async function pauseJob(jobId: string): Promise<void> {
  if (controls.has(jobId)) {
    controls.set(jobId, 'pause');
    return;
  }
  const job = await getJob(jobId);
  if (job?.status === 'running') await saveJob({ ...job, status: 'paused', stopReason: 'Paused by user.' });
}

export async function stopJob(jobId: string): Promise<void> {
  if (controls.has(jobId)) {
    controls.set(jobId, 'stop');
    return;
  }
  const job = await getJob(jobId);
  if (job && ['running', 'paused', 'pending'].includes(job.status)) await saveJob({ ...job, status: 'cancelled', stopReason: 'Stopped by user.' });
}

export async function deleteJob(jobId: string): Promise<void> {
  if (controls.has(jobId)) controls.set(jobId, 'stop');
  await deleteRecords(jobId);
  await removeJob(jobId);
}

/** After a service worker restart, jobs that were running are marked paused so the user can resume them. */
export async function recoverJobs(): Promise<void> {
  const jobs = await getJobs();
  for (const job of Object.values(jobs)) {
    if ((job.status === 'running' || job.status === 'pending') && !controls.has(job.jobId)) {
      const recovered = { ...job, status: 'paused' as const, stopReason: 'Interrupted when the background worker stopped. Press Resume to continue.' };
      logTo(recovered, 'warn', recovered.stopReason);
      await saveJob(recovered);
    }
  }
}
