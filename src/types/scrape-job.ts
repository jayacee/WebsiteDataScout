/** Types for extraction configuration and scraping jobs. */

import type { HeaderPair, ListDelimiter, ParamRef, ResponseFormat } from './endpoint';
import type { FieldSelection, FilterRule, TransformRule } from './record';

export type JobStatus =
  | 'pending'
  | 'discovering'
  | 'ready'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type ScrapeMode = 'api' | 'dom';

export interface ReplayableRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: HeaderPair[];
  body?: string;
  bodyMimeType?: string;
}

export interface ApiPaginationConfig {
  /** `values`: send each value (or batch of values) from a list, e.g. product IDs. */
  type: 'none' | 'page' | 'offset' | 'cursor' | 'values';
  param?: ParamRef;
  /** List-of-values mode: the values to request, the separator and how many per request. */
  values?: string[];
  delimiter?: ListDelimiter;
  batchSize?: number;
  start: number;
  /** Inclusive end value; null means "until limits or the server says stop". */
  end: number | null;
  increment: number;
  /** Cursor pagination: where the next cursor lives in each response. */
  cursorResponsePath?: string[];
}

export interface Limits {
  maxRequests: number;
  maxRecords: number;
  delayMs: number;
  timeoutMs: number;
  maxRetries: number;
}

export interface DedupeConfig {
  mode: 'none' | 'record' | 'keys';
  keys: string[];
}

export interface ApiSourceConfig {
  endpointKey: string;
  endpointTemplate: string;
  request: ReplayableRequest;
  responseFormat: ResponseFormat;
  /** Path to the record array within the parsed response. */
  recordPath: string[];
  pagination: ApiPaginationConfig;
  /** Where replayed requests are sent from. */
  requestContext: 'page' | 'extension';
}

export interface DomFieldConfig {
  name: string;
  /** CSS selector relative to the item; `@attr` suffix reads an attribute; empty = item itself. */
  selector: string;
}

export interface DomPaginationConfig {
  /** `url-list`: visit each URL in `urls` and extract the same fields there (multi-level, Pro). */
  type: 'none' | 'next-click' | 'scroll' | 'url-param' | 'url-list';
  urls?: string[];
  nextSelector?: string;
  /** For url-param mode. */
  param?: string;
  start: number;
  increment: number;
  maxPages: number;
  waitMs: number;
}

export interface DomSourceConfig {
  pageUrl: string;
  itemSelector: string;
  fields: DomFieldConfig[];
  pagination: DomPaginationConfig;
}

export interface ExtractionConfig {
  mode: ScrapeMode;
  tabId: number;
  sourceOrigin: string;
  api?: ApiSourceConfig;
  dom?: DomSourceConfig;
  fields: FieldSelection[];
  limits: Limits;
  dedupe: DedupeConfig;
  transforms?: TransformRule[];
  filters?: FilterRule[];
}

export interface JobLogEntry {
  at: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

/** State needed to resume a job after interruption. */
export interface JobCursorState {
  requestIndex: number;
  nextValue: number | null;
  cursor: string | null;
  seenCursors: string[];
  seenPageHashes: string[];
  page: number;
}

/** Differences between a scheduled run and the run before it. */
export interface ChangeSummary {
  previousJobId?: string;
  /** Fields used to recognise the same record across runs; empty = whole record. */
  matchKeys: string[];
  added: number;
  removed: number;
  changed: number;
  unchanged: number;
  /** Record match keys of added/changed records (capped), for "export only changes". */
  addedKeys: string[];
  changedKeys: string[];
  comparedAt: string;
}

export interface ScrapeJob {
  jobId: string;
  status: JobStatus;
  source: string;
  mode: ScrapeMode;
  endpointId: string;
  isTest: boolean;
  config: ExtractionConfig;
  recordsCollected: number;
  requestsCompleted: number;
  requestsFailed: number;
  duplicates: number;
  pagesFetched: number;
  state: JobCursorState;
  stopReason?: string;
  lastError?: string;
  /** Set when the job was started by a schedule. */
  scheduleId?: string;
  comparison?: ChangeSummary;
  warnings: string[];
  log: JobLogEntry[];
  createdAt: string;
  updatedAt: string;
}
