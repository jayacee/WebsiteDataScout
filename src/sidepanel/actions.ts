/** Pure helpers that turn discovery results into draft configuration. */

import type { CapturedRequest, EndpointGroup, PaginationInference } from '../types/endpoint';
import type { ApiPaginationConfig } from '../types/scrape-job';
import type { ParseResult } from '../parsers/json-parser';
import { parseResponse } from '../parsers/parse-response';
import { extractItems } from '../scraper/scraper-engine';
import { defaultSelections } from '../data/normaliser';
import type { Draft } from './draft';

const parseCache = new WeakMap<CapturedRequest, ParseResult>();

export function parseCaptured(request: CapturedRequest): ParseResult {
  const cached = parseCache.get(request);
  if (cached) return cached;
  const result: ParseResult = request.responseBody
    ? parseResponse(request.responseFormat, request.responseBody)
    : { ok: false, error: 'No response body was captured for this request.' };
  if (request.responseTruncated && !result.ok) result.error += ' (The stored response was truncated because it was very large.)';
  parseCache.set(request, result);
  return result;
}

export function recordsAt(request: CapturedRequest | undefined, path: string[]): unknown[] {
  if (!request) return [];
  const parsed = parseCaptured(request);
  if (!parsed.ok) return [];
  return extractItems(parsed.value, path, request.responseFormat) ?? [];
}

/** Picks the most informative request of a group (latest with a parsed record collection). */
export function bestRequest(group: EndpointGroup, byId: Map<string, CapturedRequest>): CapturedRequest | undefined {
  const list = group.requestIds.map((id) => byId.get(id)).filter((r): r is CapturedRequest => !!r);
  return [...list].reverse().find((r) => r.analysis.collections.length > 0 && r.status < 300) ?? list[list.length - 1];
}

export function paginationFromInference(inference: PaginationInference | undefined): ApiPaginationConfig {
  if (!inference) return { type: 'none', start: 1, end: null, increment: 1 };
  if (inference.kind === 'values') {
    return {
      type: 'values',
      param: inference.param,
      start: 0,
      end: null,
      increment: 1,
      values: inference.values ?? [],
      delimiter: inference.delimiter ?? ',',
      batchSize: inference.batchSize ?? 1,
    };
  }
  if (inference.kind === 'cursor') {
    return { type: 'cursor', param: inference.param, start: 0, end: null, increment: 1, cursorResponsePath: inference.cursorResponsePath };
  }
  return { type: inference.kind, param: inference.param, start: inference.start ?? (inference.kind === 'page' ? 1 : 0), end: null, increment: inference.increment ?? 1 };
}

export function applyEndpoint(draft: Draft, group: EndpointGroup, request: CapturedRequest): Draft {
  const recordPath = request.analysis.collections[0]?.path ?? [];
  const records = recordsAt(request, recordPath);
  return {
    ...draft,
    mode: 'api',
    api: {
      ...draft.api,
      groupKey: group.key,
      requestId: request.id,
      recordPath,
      // "List of values" suggestions need the user's own values, so they are never the default.
      pagination: paginationFromInference(group.pagination.find((p) => p.kind !== 'values')),
      paginationConfirmed: false,
    },
    fields: defaultSelections(records),
  };
}
