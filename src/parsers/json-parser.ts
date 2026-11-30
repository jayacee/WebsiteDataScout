/** JSON parsing plus detection of record collections and pagination metadata. */

import type { PaginationHint, RecordCollectionCandidate } from '../types/endpoint';
import { isPlainObject } from '../shared/paths';
import { stripJsonPrefix } from './format-detector';

export type ParseResult<T = unknown> = { ok: true; value: T } | { ok: false; error: string };

export function parseJson(text: string): ParseResult {
  try {
    return { ok: true, value: JSON.parse(stripJsonPrefix(text)) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

const COLLECTION_NAMES = /^(results?|items?|data|records?|rows|entries|list|products?|hits|edges|nodes|docs|documents|objects|listings?|values|content|collection|articles?|posts?|users?|elements)$/i;
const MAX_DEPTH = 6;

/**
 * Finds arrays of objects that are likely to be the response's main record collection,
 * ranked best first.
 */
export function findRecordCollections(root: unknown): RecordCollectionCandidate[] {
  const candidates: RecordCollectionCandidate[] = [];

  const visit = (value: unknown, path: string[], depth: number) => {
    if (depth > MAX_DEPTH) return;
    if (Array.isArray(value)) {
      const objects = value.filter(isPlainObject);
      if (objects.length > 0 && objects.length >= value.length * 0.8) {
        const sample = objects.slice(0, 20);
        const fieldCount = sample.reduce((n, o) => n + Object.keys(o).length, 0) / sample.length;
        const name = path[path.length - 1] ?? '';
        let score = Math.log2(objects.length + 1) * 10 + Math.min(fieldCount, 15) * 2;
        if (COLLECTION_NAMES.test(name)) score += 15;
        if (path.length === 0) score += 5;
        score -= depth * 2;
        candidates.push({ path, length: value.length, fieldCount: Math.round(fieldCount * 10) / 10, score: Math.round(score) });
      }
      // Look inside the first element for nested collections (e.g. GraphQL edges).
      if (value.length > 0) visit(value[0], [...path, '0'], depth + 1);
      return;
    }
    if (isPlainObject(value)) {
      for (const [key, child] of Object.entries(value)) visit(child, [...path, key], depth + 1);
    }
  };

  visit(root, [], 0);
  // Collections nested inside the first element of another array are rarely the main
  // collection; keep them but rank them lower.
  for (const c of candidates) if (c.path.includes('0')) c.score -= 20;
  return candidates.sort((a, b) => b.score - a.score);
}

const HINT_PATTERNS: Array<[PaginationHint['kind'], RegExp]> = [
  ['hasMore', /^(has_?more|has_?next(_?page)?|more|more_?results|is_?last(_?page)?|last)$/i],
  ['cursor', /^(next_?cursor|end_?cursor|cursor|next_?page_?token|continuation(_?token)?|after|scroll_?id|next_?token|page_?token)$/i],
  ['next', /^(next|next_?page|next_?url|next_?link|next_?href)$/i],
  ['total', /^(total|total_?count|total_?results|total_?items|total_?records|total_?hits|num_?found|total_?pages|page_?count|pages)$/i],
  ['count', /^(count|size|per_?page|page_?size|limit|result_?count)$/i],
  ['page', /^(page|current_?page|page_?number|page_?index|offset|skip|start)$/i],
  ['pageInfo', /^(page_?info|pagination|paging|meta|links)$/i],
];

/** Finds response properties that describe pagination: next links, cursors, totals, etc. */
export function findPaginationHints(root: unknown): PaginationHint[] {
  const hints: PaginationHint[] = [];
  const visit = (value: unknown, path: string[], depth: number) => {
    if (!isPlainObject(value) || depth > 4) return;
    for (const [key, child] of Object.entries(value)) {
      const childPath = [...path, key];
      for (const [kind, pattern] of HINT_PATTERNS) {
        if (!pattern.test(key)) continue;
        if (kind === 'pageInfo') {
          if (isPlainObject(child)) hints.push({ kind, path: childPath, value: '{…}' });
        } else if (child === null || ['string', 'number', 'boolean'].includes(typeof child)) {
          hints.push({ kind, path: childPath, value: child });
        }
        break;
      }
      if (isPlainObject(child)) visit(child, childPath, depth + 1);
    }
  };
  visit(root, [], 0);
  return hints;
}

/** Describes the top-level shape of a JSON value in a few words. */
export function describeJson(value: unknown): string {
  if (Array.isArray(value)) {
    const kind = value.length > 0 && isPlainObject(value[0]) ? 'objects' : 'values';
    return `JSON array of ${value.length} ${kind}`;
  }
  if (isPlainObject(value)) return `JSON object with ${Object.keys(value).length} keys`;
  return `JSON ${value === null ? 'null' : typeof value}`;
}
