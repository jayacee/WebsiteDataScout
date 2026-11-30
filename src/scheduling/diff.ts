/** Change detection between two runs of the same extraction. */

import type { ChangeSummary } from '../types/scrape-job';
import { flattenRecord } from '../data/field-detector';
import { hashString, stableStringify } from '../shared/paths';

/** Most keys kept per category, so a summary stays small enough for extension storage. */
const MAX_KEYS = 10_000;

/** Identity of a record across runs: its match-key values, or the whole record. */
export function matchKey(record: unknown, matchKeys: string[]): string {
  if (matchKeys.length === 0) return hashString(stableStringify(record));
  const flat = flattenRecord(record);
  return hashString(stableStringify(matchKeys.map((k) => flat[k] ?? null)));
}

export function compareRuns(previous: unknown[], current: unknown[], matchKeys: string[], previousJobId?: string): ChangeSummary {
  const before = new Map<string, string>();
  for (const r of previous) before.set(matchKey(r, matchKeys), hashString(stableStringify(r)));

  const seen = new Set<string>();
  const addedKeys: string[] = [];
  const changedKeys: string[] = [];
  let added = 0;
  let changed = 0;
  let unchanged = 0;
  for (const r of current) {
    const key = matchKey(r, matchKeys);
    if (seen.has(key)) continue;
    seen.add(key);
    const old = before.get(key);
    if (old === undefined) {
      added++;
      if (addedKeys.length < MAX_KEYS) addedKeys.push(key);
    } else if (old !== hashString(stableStringify(r))) {
      changed++;
      if (changedKeys.length < MAX_KEYS) changedKeys.push(key);
    } else {
      unchanged++;
    }
  }
  let removed = 0;
  for (const key of before.keys()) if (!seen.has(key)) removed++;
  return { previousJobId, matchKeys, added, removed, changed, unchanged, addedKeys, changedKeys, comparedAt: new Date().toISOString() };
}

export function describeChanges(c: ChangeSummary): string {
  if (c.previousJobId === undefined) return 'First run — nothing to compare with yet.';
  return `${c.added} new, ${c.changed} changed, ${c.removed} removed (${c.unchanged} unchanged) since the previous run.`;
}
