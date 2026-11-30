/** Detects fields across a set of records, with their types, coverage and examples. */

import type { DetectedType, FieldInfo } from '../types/record';
import { isPlainObject } from '../shared/paths';
import { analyseValue, isNumericType } from './numeric-parser';

const MAX_FLATTEN_DEPTH = 3;

/** Flattens nested objects into dot paths. Arrays are kept as values. */
export function flattenRecord(record: unknown, prefix = '', depth = 0, out: Record<string, unknown> = {}): Record<string, unknown> {
  if (!isPlainObject(record)) {
    out[prefix || 'value'] = record;
    return out;
  }
  for (const [key, value] of Object.entries(record)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value) && depth < MAX_FLATTEN_DEPTH && Object.keys(value).length > 0) {
      flattenRecord(value, path, depth + 1, out);
    } else {
      out[path] = value;
    }
  }
  return out;
}

function combineTypes(types: DetectedType[]): DetectedType {
  const meaningful = types.filter((t) => t !== 'null');
  if (meaningful.length === 0) return 'null';
  const unique = Array.from(new Set(meaningful));
  if (unique.length === 1) return unique[0];
  if (unique.every((t) => t === 'integer' || t === 'decimal')) return 'decimal';
  if (unique.includes('identifier') && unique.every((t) => t === 'identifier' || t === 'integer')) return 'identifier';
  // Mostly one type? Use the dominant one if it covers 80% of values.
  const counts = new Map<DetectedType, number>();
  for (const t of meaningful) counts.set(t, (counts.get(t) ?? 0) + 1);
  const [top, n] = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];
  return n / meaningful.length >= 0.8 ? top : 'mixed';
}

export function detectFields(records: unknown[], sampleSize = 200): FieldInfo[] {
  const sample = records.slice(0, sampleSize);
  if (sample.length === 0) return [];
  const stats = new Map<string, { types: DetectedType[]; examples: unknown[]; count: number; units: Set<string>; currencies: Set<string> }>();
  const order: string[] = [];

  for (const record of sample) {
    for (const [path, value] of Object.entries(flattenRecord(record))) {
      let s = stats.get(path);
      if (!s) {
        s = { types: [], examples: [], count: 0, units: new Set(), currencies: new Set() };
        stats.set(path, s);
        order.push(path);
      }
      const analysis = analyseValue(value, path);
      s.types.push(analysis.type);
      s.count++;
      if (analysis.unit) s.units.add(analysis.unit);
      if (analysis.currency) s.currencies.add(analysis.currency);
      if (s.examples.length < 3 && value !== null && value !== undefined && value !== '') s.examples.push(value);
    }
  }

  return order.map((path) => {
    const s = stats.get(path)!;
    const type = combineTypes(s.types);
    return {
      path,
      type,
      coverage: Math.round((s.count / sample.length) * 100) / 100,
      examples: s.examples,
      unit: s.units.size === 1 ? Array.from(s.units)[0] : undefined,
      currency: s.currencies.size === 1 ? Array.from(s.currencies)[0] : undefined,
      numeric: isNumericType(type),
    };
  });
}
