/**
 * Infers pagination parameters (page numbers, offsets, cursors) from repeated requests
 * to the same endpoint. Inferences are suggestions; the user confirms them before use.
 */

import type { Confidence, PaginationHint, PaginationInference, ParamRef } from '../types/endpoint';
import { REDACTED } from './redactor';
import { extractParams, paramLabel, type ParamValue } from './request-params';

export const PAGE_NAMES = /^(page|p|pg|page_?num(ber)?|page_?no|page_?index|current_?page|pagenum)$/i;
export const OFFSET_NAMES = /^(offset|skip|start|from|first_?result|start_?index|begin|startrow)$/i;
export const SIZE_NAMES = /^(limit|count|size|page_?size|per_?page|rows|num|take|max_?results|hits_?per_?page|results_?per_?page|first|last|page_?limit)$/i;
export const CURSOR_NAMES = /^(cursor|after|before|page_?token|next_?page_?token|continuation(_?token)?|next|next_?cursor|scroll_?id|marker|starting_?after|ending_?before|since_?id|max_?id)$/i;
const IGNORED_NAMES = /^(_|t|ts|timestamp|cb|cachebust(er)?|v|version|rand|random|nonce)$/i;

export interface ObservedRequest {
  url: string;
  body?: string;
  /** Parsed response value, when available, for cursor demonstration. */
  response?: unknown;
  /** Length of the main record collection in the response, if known. */
  recordCount?: number;
  hints?: PaginationHint[];
}

/** Name used for matching page/offset/cursor patterns. Path segments use their derived name (`/page/3` → `page`). */
function baseName(p: Pick<ParamValue, 'ref' | 'name'>): string {
  if (p.ref.location === 'body') return p.ref.name.split('.').pop() ?? p.ref.name;
  return p.ref.location === 'path' ? p.name : p.ref.name;
}

function refKey(ref: ParamRef): string {
  return `${ref.location}:${ref.name}`;
}

const isInteger = (v: string) => /^-?\d{1,12}$/.test(v);

/** Finds a path in `root` whose string/number value equals `target`. */
export function findValuePath(root: unknown, target: string, depth = 0, path: string[] = []): string[] | null {
  if (depth > 6 || root === null || root === undefined) return null;
  if (typeof root === 'string' || typeof root === 'number') return String(root) === target ? path : null;
  if (Array.isArray(root)) {
    // Cursors are usually outside record arrays, but GraphQL edges carry them per item: check the last item.
    if (root.length === 0) return null;
    const last = root.length - 1;
    return findValuePath(root[last], target, depth + 1, [...path, String(last)]);
  }
  if (typeof root === 'object') {
    for (const [k, v] of Object.entries(root as Record<string, unknown>)) {
      const found = findValuePath(v, target, depth + 1, [...path, k]);
      if (found) return found;
    }
  }
  return null;
}

function numericInference(
  ref: ParamRef,
  name: string,
  label: string,
  values: number[],
  observations: number,
  sizeParam: ParamValue | undefined,
  recordCount: number | undefined,
): PaginationInference | null {
  const distinct = Array.from(new Set(values)).sort((a, b) => a - b);
  const isPage = PAGE_NAMES.test(name);
  const isOffset = OFFSET_NAMES.test(name);

  if (distinct.length >= 2) {
    const diffs = distinct.slice(1).map((v, i) => v - distinct[i]);
    const step = diffs[0];
    const consistent = step > 0 && diffs.every((d) => d === step);
    if (!consistent) return null;
    if (!isPage && !isOffset && distinct.length < 3) return null;
    const kind = isOffset || (!isPage && step > 1) ? 'offset' : 'page';
    let confidence: Confidence = distinct.length >= 3 ? 'high' : 'medium';
    if (!isPage && !isOffset) confidence = 'medium';
    return {
      kind,
      param: ref,
      type: 'numeric',
      start: distinct[0],
      increment: step,
      end: distinct[distinct.length - 1],
      observations,
      confidence,
      sizeParam: kind === 'offset' ? sizeParam?.ref : undefined,
      explanation: `Observed ${label} = ${distinct.join(', ')} (step ${step}).`,
    };
  }

  // Single observation: only suggest for well-known names, with low confidence.
  if (!isPage && !isOffset) return null;
  const value = distinct[0];
  if (isPage) {
    return {
      kind: 'page',
      param: ref,
      type: 'numeric',
      start: value,
      increment: 1,
      end: value,
      observations,
      confidence: 'low',
      explanation: `${label} looks like a page number (seen once: ${value}). Assuming step 1 — please confirm.`,
    };
  }
  const size = sizeParam && isInteger(sizeParam.value) ? Number(sizeParam.value) : recordCount;
  return {
    kind: 'offset',
    param: ref,
    type: 'numeric',
    start: value,
    increment: size && size > 0 ? size : 1,
    end: value,
    observations,
    confidence: 'low',
    sizeParam: sizeParam?.ref,
    explanation: `${label} looks like an offset (seen once: ${value}). ${
      size ? `Assuming step ${size} from ${sizeParam ? sizeParam.name : 'records per response'}` : 'Step unknown'
    } — please confirm.`,
  };
}

export function inferPagination(requests: ObservedRequest[]): PaginationInference[] {
  if (requests.length === 0) return [];
  const perRequest = requests.map((r) => extractParams(r.url, r.body));
  const byKey = new Map<string, { ref: ParamRef; name: string; values: string[]; isList: boolean }>();
  perRequest.forEach((params) => {
    for (const p of params) {
      const key = refKey(p.ref);
      const entry = byKey.get(key) ?? { ref: p.ref, name: baseName(p), values: [], isList: false };
      entry.values.push(p.value);
      if (p.list) entry.isList = true;
      byKey.set(key, entry);
    }
  });

  const results: PaginationInference[] = [];
  const allParams = perRequest[perRequest.length - 1];
  const sizeParam = allParams.find((p) => SIZE_NAMES.test(baseName(p)) && isInteger(p.value));
  const lastUrl = requests[requests.length - 1].url;
  const recordCount = requests.find((r) => r.recordCount)?.recordCount;

  for (const { ref, name, values, isList } of byKey.values()) {
    // Delimited lists (ids=1,2,3) are suggested as "list of values" by the grouper, not as pagination.
    if (isList || IGNORED_NAMES.test(name) || values.some((v) => v === REDACTED)) continue;
    const label = paramLabel(ref, lastUrl);
    if (SIZE_NAMES.test(name) && !PAGE_NAMES.test(name)) continue;

    if (values.every(isInteger) && !CURSOR_NAMES.test(name)) {
      const inference = numericInference(ref, name, label, values.map(Number), values.length, sizeParam, recordCount);
      if (inference) results.push(inference);
      continue;
    }

    // Opaque cursor: look for a demonstrated hand-off (value in request i+1 found in response i).
    let demonstratedPath: string[] | null = null;
    let demonstrations = 0;
    for (let i = 0; i + 1 < requests.length; i++) {
      const next = perRequest[i + 1].find((p) => refKey(p.ref) === refKey(ref));
      if (!next || requests[i].response === undefined) continue;
      const found = findValuePath(requests[i].response, next.value);
      if (found) {
        demonstratedPath = found;
        demonstrations++;
      }
    }
    if (demonstratedPath) {
      results.push({
        kind: 'cursor',
        param: ref,
        type: 'opaque',
        observations: values.length,
        confidence: demonstrations >= 2 ? 'high' : 'medium',
        cursorResponsePath: demonstratedPath,
        explanation: `${label} receives the value of response field "${demonstratedPath.join('.')}" from the previous response.`,
      });
      continue;
    }
    if (CURSOR_NAMES.test(name)) {
      const hint = requests
        .flatMap((r) => r.hints ?? [])
        .find((h) => h.kind === 'cursor' || (h.kind === 'next' && typeof h.value === 'string' && !/^https?:|^\//.test(h.value)));
      results.push({
        kind: 'cursor',
        param: ref,
        type: 'opaque',
        observations: values.length,
        confidence: 'low',
        cursorResponsePath: hint?.path,
        explanation: `${label} looks like a cursor${
          hint ? `; the response field "${hint.path.join('.')}" may hold the next value` : ''
        }. Not yet demonstrated — please confirm.`,
      });
    }
  }

  // A response can reveal cursor pagination before any request has sent a cursor.
  if (!results.some((r) => r.kind === 'cursor')) {
    const hint = requests
      .flatMap((r) => r.hints ?? [])
      .find((h) => h.kind === 'cursor' && typeof h.value === 'string' && h.value.length > 0);
    if (hint) {
      const name = guessCursorParam(hint.path[hint.path.length - 1]);
      const bodyPath = findBodyKey(requests[requests.length - 1].body, name);
      results.push({
        kind: 'cursor',
        param: bodyPath ? { location: 'body', name: bodyPath } : { location: 'query', name },
        type: 'opaque',
        observations: 0,
        confidence: 'low',
        cursorResponsePath: hint.path,
        explanation: `The response contains a next cursor ("${hint.path.join('.')}"). The parameter name "${name}" is a guess — load another page on the website to confirm it.`,
      });
    }
  }

  const rank: Record<Confidence, number> = { high: 3, medium: 2, low: 1 };
  return results.sort((a, b) => rank[b.confidence] - rank[a.confidence] || b.observations - a.observations);
}

/** Finds `key` (even with a null value, like GraphQL `after: null`) in a JSON body; returns its dot path. */
function findBodyKey(body: string | undefined, key: string): string | null {
  if (!body) return null;
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }
  const visit = (v: unknown, path: string[], depth: number): string | null => {
    if (!v || typeof v !== 'object' || Array.isArray(v) || depth > 3) return null;
    for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
      if (k === key) return [...path, k].join('.');
      const found = visit(child, [...path, k], depth + 1);
      if (found) return found;
    }
    return null;
  };
  return visit(json, [], 0);
}

/** Common request parameter names for a cursor found under a given response key. */
export function guessCursorParam(responseKey: string): string {
  if (/end_?cursor/i.test(responseKey)) return 'after';
  if (/page_?token/i.test(responseKey)) return 'pageToken';
  if (/continuation/i.test(responseKey)) return 'continuation';
  if (/scroll_?id/i.test(responseKey)) return 'scroll_id';
  return 'cursor';
}

/** Finds a response hint suggesting the API ran out of results. */
export function suggestsNoMore(hints: PaginationHint[]): boolean {
  return hints.some((h) => h.kind === 'hasMore' && h.value === false);
}
