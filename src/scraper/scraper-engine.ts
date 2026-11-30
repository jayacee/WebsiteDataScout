/**
 * Executes a configured API extraction: sequential, rate limited, bounded, and persisted
 * after every request so it can resume after the service worker is stopped.
 * All browser specifics are injected, which keeps the engine testable.
 */

import type { ParseResult } from '../parsers/json-parser';
import type { ResponseFormat } from '../types/endpoint';
import type { StoredRecord } from '../types/record';
import type { ApiPaginationConfig, JobCursorState, JobLogEntry, ScrapeJob } from '../types/scrape-job';
import { detectFormat, isJsonFormat } from '../parsers/format-detector';
import { getAtPath, isPlainObject } from '../shared/paths';
import { Deduplicator } from '../data/deduplicator';
import { advance, buildPageRequest, pageHash, valueBatch } from './pagination-engine';
import { TransportError, type HttpResponse, type Transport } from './api-client';
import { backoffDelay, parseRetryAfter } from './rate-limiter';

export type ControlSignal = 'pause' | 'stop' | null;

export interface EngineDeps {
  transport: Transport;
  parse: (format: ResponseFormat, text: string) => Promise<ParseResult>;
  storeRecords: (records: StoredRecord[]) => Promise<void>;
  persist: (job: ScrapeJob) => Promise<void>;
  control: () => ControlSignal;
  sleep: (ms: number) => Promise<void>;
  existingKeys?: string[];
}

const MAX_LOG = 100;

export function logTo(job: ScrapeJob, level: JobLogEntry['level'], message: string): void {
  job.log = [...job.log.slice(-(MAX_LOG - 1)), { at: new Date().toISOString(), level, message }];
}

/** Extracts the record array from a parsed response at the configured path. */
export function extractItems(parsed: unknown, recordPath: string[], format?: ResponseFormat): unknown[] | null {
  let value = getAtPath(parsed, recordPath);
  // An XML wrapper holding a single repeated element (e.g. one <product>) is not
  // collapsed into an array by the converter; unwrap it so page sizes of 1 still work.
  if (format === 'xml' && isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && !keys[0].startsWith('@') && (isPlainObject(value[keys[0]]) || Array.isArray(value[keys[0]]))) value = value[keys[0]];
  }
  if (Array.isArray(value)) return value;
  if (isPlainObject(value)) return [value];
  if (value === undefined || value === null) return null;
  // Empty elements (e.g. `<products></products>`) mean no records.
  if (value === '') return [];
  return [value];
}

type FetchOutcome =
  | { kind: 'ok'; response: HttpResponse }
  | { kind: 'stop'; reason: string; failed: boolean; status: 'failed' | 'completed' | 'paused' }
  | { kind: 'interrupted'; signal: 'pause' | 'stop' }
  | { kind: 'skip'; reason: string };

async function interruptibleSleep(ms: number, deps: EngineDeps): Promise<ControlSignal> {
  const step = 500;
  for (let waited = 0; waited < ms; waited += step) {
    const signal = deps.control();
    if (signal) return signal;
    await deps.sleep(Math.min(step, ms - waited));
  }
  return deps.control();
}

async function fetchWithRetries(job: ScrapeJob, deps: EngineDeps, isFirst: boolean, valuesMode: boolean): Promise<FetchOutcome> {
  const { limits } = job.config;
  const api = job.config.api!;
  const request = buildPageRequest(api.request, api.pagination, job.state);
  for (let attempt = 0; ; attempt++) {
    let response: HttpResponse;
    try {
      response = await deps.transport(request, limits.timeoutMs);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof TransportError && (err.kind === 'permission' || err.kind === 'tab')) {
        return { kind: 'stop', reason: message, failed: true, status: 'paused' };
      }
      job.requestsFailed++;
      if (attempt >= limits.maxRetries) return { kind: 'stop', reason: `Network error: ${message}`, failed: true, status: 'failed' };
      const wait = backoffDelay(attempt);
      logTo(job, 'warn', `Network error (${message}); retrying in ${wait / 1000}s.`);
      await deps.persist(job);
      const signal = await interruptibleSleep(wait, deps);
      if (signal) return { kind: 'interrupted', signal };
      continue;
    }

    const { status } = response;
    if (status >= 200 && status < 300) return { kind: 'ok', response };
    job.requestsFailed++;

    if (status === 401) {
      return { kind: 'stop', reason: 'HTTP 401: authentication is required. Sign in to the website in this browser, then resume.', failed: true, status: 'paused' };
    }
    if (status === 403) {
      return { kind: 'stop', reason: 'HTTP 403: access was denied by the website. The request may depend on values the extension does not replay.', failed: true, status: 'paused' };
    }
    if (status === 429) {
      if (attempt >= limits.maxRetries) {
        return { kind: 'stop', reason: 'HTTP 429: the website is rate limiting requests. Paused — increase the delay and resume later.', failed: true, status: 'paused' };
      }
      const wait = parseRetryAfter(response.headers['retry-after']) ?? backoffDelay(attempt, 5000);
      logTo(job, 'warn', `HTTP 429 (too many requests); waiting ${Math.round(wait / 1000)}s before retrying.`);
      await deps.persist(job);
      const signal = await interruptibleSleep(wait, deps);
      if (signal) return { kind: 'interrupted', signal };
      continue;
    }
    if (status >= 500) {
      if (attempt >= limits.maxRetries) return { kind: 'stop', reason: `HTTP ${status}: server error persisted after ${attempt + 1} attempts.`, failed: true, status: 'failed' };
      const wait = backoffDelay(attempt, 2000);
      logTo(job, 'warn', `HTTP ${status} server error; retrying in ${wait / 1000}s.`);
      await deps.persist(job);
      const signal = await interruptibleSleep(wait, deps);
      if (signal) return { kind: 'interrupted', signal };
      continue;
    }
    // In list-of-values mode a missing ID is skipped rather than ending the whole job.
    if (valuesMode && [400, 404, 410, 422].includes(status)) return { kind: 'skip', reason: `HTTP ${status}` };
    if ((status === 404 || status === 400 || status === 416) && !isFirst) {
      return { kind: 'stop', reason: `HTTP ${status} after the first page — treating it as the end of the results.`, failed: false, status: 'completed' };
    }
    return { kind: 'stop', reason: `HTTP ${status} ${response.statusText}`.trim(), failed: true, status: 'failed' };
  }
}

function finish(job: ScrapeJob, status: ScrapeJob['status'], reason: string, level: JobLogEntry['level'] = 'info'): ScrapeJob {
  job.status = status;
  job.stopReason = reason;
  if (level === 'error' || status === 'failed') job.lastError = reason;
  logTo(job, level, reason);
  return job;
}

export async function runApiJob(input: ScrapeJob, deps: EngineDeps): Promise<ScrapeJob> {
  const job: ScrapeJob = structuredClone(input);
  const api = job.config.api;
  if (!api) return finish(job, 'failed', 'No API endpoint configured.', 'error');
  const { limits } = job.config;
  const dedupe = new Deduplicator(job.config.dedupe, deps.existingKeys ?? []);

  job.status = 'running';
  job.stopReason = undefined;
  logTo(job, 'info', job.requestsCompleted > 0 ? `Resuming from request ${job.requestsCompleted + 1}.` : 'Extraction started.');
  await deps.persist(job);

  const valuesMode = api.pagination.type === 'values';
  const pause = (s: ControlSignal) => (s === 'pause' ? finish(job, 'paused', 'Paused by user.') : finish(job, 'cancelled', 'Stopped by user.'));

  /** Moves to the next request after the current one is done; returns a finished job to stop. */
  const moveOn = async (parsedValue: unknown, pageHashValue?: string): Promise<ScrapeJob | null> => {
    const next = advance({ pagination: api.pagination, state: job.state, parsed: parsedValue });
    job.state = { ...next.state, seenPageHashes: pageHashValue ? [...job.state.seenPageHashes.slice(-500), pageHashValue] : job.state.seenPageHashes };
    await deps.persist(job);
    if (next.stopReason) return finish(job, 'completed', next.stopReason);
    if (job.requestsCompleted < limits.maxRequests && job.recordsCollected < limits.maxRecords) {
      const s = await interruptibleSleep(limits.delayMs, deps);
      if (s) return pause(s);
    }
    return null;
  };

  /** List-of-values mode: a value that returns nothing usable is logged and skipped. */
  const skipValue = async (reason: string): Promise<ScrapeJob | null> => {
    logTo(job, 'warn', `Skipped ${describeBatch(api.pagination, job.state)}: ${reason}.`);
    return moveOn(undefined);
  };

  while (true) {
    const signal = deps.control();
    if (signal) return pause(signal);
    if (job.requestsCompleted >= limits.maxRequests) return finish(job, 'completed', `Reached the maximum of ${limits.maxRequests} requests.`);
    if (job.recordsCollected >= limits.maxRecords) return finish(job, 'completed', `Reached the maximum of ${limits.maxRecords} records.`);

    const isFirst = job.requestsCompleted === 0;
    const outcome = await fetchWithRetries(job, deps, isFirst, valuesMode);
    if (outcome.kind === 'interrupted') return pause(outcome.signal);
    if (outcome.kind === 'stop') return finish(job, outcome.status, outcome.reason, outcome.failed ? 'error' : 'info');
    if (outcome.kind === 'skip') {
      job.requestsCompleted++;
      const done = await skipValue(outcome.reason);
      if (done) return done;
      continue;
    }

    const { response } = outcome;
    const requestUrl = buildPageRequest(api.request, api.pagination, job.state).url;
    job.requestsCompleted++;
    const format = isJsonFormat(api.responseFormat) || api.responseFormat === 'xml' || api.responseFormat === 'csv'
      ? api.responseFormat
      : detectFormat({ mimeType: response.headers['content-type'], body: response.text });

    if (!response.text.trim()) {
      if (valuesMode) {
        const done = await skipValue('empty response');
        if (done) return done;
        continue;
      }
      return finish(job, isFirst ? 'failed' : 'completed', isFirst ? 'The response was empty — no data found.' : 'Empty response — reached the end of the data.');
    }

    const parsed = await deps.parse(format, response.text);
    if (!parsed.ok) {
      if (valuesMode) {
        const done = await skipValue(`the response could not be parsed (${parsed.error})`);
        if (done) return done;
        continue;
      }
      const preview = response.text.slice(0, 200).replace(/\s+/g, ' ');
      return finish(job, 'failed', `Could not parse the ${format.toUpperCase()} response: ${parsed.error}. Response starts with: ${preview}`, 'error');
    }

    const items = extractItems(parsed.value, api.recordPath, format);
    if (items === null || items.length === 0) {
      if (valuesMode) {
        const done = await skipValue(`no records at "${api.recordPath.join('.') || '(root)'}"`);
        if (done) return done;
        continue;
      }
      if (items === null) {
        return finish(job, isFirst ? 'failed' : 'completed', isFirst ? `No records found at "${api.recordPath.join('.') || '(root)'}" in the response.` : 'No more records returned.', isFirst ? 'error' : 'info');
      }
      return finish(job, 'completed', isFirst ? 'The first response contained no records.' : 'No more records returned — reached the end.');
    }

    // Different IDs can legitimately return identical data, so the loop guard only applies to pagination.
    const hash = pageHash(items);
    if (!valuesMode && job.state.seenPageHashes.includes(hash)) return finish(job, 'completed', 'The same page of results was returned twice — stopped to avoid a loop.');

    const toStore: StoredRecord[] = [];
    let duplicates = 0;
    for (const item of items) {
      if (job.recordsCollected + toStore.length >= limits.maxRecords) break;
      const { key, duplicate } = dedupe.check(item);
      if (duplicate) {
        duplicates++;
        continue;
      }
      toStore.push({ jobId: job.jobId, seq: job.recordsCollected + toStore.length, raw: item, sourceUrl: requestUrl, page: job.state.page, dedupeKey: key });
    }
    await deps.storeRecords(toStore);
    job.recordsCollected += toStore.length;
    job.duplicates += duplicates;
    job.pagesFetched++;
    const what = valuesMode ? `Request ${job.state.page} (${describeBatch(api.pagination, job.state)})` : `Page ${job.state.page}`;
    logTo(job, 'info', `${what}: ${items.length} records (${toStore.length} new${duplicates ? `, ${duplicates} duplicates` : ''}).`);

    const done = await moveOn(parsed.value, valuesMode ? undefined : hash);
    if (done) return done;
  }
}

/** Short description of the values in the current batch, for the activity log. */
function describeBatch(pagination: ApiPaginationConfig, state: JobCursorState): string {
  if (pagination.type !== 'values') return `page ${state.page}`;
  const batch = valueBatch(pagination, state.nextValue ?? 0);
  const text = batch.slice(0, 5).join(', ') + (batch.length > 5 ? `, … +${batch.length - 5}` : '');
  return batch.length === 1 ? `value ${text}` : `values ${text}`;
}
