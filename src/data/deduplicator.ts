/** Duplicate detection by full record content or by chosen key fields. */

import type { DedupeConfig } from '../types/scrape-job';
import { flattenRecord } from './field-detector';
import { hashString, stableStringify } from '../shared/paths';

export function dedupeKey(record: unknown, config: DedupeConfig): string {
  if (config.mode === 'keys' && config.keys.length > 0) {
    const flat = flattenRecord(record);
    return hashString(stableStringify(config.keys.map((k) => flat[k] ?? null)));
  }
  return hashString(stableStringify(record));
}

export class Deduplicator {
  private seen = new Set<string>();

  constructor(
    private readonly config: DedupeConfig,
    existingKeys: Iterable<string> = [],
  ) {
    for (const k of existingKeys) this.seen.add(k);
  }

  /** Returns the record's key, and whether it is a duplicate under the configured rule. */
  check(record: unknown): { key: string; duplicate: boolean } {
    const key = dedupeKey(record, this.config);
    if (this.config.mode === 'none') return { key, duplicate: false };
    const duplicate = this.seen.has(key);
    this.seen.add(key);
    return { key, duplicate };
  }
}

export function removeDuplicates<T>(records: T[], config: DedupeConfig): { records: T[]; duplicates: number } {
  if (config.mode === 'none') return { records, duplicates: 0 };
  const d = new Deduplicator(config);
  const out = records.filter((r) => !d.check(r).duplicate);
  return { records: out, duplicates: records.length - out.length };
}
