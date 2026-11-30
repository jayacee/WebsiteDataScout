import type { ApiPaginationConfig, ScrapeJob } from '../../src/types/scrape-job';
import type { FieldSelection } from '../../src/types/record';
import type { HeaderPair, ResponseFormat } from '../../src/types/endpoint';
import { initialCursorState } from '../../src/scraper/pagination-engine';

export interface JobOptions {
  url?: string;
  pagination?: ApiPaginationConfig;
  recordPath?: string[];
  fields?: FieldSelection[];
  maxRequests?: number;
  maxRecords?: number;
  format?: ResponseFormat;
  headers?: HeaderPair[];
  dedupe?: ScrapeJob['config']['dedupe'];
}

export function makeJob(o: JobOptions = {}): ScrapeJob {
  const pagination = o.pagination ?? { type: 'page', param: { location: 'query', name: 'page' }, start: 1, end: null, increment: 1 };
  return {
    jobId: 'job-1',
    status: 'pending',
    source: 'https://example.com',
    mode: 'api',
    endpointId: '/api/products',
    isTest: false,
    config: {
      mode: 'api',
      tabId: 1,
      sourceOrigin: 'https://example.com',
      api: {
        endpointKey: 'k',
        endpointTemplate: '/api/products?page={page}',
        request: { url: o.url ?? 'https://example.com/api/products?page=1', method: 'GET', headers: o.headers ?? [] },
        responseFormat: o.format ?? 'json',
        recordPath: o.recordPath ?? ['results'],
        pagination,
        requestContext: 'extension',
      },
      fields: o.fields ?? [],
      limits: { maxRequests: o.maxRequests ?? 50, maxRecords: o.maxRecords ?? 10_000, delayMs: 0, timeoutMs: 5000, maxRetries: 2 },
      dedupe: o.dedupe ?? { mode: 'record', keys: [] },
    },
    recordsCollected: 0,
    requestsCompleted: 0,
    requestsFailed: 0,
    duplicates: 0,
    pagesFetched: 0,
    state: initialCursorState(pagination),
    warnings: [],
    log: [],
    createdAt: '2026-11-03T00:00:00.000Z',
    updatedAt: '2026-11-03T00:00:00.000Z',
  };
}
