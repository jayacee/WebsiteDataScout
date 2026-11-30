/**
 * Runs a multi-page DOM extraction: extract the current page, paginate (click next,
 * scroll, or change a URL parameter), repeat — bounded by page and record limits.
 */

import type { DomExtractResult } from '../types/messages';
import type { StoredRecord } from '../types/record';
import type { ScrapeJob } from '../types/scrape-job';
import { Deduplicator } from '../data/deduplicator';
import { logTo, type ControlSignal } from './scraper-engine';

export interface DomEngineDeps {
  /** Runs once before the first page (e.g. open the first URL of a list). */
  prepare?: () => Promise<void>;
  extractPage: () => Promise<DomExtractResult>;
  /** Moves to the next page. Returns a reason string if pagination is not possible. */
  paginate: (pageIndex: number) => Promise<{ ok: true } | { ok: false; reason: string }>;
  storeRecords: (records: StoredRecord[]) => Promise<void>;
  persist: (job: ScrapeJob) => Promise<void>;
  control: () => ControlSignal;
  sleep: (ms: number) => Promise<void>;
  existingKeys?: string[];
}

function finish(job: ScrapeJob, status: ScrapeJob['status'], reason: string): ScrapeJob {
  job.status = status;
  job.stopReason = reason;
  if (status === 'failed') job.lastError = reason;
  logTo(job, status === 'failed' ? 'error' : 'info', reason);
  return job;
}

export async function runDomJob(input: ScrapeJob, deps: DomEngineDeps): Promise<ScrapeJob> {
  const job: ScrapeJob = structuredClone(input);
  const dom = job.config.dom;
  if (!dom) return finish(job, 'failed', 'No page selector configured.');
  const { limits } = job.config;
  const urlList = dom.pagination.type === 'url-list';
  const maxPages = Math.min(dom.pagination.type === 'none' ? 1 : urlList ? dom.pagination.urls?.length ?? 0 : dom.pagination.maxPages, limits.maxRequests);
  const dedupe = new Deduplicator(job.config.dedupe.mode === 'none' ? { mode: 'record', keys: [] } : job.config.dedupe, deps.existingKeys ?? []);
  let pagesWithoutNew = 0;

  job.status = 'running';
  job.stopReason = undefined;
  logTo(job, 'info', job.pagesFetched > 0 ? `Resuming at page ${job.pagesFetched + 1}.` : 'Page extraction started.');
  await deps.persist(job);
  if (job.pagesFetched === 0 && deps.prepare) {
    try {
      await deps.prepare();
    } catch (err) {
      return finish(job, 'failed', `Could not open the first page: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  while (true) {
    const signal = deps.control();
    if (signal === 'pause') return finish(job, 'paused', 'Paused by user.');
    if (signal === 'stop') return finish(job, 'cancelled', 'Stopped by user.');

    let result: DomExtractResult;
    try {
      result = await deps.extractPage();
    } catch (err) {
      job.requestsFailed++;
      return finish(job, job.pagesFetched > 0 ? 'paused' : 'failed', `Could not read the page: ${err instanceof Error ? err.message : String(err)}`);
    }
    job.requestsCompleted++;
    job.pagesFetched++;

    const toStore: StoredRecord[] = [];
    let duplicates = 0;
    for (const record of result.records) {
      if (job.recordsCollected + toStore.length >= limits.maxRecords) break;
      const { key, duplicate } = dedupe.check(record);
      if (duplicate) {
        duplicates++;
        continue;
      }
      toStore.push({ jobId: job.jobId, seq: job.recordsCollected + toStore.length, raw: record, sourceUrl: result.url, page: job.pagesFetched, dedupeKey: key });
    }
    await deps.storeRecords(toStore);
    job.recordsCollected += toStore.length;
    job.duplicates += duplicates;
    logTo(job, 'info', `Page ${job.pagesFetched}: ${result.records.length} items (${toStore.length} new${duplicates ? `, ${duplicates} already collected` : ''}).`);
    await deps.persist(job);

    // Visiting a list of URLs: a page without matches is skipped, not a reason to stop.
    if (!urlList && job.pagesFetched === 1 && result.records.length === 0) return finish(job, 'failed', 'No items matched the selector on this page.');
    pagesWithoutNew = toStore.length === 0 ? pagesWithoutNew + 1 : 0;
    if (!urlList && pagesWithoutNew >= 2) return finish(job, 'completed', 'Two pages in a row produced no new records — stopping.');
    if (job.recordsCollected >= limits.maxRecords) return finish(job, 'completed', `Reached the maximum of ${limits.maxRecords} records.`);
    if (job.pagesFetched >= maxPages) {
      return finish(job, 'completed', dom.pagination.type === 'none' ? 'Page extracted.' : urlList ? `Visited ${maxPages} URLs.` : `Reached the maximum of ${maxPages} pages.`);
    }

    const moved = await deps.paginate(job.pagesFetched);
    if (!moved.ok) return finish(job, 'completed', moved.reason);
    const wait = Math.max(dom.pagination.waitMs, limits.delayMs);
    for (let waited = 0; waited < wait; waited += 500) {
      const s = deps.control();
      if (s === 'pause') return finish(job, 'paused', 'Paused by user.');
      if (s === 'stop') return finish(job, 'cancelled', 'Stopped by user.');
      await deps.sleep(Math.min(500, wait - waited));
    }
  }
}
