/**
 * Job metadata in chrome.storage.local, so progress survives service worker restarts
 * and every UI can follow it through storage change events. Records live in IndexedDB.
 */

import type { ScrapeJob } from '../types/scrape-job';
import { deleteRecords } from './database';

const JOBS_KEY = 'jobs';
const MAX_JOBS = 50;

export async function getJobs(): Promise<Record<string, ScrapeJob>> {
  return ((await chrome.storage.local.get(JOBS_KEY))[JOBS_KEY] as Record<string, ScrapeJob> | undefined) ?? {};
}

export async function getJob(jobId: string): Promise<ScrapeJob | undefined> {
  return (await getJobs())[jobId];
}

// Serialise read-modify-write updates made from the same context.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

export function saveJob(job: ScrapeJob): Promise<void> {
  return serial(() => writeJob(job));
}

async function writeJob(job: ScrapeJob): Promise<void> {
  const jobs = await getJobs();
  jobs[job.jobId] = { ...job, updatedAt: new Date().toISOString() };
  // Keep the history bounded: drop the oldest finished jobs.
  const ids = Object.values(jobs)
    .filter((j) => !['running', 'paused'].includes(j.status))
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
    .map((j) => j.jobId);
  const pruned: string[] = [];
  while (Object.keys(jobs).length > MAX_JOBS && ids.length) {
    const id = ids.shift()!;
    delete jobs[id];
    pruned.push(id);
  }
  await chrome.storage.local.set({ [JOBS_KEY]: jobs });
  // Records of pruned jobs would otherwise stay in IndexedDB forever.
  for (const id of pruned) await deleteRecords(id).catch(() => undefined);
}

export function removeJob(jobId: string): Promise<void> {
  return serial(async () => {
    const jobs = await getJobs();
    delete jobs[jobId];
    await chrome.storage.local.set({ [JOBS_KEY]: jobs });
  });
}

export function onJobsChanged(callback: (jobs: Record<string, ScrapeJob>) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[JOBS_KEY]) callback((changes[JOBS_KEY].newValue as Record<string, ScrapeJob>) ?? {});
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
