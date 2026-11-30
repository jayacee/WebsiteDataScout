/**
 * Transformations and filters applied to normalised records: regex extraction,
 * find/replace, splitting, casing, prefix/suffix, defaults, rounding, and record filters.
 * Rules refer to output field names. Invalid regular expressions are reported, not thrown.
 */

import type { FilterRule, NormalisedRecord, TransformRule } from '../types/record';
import { analyseValue } from './numeric-parser';

function compile(pattern: string | undefined, flags = ''): RegExp | null {
  if (!pattern) return null;
  try {
    return new RegExp(pattern, flags);
  } catch {
    return null;
  }
}

function asText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export function applyTransform(value: unknown, rule: TransformRule): unknown {
  switch (rule.op) {
    case 'regex': {
      const re = compile(rule.arg);
      if (!re || value === null || value === undefined) return value;
      const m = asText(value).match(re);
      if (!m) return null;
      const group = rule.arg2 === undefined || rule.arg2 === '' ? (m.length > 1 ? 1 : 0) : Number(rule.arg2);
      return m[group] ?? null;
    }
    case 'replace': {
      if (value === null || value === undefined || !rule.arg) return value;
      const re = compile(rule.arg, 'g');
      return re ? asText(value).replace(re, rule.arg2 ?? '') : asText(value).split(rule.arg).join(rule.arg2 ?? '');
    }
    case 'split': {
      if (value === null || value === undefined) return value;
      if (Array.isArray(value)) return value;
      return asText(value)
        .split(rule.arg || ',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    case 'lowercase':
      return typeof value === 'string' ? value.toLowerCase() : value;
    case 'uppercase':
      return typeof value === 'string' ? value.toUpperCase() : value;
    case 'prefix':
      return value === null || value === undefined || value === '' ? value : `${rule.arg ?? ''}${asText(value)}`;
    case 'suffix':
      return value === null || value === undefined || value === '' ? value : `${asText(value)}${rule.arg ?? ''}`;
    case 'default':
      return value === null || value === undefined || value === '' ? rule.arg ?? '' : value;
    case 'round': {
      const n = typeof value === 'number' ? value : analyseValue(value).value;
      if (n === null || n === undefined || !Number.isFinite(n)) return value;
      const decimals = Math.max(0, Math.min(10, Number(rule.arg ?? 0) || 0));
      return Number(n.toFixed(decimals));
    }
    case 'number': {
      if (typeof value === 'number') return value;
      const n = analyseValue(value).value;
      return n ?? (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null);
    }
  }
}

function compare(value: unknown, rule: FilterRule): boolean {
  const text = asText(value);
  const target = rule.value ?? '';
  switch (rule.op) {
    case 'equals':
      return text === target;
    case 'notEquals':
      return text !== target;
    case 'contains':
      return text.toLowerCase().includes(target.toLowerCase());
    case 'notContains':
      return !text.toLowerCase().includes(target.toLowerCase());
    case 'empty':
      return value === null || value === undefined || text === '' || (Array.isArray(value) && value.length === 0);
    case 'notEmpty':
      return !(value === null || value === undefined || text === '' || (Array.isArray(value) && value.length === 0));
    case 'gt':
    case 'lt': {
      const n = typeof value === 'number' ? value : analyseValue(value).value;
      const t = Number(target);
      if (n === null || n === undefined || !Number.isFinite(t)) return false;
      return rule.op === 'gt' ? n > t : n < t;
    }
    case 'regex': {
      const re = compile(target, 'i');
      return re ? re.test(text) : false;
    }
  }
}

export interface TransformResult {
  records: NormalisedRecord[];
  warnings: string[];
  filteredOut: number;
}

export function applyTransformsAndFilters(records: NormalisedRecord[], transforms: TransformRule[] = [], filters: FilterRule[] = []): TransformResult {
  const warnings: string[] = [];
  const fields = new Set(records.flatMap((r) => Object.keys(r)));
  for (const rule of [...transforms, ...filters]) {
    if (records.length && !fields.has(rule.field)) warnings.push(`Rule for "${rule.field}" was skipped: no such output field.`);
  }
  for (const rule of transforms) {
    if (rule.op === 'regex' && rule.arg && !compile(rule.arg)) warnings.push(`Invalid regular expression for "${rule.field}": ${rule.arg}`);
  }
  for (const rule of filters) if (rule.op === 'regex' && rule.value && !compile(rule.value)) warnings.push(`Invalid filter expression for "${rule.field}": ${rule.value}`);

  const transformed = transforms.length
    ? records.map((r) => {
        const out = { ...r };
        for (const rule of transforms) if (rule.field in out) out[rule.field] = applyTransform(out[rule.field], rule);
        return out;
      })
    : records;
  const kept = filters.length ? transformed.filter((r) => filters.every((f) => compare(r[f.field], f))) : transformed;
  if (kept.length < transformed.length) warnings.push(`${transformed.length - kept.length} record(s) were removed by filters.`);
  return { records: kept, warnings, filteredOut: transformed.length - kept.length };
}
