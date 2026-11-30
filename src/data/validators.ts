/** Runtime validation for messages and configurations crossing context boundaries. */

import { z } from 'zod';
import type { BackgroundRequest } from '../types/messages';
import type { ExtractionConfig } from '../types/scrape-job';

const paramRef = z.object({ location: z.enum(['query', 'body', 'path']), name: z.string().min(1).max(500) });
const header = z.object({ name: z.string().max(200), value: z.string().max(4000) });

const fieldSelection = z.object({
  path: z.string().max(500),
  outputName: z.string().min(1).max(200),
  type: z.enum(['auto', 'string', 'number', 'boolean', 'raw']),
});

const limits = z.object({
  maxRequests: z.number().int().min(1).max(10000),
  maxRecords: z.number().int().min(1).max(1_000_000),
  delayMs: z.number().int().min(0).max(600_000),
  timeoutMs: z.number().int().min(1000).max(300_000),
  maxRetries: z.number().int().min(0).max(5),
});

const apiSource = z.object({
  endpointKey: z.string(),
  endpointTemplate: z.string(),
  request: z.object({
    url: z.string().url(),
    method: z.enum(['GET', 'POST']),
    headers: z.array(header).max(50),
    body: z.string().max(1_000_000).optional(),
    bodyMimeType: z.string().max(200).optional(),
  }),
  responseFormat: z.enum(['json', 'json-ld', 'graphql', 'xml', 'html', 'csv', 'text', 'binary', 'empty', 'unknown']),
  recordPath: z.array(z.string()).max(20),
  pagination: z.object({
    type: z.enum(['none', 'page', 'offset', 'cursor', 'values']),
    param: paramRef.optional(),
    values: z.array(z.string().max(2000)).max(100_000).optional(),
    delimiter: z.enum([',', '|', ';', 'json']).optional(),
    batchSize: z.number().int().min(1).max(1000).optional(),
    start: z.number(),
    end: z.number().nullable(),
    increment: z.number(),
    cursorResponsePath: z.array(z.string()).max(20).optional(),
  }),
  requestContext: z.enum(['page', 'extension']),
});

const domSource = z.object({
  pageUrl: z.string(),
  itemSelector: z.string().min(1).max(2000),
  fields: z.array(z.object({ name: z.string().min(1).max(200), selector: z.string().max(2000) })).max(100),
  pagination: z.object({
    type: z.enum(['none', 'next-click', 'scroll', 'url-param', 'url-list']),
    urls: z.array(z.string().url().max(4096)).max(10_000).optional(),
    nextSelector: z.string().max(2000).optional(),
    param: z.string().max(200).optional(),
    start: z.number(),
    increment: z.number(),
    maxPages: z.number().int().min(1).max(1000),
    waitMs: z.number().int().min(0).max(60_000),
  }),
});

export const extractionConfigSchema = z.object({
  mode: z.enum(['api', 'dom']),
  tabId: z.number().int(),
  sourceOrigin: z.string(),
  api: apiSource.optional(),
  dom: domSource.optional(),
  fields: z.array(fieldSelection).max(500),
  limits,
  dedupe: z.object({ mode: z.enum(['none', 'record', 'keys']), keys: z.array(z.string()).max(20) }),
  transforms: z
    .array(
      z.object({
        field: z.string().max(200),
        op: z.enum(['regex', 'replace', 'split', 'lowercase', 'uppercase', 'prefix', 'suffix', 'default', 'round', 'number']),
        arg: z.string().max(1000).optional(),
        arg2: z.string().max(1000).optional(),
      }),
    )
    .max(100)
    .optional(),
  filters: z
    .array(
      z.object({
        field: z.string().max(200),
        op: z.enum(['equals', 'notEquals', 'contains', 'notContains', 'gt', 'lt', 'empty', 'notEmpty', 'regex']),
        value: z.string().max(1000).optional(),
      }),
    )
    .max(50)
    .optional(),
});

export const backgroundRequestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('job:start'), config: extractionConfigSchema, isTest: z.boolean() }),
  z.object({ type: z.literal('job:pause'), jobId: z.string() }),
  z.object({ type: z.literal('job:resume'), jobId: z.string() }),
  z.object({ type: z.literal('job:stop'), jobId: z.string() }),
  z.object({ type: z.literal('job:delete'), jobId: z.string() }),
  z.object({ type: z.literal('schedule:run'), scheduleId: z.string().max(100) }),
  z.object({ type: z.literal('schedule:stop-run') }),
]);

export function parseBackgroundRequest(message: unknown): BackgroundRequest | null {
  const result = backgroundRequestSchema.safeParse(message);
  return result.success ? (result.data as BackgroundRequest) : null;
}

export interface SafetyCheck {
  ok: boolean;
  reason?: string;
}

const MUTATION = /^\s*mutation\b/i;
const QUERY = /^\s*(query\b|\{)/i;

/**
 * Decides whether a captured request may be replayed automatically: GET requests and
 * explicitly recognised read-only GraphQL queries only.
 */
export function checkReplaySafety(method: string, body: string | undefined, isGraphql: boolean): SafetyCheck {
  const m = method.toUpperCase();
  if (m === 'GET') return { ok: true };
  if (['DELETE', 'PUT', 'PATCH'].includes(m)) return { ok: false, reason: `${m} requests can change website data and are never replayed.` };
  if (m !== 'POST') return { ok: false, reason: `${m} requests are not supported for extraction.` };
  if (!isGraphql || !body) {
    return { ok: false, reason: 'POST requests are only replayed when they are recognised read-only GraphQL queries. Use visual page scraping instead.' };
  }
  try {
    const parsed = JSON.parse(body);
    const ops = Array.isArray(parsed) ? parsed : [parsed];
    for (const op of ops) {
      const query = typeof op?.query === 'string' ? op.query : '';
      if (!query) return { ok: false, reason: 'This GraphQL request uses a persisted query, so it cannot be confirmed as read-only.' };
      if (MUTATION.test(query) || /\bmutation\s*[\w({]/i.test(query.slice(0, 200))) {
        return { ok: false, reason: 'GraphQL mutations change website data and are never replayed.' };
      }
      if (!QUERY.test(query)) return { ok: false, reason: 'The GraphQL operation could not be recognised as a query.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'The GraphQL request body could not be parsed.' };
  }
}

export function validateConfig(config: ExtractionConfig): string[] {
  const errors: string[] = [];
  if (config.mode === 'api') {
    if (!config.api) errors.push('Select an endpoint first.');
    else {
      const p = config.api.pagination;
      if (p.type !== 'none' && !p.param) errors.push('Choose the pagination parameter.');
      if ((p.type === 'page' || p.type === 'offset') && p.increment <= 0) errors.push('Increment must be greater than zero.');
      if (p.type === 'cursor' && !p.cursorResponsePath?.length) errors.push('Choose where the next cursor is found in the response.');
      if (p.end !== null && (p.type === 'page' || p.type === 'offset') && p.end < p.start) errors.push('End value must be at least the start value.');
      if (p.type === 'values') {
        if (!p.values?.length) errors.push('Enter at least one value to request.');
        if (!p.batchSize || p.batchSize < 1) errors.push('Values per request must be at least 1.');
        if (p.delimiter === 'json' && p.param?.location !== 'body') errors.push('JSON arrays can only be sent in a JSON request body.');
        if (p.param?.location === 'path' && (p.batchSize ?? 1) > 1 && p.delimiter === 'json') errors.push('Path parameters cannot take a JSON array.');
      }
    }
  } else if (!config.dom?.itemSelector) {
    errors.push('Pick the repeating page element first.');
  } else if (config.dom.pagination.type === 'url-list' && !config.dom.pagination.urls?.length) {
    errors.push('Add the URLs to visit.');
  } else if (config.dom.fields.length === 0) {
    errors.push('Add at least one field.');
  }
  if (config.mode === 'api' && config.fields.length === 0) errors.push('Select at least one field.');
  return errors;
}
