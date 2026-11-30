/**
 * Produces the request for each step of a paginated extraction and decides when to stop.
 * Cursor values are only ever read from responses — never calculated.
 */

import type { ApiPaginationConfig, JobCursorState, ReplayableRequest } from '../types/scrape-job';
import { applyParam, clearParam } from '../discovery/request-params';
import { getAtPath, hashString, stableStringify } from '../shared/paths';
import { findPaginationHints } from '../parsers/json-parser';

export function initialCursorState(pagination: ApiPaginationConfig): JobCursorState {
  return {
    requestIndex: 0,
    // For list-of-values mode, nextValue is the index of the next batch.
    nextValue: pagination.type === 'page' || pagination.type === 'offset' ? pagination.start : pagination.type === 'values' ? 0 : null,
    cursor: null,
    seenCursors: [],
    seenPageHashes: [],
    page: 1,
  };
}

/** The values sent by the batch at `index` in list-of-values mode. */
export function valueBatch(pagination: ApiPaginationConfig, index: number): string[] {
  const size = Math.max(1, pagination.batchSize ?? 1);
  return (pagination.values ?? []).slice(index * size, (index + 1) * size);
}

export function batchCount(pagination: ApiPaginationConfig): number {
  return Math.ceil((pagination.values?.length ?? 0) / Math.max(1, pagination.batchSize ?? 1));
}

export function buildPageRequest(base: ReplayableRequest, pagination: ApiPaginationConfig, state: JobCursorState): ReplayableRequest {
  if (pagination.type === 'none' || !pagination.param) return base;
  let next: { url: string; body: string | undefined };
  if (pagination.type === 'values') {
    const batch = valueBatch(pagination, state.nextValue ?? 0);
    // A single value goes out as a scalar (e.g. a path ID); several are sent as a list.
    const value = batch.length === 1 && pagination.delimiter !== 'json' ? batch[0] : batch;
    next = applyParam(base.url, base.body, pagination.param, value, pagination.delimiter ?? ',');
  } else if (pagination.type === 'cursor') {
    next = state.cursor === null ? clearParam(base.url, base.body, pagination.param) : applyParam(base.url, base.body, pagination.param, state.cursor);
  } else {
    next = applyParam(base.url, base.body, pagination.param, state.nextValue ?? pagination.start);
  }
  return { ...base, url: next.url, body: base.method === 'POST' ? next.body : undefined };
}

export interface AdvanceInput {
  pagination: ApiPaginationConfig;
  state: JobCursorState;
  parsed: unknown;
}

export interface AdvanceResult {
  state: JobCursorState;
  stopReason?: string;
}

export function pageHash(items: unknown[]): string {
  return hashString(stableStringify(items));
}

/** Moves pagination state forward after a successful response. */
export function advance({ pagination, state, parsed }: AdvanceInput): AdvanceResult {
  const next: JobCursorState = { ...state, requestIndex: state.requestIndex + 1, page: state.page + 1 };
  if (pagination.type === 'none') return { state: next, stopReason: 'Single request completed (no pagination configured).' };
  if (pagination.type === 'values') {
    const index = (state.nextValue ?? 0) + 1;
    const total = pagination.values?.length ?? 0;
    if (index >= batchCount(pagination)) return { state: { ...next, nextValue: index }, stopReason: `All ${total} values were requested.` };
    return { state: { ...next, nextValue: index } };
  }

  const hints = findPaginationHints(parsed);
  const isLastFlag = (key: string) => /is_?last(_?page)?|^last$/i.test(key);
  const flags = hints.filter((h) => h.kind === 'hasMore');
  if (flags.some((h) => !isLastFlag(h.path[h.path.length - 1]) && (h.value === false || h.value === 'false'))) {
    return { state: next, stopReason: 'The server indicated there are no more results.' };
  }
  if (flags.some((h) => isLastFlag(h.path[h.path.length - 1]) && (h.value === true || h.value === 'true'))) {
    return { state: next, stopReason: 'The server indicated this was the last page.' };
  }

  if (pagination.type === 'cursor') {
    const cursor = pagination.cursorResponsePath ? getAtPath(parsed, pagination.cursorResponsePath) : undefined;
    if (cursor === undefined || cursor === null || cursor === '') {
      return { state: next, stopReason: 'No next cursor in the response — reached the end.' };
    }
    const value = String(cursor);
    if (value === state.cursor || state.seenCursors.includes(value)) {
      return { state: next, stopReason: 'The same cursor was returned again — stopped to avoid a loop.' };
    }
    return { state: { ...next, cursor: value, seenCursors: [...state.seenCursors.slice(-200), value] } };
  }

  const current = state.nextValue ?? pagination.start;
  const value = current + pagination.increment;
  if (pagination.end !== null && value > pagination.end) {
    return { state: { ...next, nextValue: value }, stopReason: `Reached the configured end value (${pagination.end}).` };
  }
  // Total-count hints: stop once the offset has passed the total.
  const total = hints.find((h) => h.kind === 'total' && typeof h.value === 'number' && /total(_?count|_?results|_?items|_?records|_?hits)?$|num_?found/i.test(h.path[h.path.length - 1]));
  if (pagination.type === 'offset' && total && value >= (total.value as number)) {
    return { state: { ...next, nextValue: value }, stopReason: `Collected all ${total.value} results reported by the server.` };
  }
  const totalPages = hints.find((h) => h.kind === 'total' && typeof h.value === 'number' && /total_?pages|page_?count|^pages$/i.test(h.path[h.path.length - 1]));
  if (pagination.type === 'page' && totalPages && value > (totalPages.value as number)) {
    return { state: { ...next, nextValue: value }, stopReason: `Reached the last page (${totalPages.value}) reported by the server.` };
  }
  return { state: { ...next, nextValue: value } };
}
