/**
 * Normalisation layer applied before preview and export: selects fields, standardises
 * names, trims text, converts numbers (never identifiers) and reports inconsistencies.
 */

import type { FieldSelection, NormalisedRecord, OutputType, SchemaField } from '../types/record';
import { detectFields, flattenRecord } from './field-detector';
import { analyseValue, isNumericType } from './numeric-parser';

export interface NormaliseOptions {
  /** Keep the original values of converted fields under `_raw`. */
  preserveRaw?: boolean;
  /** Add `_source` (URL and page) to each record. */
  includeSource?: boolean;
  sources?: Array<{ url: string; page: number }>;
}

export interface NormaliseResult {
  records: NormalisedRecord[];
  schema: SchemaField[];
  warnings: string[];
}

/** "Product Title" → "productTitle", "price.amount" → "priceAmount". */
export function standardiseName(name: string): string {
  const words = name
    .replace(/@/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  if (words.length === 0) return 'field';
  const camel = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join('');
  return /^\d/.test(camel) ? `f${camel}` : camel;
}

export function cleanString(value: string): string {
  return value.replace(/[ \s]+/g, ' ').trim();
}

/** Default field selections for every detected field. */
export function defaultSelections(records: unknown[]): FieldSelection[] {
  const used = new Set<string>();
  return detectFields(records).map((f) => {
    let name = standardiseName(f.path);
    let n = 2;
    while (used.has(name)) name = `${standardiseName(f.path)}${n++}`;
    used.add(name);
    return { path: f.path, outputName: name, type: 'auto' as OutputType };
  });
}

interface Converted {
  value: unknown;
  changed: boolean;
  failed: boolean;
}

export function convertValue(raw: unknown, type: OutputType, path: string): Converted {
  if (raw === undefined || raw === null) return { value: null, changed: false, failed: false };
  if (type === 'raw') return { value: raw, changed: false, failed: false };
  if (type === 'string') {
    const value = typeof raw === 'string' ? cleanString(raw) : typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
    return { value, changed: value !== raw, failed: false };
  }
  const analysis = analyseValue(raw, path);
  if (type === 'number') {
    if (analysis.value !== null) return { value: analysis.value, changed: analysis.value !== raw, failed: false };
    if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw.trim()))) {
      return { value: Number(raw.trim()), changed: true, failed: false };
    }
    return { value: null, changed: true, failed: raw !== '' };
  }
  if (type === 'boolean') {
    if (typeof raw === 'boolean') return { value: raw, changed: false, failed: false };
    const text = String(raw).trim().toLowerCase();
    if (['true', 'yes', '1', 'y'].includes(text)) return { value: true, changed: true, failed: false };
    if (['false', 'no', '0', 'n', ''].includes(text)) return { value: false, changed: true, failed: false };
    return { value: null, changed: true, failed: true };
  }

  // auto
  if (analysis.type === 'identifier') {
    const value = typeof raw === 'string' ? raw.trim() : String(raw);
    return { value, changed: value !== raw, failed: false };
  }
  if (isNumericType(analysis.type) && analysis.value !== null) return { value: analysis.value, changed: analysis.value !== raw, failed: false };
  if (analysis.type === 'boolean' && typeof raw === 'string') return { value: raw.trim().toLowerCase() === 'true', changed: true, failed: false };
  if (analysis.type === 'null') return { value: null, changed: raw !== null, failed: false };
  if (typeof raw === 'string') {
    const value = cleanString(raw);
    return { value, changed: value !== raw, failed: false };
  }
  return { value: raw, changed: false, failed: false };
}

function schemaType(values: unknown[], selection: FieldSelection): string {
  const seen = new Set(values.filter((v) => v !== null && v !== undefined).map((v) => (Array.isArray(v) ? 'array' : typeof v)));
  if (seen.size === 0) return 'null';
  if (seen.size > 1) return 'mixed';
  const t = Array.from(seen)[0];
  if (selection.type === 'raw' && t === 'object') return 'object';
  return t;
}

export function normaliseRecords(raw: unknown[], selections: FieldSelection[], options: NormaliseOptions = {}): NormaliseResult {
  const warnings: string[] = [];
  const flat = raw.map((r) => flattenRecord(r));
  const missing = new Map<string, number>();
  const failures = new Map<string, number>();
  const unitByField = new Map<string, string>();

  const records = flat.map((record, index) => {
    const out: NormalisedRecord = {};
    const rawValues: Record<string, unknown> = {};
    for (const sel of selections) {
      const value = sel.path in record ? record[sel.path] : getNested(raw[index], sel.path);
      if (value === undefined) missing.set(sel.path, (missing.get(sel.path) ?? 0) + 1);
      const converted = convertValue(value, sel.type, sel.path);
      if (converted.failed) failures.set(sel.path, (failures.get(sel.path) ?? 0) + 1);
      if (converted.changed && options.preserveRaw && value !== undefined) rawValues[sel.outputName] = value;
      if (!unitByField.has(sel.outputName) && sel.type !== 'string' && sel.type !== 'raw') {
        const a = analyseValue(value, sel.path);
        if (a.unit) unitByField.set(sel.outputName, a.unit);
      }
      out[sel.outputName] = converted.value;
    }
    if (options.preserveRaw && Object.keys(rawValues).length > 0) out._raw = rawValues;
    if (options.includeSource && options.sources?.[index]) out._source = options.sources[index];
    return out;
  });

  for (const [path, count] of missing) {
    if (count === records.length) warnings.push(`Field "${path}" was not found in any record.`);
    else warnings.push(`Field "${path}" is missing in ${count} of ${records.length} records (exported as null).`);
  }
  for (const [path, count] of failures) warnings.push(`${count} value(s) of "${path}" could not be converted and were exported as null.`);

  const schema: SchemaField[] = selections.map((sel) => {
    const field: SchemaField = { name: sel.outputName, sourcePath: sel.path, type: schemaType(records.map((r) => r[sel.outputName]), sel) };
    const unit = unitByField.get(sel.outputName);
    if (unit) field.unit = unit;
    return field;
  });

  return { records, schema, warnings };
}

/** Reads a dotted path that may run through arrays (e.g. `images.0.url`). */
function getNested(record: unknown, path: string): unknown {
  let current: unknown = record;
  for (const key of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}
