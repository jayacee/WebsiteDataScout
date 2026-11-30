/**
 * Groups captured requests that hit the same operation with different parameters,
 * e.g. `/api/products?page=1` and `?page=2` → `/api/products?page={page}`, and
 * `/products/123` and `/products/456` → `/products/{productId}`.
 * Method and request-body structure are part of the key, so different operations
 * on the same URL stay separate.
 */

import type { CapturedRequest, Confidence, EndpointGroup, PaginationInference, ParamSummary } from '../types/endpoint';
import { parseResponse } from '../parsers/parse-response';
import type { ParseResult } from '../parsers/json-parser';
import { isPlainObject } from '../shared/paths';
import { bodyShape, extractParams, isVariableSegment, paramLabel, type ParamValue } from './request-params';
import { inferPagination } from './pagination-detector';

interface TemplateOptions {
  /** Extra path segment indices to treat as parameters (found by comparing requests). */
  pathIndices?: number[];
  /** Use `{*}` for every path parameter — for grouping keys, so names never split groups. */
  keyOnly?: boolean;
  /** Query parameters known to carry lists (shown as `name={name[]}`). */
  listNames?: Set<string>;
}

export function templatePath(url: string, options: TemplateOptions = {}): { origin: string; path: string; query: string } {
  try {
    const u = new URL(url);
    const params = extractParams(url, undefined, options.pathIndices ?? []);
    const byIndex = new Map(params.filter((p) => p.ref.location === 'path').map((p) => [Number(p.ref.name), p]));
    const path = u.pathname
      .split('/')
      .map((s, i) => {
        const p = byIndex.get(i);
        if (!p) return s;
        return options.keyOnly ? '{*}' : `{${p.name}}`;
      })
      .join('/');
    const keys = Array.from(new Set(Array.from(u.searchParams.keys()))).sort();
    const listed = new Set([...(options.listNames ?? []), ...params.filter((p) => p.ref.location === 'query' && p.list).map((p) => p.ref.name)]);
    const query = keys.map((k) => (!options.keyOnly && listed.has(k) ? `${k}={${k}[]}` : `${k}={${k}}`)).join('&');
    return { origin: u.origin, path, query };
  } catch {
    return { origin: '', path: url, query: '' };
  }
}

export function computeGroupKey(method: string, url: string, body?: string, pathIndices: number[] = []): string {
  const { origin, path, query } = templatePath(url, { keyOnly: true, pathIndices });
  return `${method.toUpperCase()} ${origin}${path}${query ? `?${query}` : ''} ${bodyShape(body)}`.trim();
}

export function displayTemplate(url: string, options: Omit<TemplateOptions, 'keyOnly'> = {}): string {
  const { path, query } = templatePath(url, options);
  return `${path}${query ? `?${query}` : ''}`;
}

const CONFIDENCE_RANK: Record<Confidence, number> = { high: 3, medium: 2, low: 1 };

interface Bucket {
  key: string;
  requests: CapturedRequest[];
  pathIndices: number[];
}

/**
 * Parsed response bodies, by request id. Grouping runs on every capture update, so without
 * this every stored response would be parsed again each time a new request arrives.
 */
const parseCache = new Map<string, ParseResult>();
const PARSE_CACHE_LIMIT = 1000;

function parsedBody(r: CapturedRequest): ParseResult | undefined {
  if (!r.responseBody || r.responseTruncated || r.responseBody.length >= 500_000) return undefined;
  let result = parseCache.get(r.id);
  if (!result) {
    result = parseResponse(r.responseFormat, r.responseBody);
    if (parseCache.size >= PARSE_CACHE_LIMIT) parseCache.delete(parseCache.keys().next().value!);
    parseCache.set(r.id, result);
  }
  return result;
}

/** A coarse fingerprint of the response structure, so only look-alike endpoints are merged. */
function responseShape(r: CapturedRequest): string {
  if (r.status < 200 || r.status >= 300) return '';
  const parsed = parsedBody(r);
  if (!parsed?.ok) return '';
  const value = parsed.value;
  const keysOf = (v: unknown): string => (isPlainObject(v) ? Object.keys(v).sort().join(',') : Array.isArray(v) ? `[${keysOf(v[0])}]` : typeof v);
  const collection = r.analysis.collections[0];
  let itemKeys = '';
  if (collection) {
    let node: unknown = value;
    for (const k of collection.path) node = isPlainObject(node) || Array.isArray(node) ? (node as Record<string, unknown>)[k] : undefined;
    if (Array.isArray(node)) itemKeys = keysOf(node[0]);
  }
  return `${r.responseFormat}|${keysOf(value)}|${itemKeys}`;
}

/**
 * Merges groups that differ only in one path segment, e.g. `/categories/red-shoes` and
 * `/categories/blue-hats`, when their responses have the same structure. The segment
 * becomes a path parameter (a slug), even though it doesn't look like an ID on its own.
 */
function mergeSlugBuckets(buckets: Bucket[]): Bucket[] {
  const candidates = new Map<string, { index: number; buckets: Bucket[] }>();
  for (const b of buckets) {
    const r = b.requests[0];
    let u: URL;
    try {
      u = new URL(r.url);
    } catch {
      continue;
    }
    const segments = u.pathname.split('/');
    const queryKeys = Array.from(new Set(u.searchParams.keys())).sort().join(',');
    segments.forEach((s, i) => {
      // Skip empty segments, the first segment (usually "api" or a section) and existing parameters.
      if (!s || i <= 1 || isVariableSegment(s) || b.pathIndices.includes(i)) return;
      const masked = segments.map((x, j) => (j === i ? '{*}' : isVariableSegment(x) ? '{*}' : x)).join('/');
      const key = `${r.method} ${u.origin}${masked}?${queryKeys} ${bodyShape(r.requestBody?.text)} @${i}`;
      const entry = candidates.get(key) ?? { index: i, buckets: [] };
      entry.buckets.push(b);
      candidates.set(key, entry);
    });
  }

  const merged = new Set<Bucket>();
  const result: Bucket[] = [];
  for (const [key, { index, buckets: group }] of candidates) {
    const fresh = group.filter((b) => !merged.has(b));
    if (fresh.length < 2) continue;
    const shapes = fresh.map((b) => responseShape(b.requests[b.requests.length - 1]));
    if (shapes.some((s) => !s || s !== shapes[0])) continue;
    fresh.forEach((b) => merged.add(b));
    result.push({ key, requests: fresh.flatMap((b) => b.requests), pathIndices: Array.from(new Set([...fresh.flatMap((b) => b.pathIndices), index])) });
  }
  return [...buckets.filter((b) => !merged.has(b)), ...result];
}

function summariseParams(list: CapturedRequest[], pathIndices: number[]): ParamSummary[] {
  const byKey = new Map<string, { first: ParamValue; values: string[]; items: string[]; maxItems: number; listCount: number }>();
  for (const r of list) {
    for (const p of extractParams(r.url, r.requestBody?.text, pathIndices)) {
      const key = `${p.ref.location}:${p.ref.name}`;
      const entry = byKey.get(key) ?? { first: p, values: [], items: [], maxItems: 0, listCount: 0 };
      entry.values.push(p.value);
      if (p.list) {
        entry.listCount++;
        entry.maxItems = Math.max(entry.maxItems, p.list.items.length);
        for (const item of p.list.items) if (!entry.items.includes(item) && entry.items.length < 200) entry.items.push(item);
      } else if (!entry.items.includes(p.value) && entry.items.length < 200) {
        entry.items.push(p.value);
      }
      byKey.set(key, entry);
    }
  }
  return Array.from(byKey.values()).map(({ first, values, items, maxItems, listCount }) => {
    const distinct = Array.from(new Set(values));
    const summary: ParamSummary = {
      ref: first.ref,
      name: first.name,
      kind: first.kind,
      examples: distinct.slice(0, 10),
      distinct: distinct.length,
      varies: distinct.length > 1,
    };
    if (listCount > 0 && first.list) summary.list = { delimiter: first.list.delimiter, itemKind: first.list.itemKind, maxItems, items };
    return summary;
  });
}

const ID_LIKE = ['integer', 'uuid', 'hex', 'identifier', 'slug'];

/**
 * Suggests "list of values" extraction for ID path parameters and delimited lists:
 * the user can supply their own IDs and the extension requests them one batch at a time.
 */
function valueSuggestions(params: ParamSummary[], numeric: PaginationInference[], url: string): PaginationInference[] {
  const out: PaginationInference[] = [];
  for (const p of params) {
    const hasSequence = numeric.some((n) => n.param.location === p.ref.location && n.param.name === p.ref.name);
    if (p.list) {
      out.push({
        kind: 'values',
        param: p.ref,
        type: 'list',
        values: p.list.items,
        delimiter: p.list.delimiter,
        batchSize: Math.max(1, p.list.maxItems),
        observations: p.examples.length,
        confidence: 'medium',
        explanation: `${paramLabel(p.ref, url)} takes a ${p.list.delimiter === 'json' ? 'JSON array' : `"${p.list.delimiter}"-separated list`} of ${p.list.itemKind} values (up to ${p.list.maxItems} seen). You can request your own list of values in batches.`,
      });
    } else if (p.ref.location === 'path' && ID_LIKE.includes(p.kind) && !hasSequence && p.name !== 'page') {
      out.push({
        kind: 'values',
        param: p.ref,
        type: 'list',
        values: p.examples,
        delimiter: ',',
        batchSize: 1,
        observations: p.examples.length,
        confidence: 'low',
        explanation: `{${p.name}} is ${p.kind === 'slug' ? 'a name' : 'an ID'} in the URL path (seen: ${p.examples.slice(0, 3).join(', ')}). Provide a list of values to fetch each one.`,
      });
    }
  }
  return out;
}

export function groupRequests(requests: CapturedRequest[]): EndpointGroup[] {
  const initial = new Map<string, CapturedRequest[]>();
  for (const r of requests) {
    // Recomputed (not the stored groupKey) so grouping improvements apply to existing captures.
    const key = computeGroupKey(r.method, r.url, r.requestBody?.text);
    const list = initial.get(key) ?? [];
    list.push(r);
    initial.set(key, list);
  }
  const buckets = mergeSlugBuckets(Array.from(initial.entries()).map(([key, list]) => ({ key, requests: list, pathIndices: [] })));

  const groups: EndpointGroup[] = [];
  for (const { key, requests: list, pathIndices } of buckets) {
    list.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const last = list[list.length - 1];
    const best = list.reduce((a, b) => (CONFIDENCE_RANK[b.analysis.confidence] > CONFIDENCE_RANK[a.analysis.confidence] ? b : a));
    const totalSize = list.reduce((n, r) => n + r.responseSize, 0);

    const observed = list.map((r) => {
      const parsed = parsedBody(r);
      return {
        url: r.url,
        body: r.requestBody?.text,
        response: parsed?.ok ? parsed.value : undefined,
        recordCount: r.analysis.collections[0]?.length,
        hints: r.analysis.paginationHints,
      };
    });
    const sequences = inferPagination(observed);
    const params = summariseParams(list, pathIndices);
    const pagination = [...sequences, ...valueSuggestions(params, sequences, last.url)];
    const listNames = new Set(params.filter((p) => p.list && p.ref.location === 'query').map((p) => p.ref.name));
    const variableParams = params.filter((p) => p.varies).map((p) => (p.ref.location === 'query' ? p.ref.name : `${p.ref.location}:${p.name}`));

    groups.push({
      key,
      tabId: last.tabId,
      method: last.method,
      origin: templatePath(last.url).origin,
      template: displayTemplate(last.url, { pathIndices, listNames }),
      requestType: last.requestType,
      responseFormat: best.responseFormat,
      requestIds: list.map((r) => r.id),
      lastStatus: last.status,
      statuses: Array.from(new Set(list.map((r) => r.status))),
      totalSize,
      averageSize: Math.round(totalSize / list.length),
      dataDetected: list.some((r) => r.analysis.dataDetected),
      confidence: sequences.some((p) => p.confidence !== 'low') && best.analysis.confidence !== 'low' ? 'high' : best.analysis.confidence,
      pagination,
      variableParams,
      params,
      pathParamIndices: pathIndices,
      isStaticOrTracking: list.every((r) => r.analysis.isStaticOrTracking),
      firstSeen: list[0].timestamp,
      lastSeen: last.timestamp,
    });
  }

  return groups.sort((a, b) => relevance(b) - relevance(a) || b.lastSeen.localeCompare(a.lastSeen));
}

/** Ranks likely data sources first: successful, structured, paginated, frequently requested. */
export function relevance(g: EndpointGroup): number {
  let score = CONFIDENCE_RANK[g.confidence] * 10;
  if (g.isStaticOrTracking) score -= 100;
  if (g.dataDetected) score += 20;
  if (g.lastStatus < 200 || g.lastStatus >= 300) score -= 40;
  const sequences = g.pagination.filter((p) => p.kind !== 'values');
  if (sequences.some((p) => p.confidence !== 'low')) score += 15;
  else if (sequences.length > 0) score += 5;
  return score + Math.min(g.requestIds.length, 5);
}
