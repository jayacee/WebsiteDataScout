/**
 * Reading and rewriting request variables: path segments (`/products/123456`), query
 * parameters, JSON/form bodies — including delimited lists such as `?products=123,456,789`.
 */

import type { ListDelimiter, ListInfo, ParamRef, ValueKind } from '../types/endpoint';
import { getAtPath, isPlainObject, parsePath, setAtPath } from '../shared/paths';

export interface ParamValue {
  ref: ParamRef;
  value: string;
  /** Readable name; for path segments it is derived from the preceding segment (`productId`). */
  name: string;
  kind: ValueKind;
  list?: ListInfo;
}

// ---------------------------------------------------------------------------
// Value classification
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

function digitCount(v: string): number {
  return v.match(/\d/g)?.length ?? 0;
}

/** IDs such as `B08N5WRWNW`, `SKU-12345`, `prod_8x7Hk2`, `123-blue-widget`. */
function isIdentifierLike(v: string): boolean {
  if (/^\d+-[a-z0-9-]+$/i.test(v)) return true;
  return /^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/.test(v) && digitCount(v) >= 2 && /[A-Za-z]/.test(v);
}

export function classifyValue(value: string): ValueKind {
  const v = value.trim();
  if (/^-?\d+$/.test(v)) return 'integer';
  if (/^-?\d*\.\d+$/.test(v)) return 'decimal';
  if (UUID.test(v)) return 'uuid';
  if (ISO_DATE.test(v)) return 'date';
  if (/^(true|false)$/i.test(v)) return 'boolean';
  if (/^[0-9a-f]{16,}$/i.test(v)) return 'hex';
  if (isIdentifierLike(v)) return 'identifier';
  if (/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/i.test(v)) return 'slug';
  return 'text';
}

const STRING_DELIMITERS: Exclude<ListDelimiter, 'json'>[] = [',', '|', ';'];

/** Detects delimited values such as `123,456,789` or `red|green`. */
export function detectList(value: string): ListInfo | undefined {
  for (const delimiter of STRING_DELIMITERS) {
    if (!value.includes(delimiter)) continue;
    const items = value.split(delimiter).map((s) => s.trim());
    if (items.length < 2 || items.some((i) => i === '' || /\s/.test(i) || i.length > 100)) continue;
    return { delimiter, items, itemKind: commonKind(items.map(classifyValue)) };
  }
  return undefined;
}

function commonKind(kinds: ValueKind[]): ValueKind {
  if (kinds.length === 0) return 'text';
  if (kinds.every((k) => k === kinds[0])) return kinds[0];
  if (kinds.every((k) => k === 'integer' || k === 'decimal')) return 'decimal';
  if (kinds.every((k) => ['integer', 'identifier', 'hex', 'uuid'].includes(k))) return 'identifier';
  return 'text';
}

const ID_KINDS: ValueKind[] = ['integer', 'uuid', 'hex', 'date', 'identifier'];

/** Whether a path segment is an ID (or a list of IDs) rather than a fixed part of the route. */
export function isVariableSegment(segment: string): boolean {
  const s = safeDecode(segment);
  if (ID_KINDS.includes(classifyValue(s))) return true;
  const list = detectList(s);
  return !!list && ID_KINDS.includes(list.itemKind);
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return text;
  }
}

export function singularize(word: string): string {
  if (/ies$/i.test(word) && word.length > 4) return word.slice(0, -3) + 'y';
  if (/(ses|xes|zes|ches|shes)$/i.test(word)) return word.slice(0, -2);
  if (/ss$/i.test(word) || word.length <= 3) return word;
  if (/s$/i.test(word)) return word.slice(0, -1);
  return word;
}

function camel(words: string[]): string {
  return words
    .filter(Boolean)
    .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join('');
}

/**
 * Names a path parameter after the segment before it:
 * `/products/123` → `productId`, `/categories/1,2` → `categoryIds`, `/page/3` → `page`.
 */
export function pathParamName(segments: string[], index: number, kind: ValueKind, isList: boolean): string {
  const prev = index > 0 ? safeDecode(segments[index - 1] ?? '') : '';
  const prevIsLiteral = prev !== '' && !isVariableSegment(prev) && /^[A-Za-z][\w.-]*$/.test(prev) && !/^v\d+(\.\d+)?$/i.test(prev);
  if (prevIsLiteral && /^(page|pages|p|pg)$/i.test(prev)) return 'page';
  const words = prevIsLiteral ? prev.split(/[-_.]+/) : [];
  if (words.length) words[words.length - 1] = singularize(words[words.length - 1]);
  const suffix = kind === 'date' ? 'Date' : kind === 'slug' || kind === 'text' ? 'Slug' : 'Id';
  if (!words.length) return (suffix[0].toLowerCase() + suffix.slice(1)) + (isList ? 's' : '');
  return camel(words) + suffix + (isList ? 's' : '');
}

/** Human label for a parameter. Pass the URL to name path segments. */
export function paramLabel(ref: ParamRef, url?: string): string {
  if (ref.location === 'path') {
    if (url) {
      const p = extractParams(url, undefined, [Number(ref.name)]).find((x) => sameParam(x.ref, ref));
      if (p) return `{${p.name}} (path)`;
    }
    return `path segment ${Number(ref.name)}`;
  }
  if (ref.location === 'body') return `body.${ref.name}`;
  return ref.name;
}

export function sameParam(a: ParamRef | undefined, b: ParamRef | undefined): boolean {
  return !!a && !!b && a.location === b.location && a.name === b.name;
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

function parseJsonBody(body: string | undefined): unknown {
  if (!body) return undefined;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function isFormBody(body: string): boolean {
  return /^[^=&\s{[]+=[^&]*(&[^=&\s]+=[^&]*)*$/.test(body.trim());
}

function scalarParam(ref: ParamRef, name: string, value: string): ParamValue {
  const list = detectList(value);
  return { ref, value, name, kind: list ? list.itemKind : classifyValue(value), list };
}

/** Flattens a JSON body into dot paths (skipping long text such as GraphQL queries). Arrays of primitives become lists. */
function flattenBody(value: unknown, prefix: string[], out: ParamValue[], depth = 0): void {
  if (depth > 5) return;
  const name = prefix.join('.');
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) flattenBody(v, [...prefix, k], out, depth + 1);
  } else if (Array.isArray(value)) {
    if (value.length > 0 && value.length <= 1000 && value.every((v) => typeof v === 'string' || typeof v === 'number')) {
      const items = value.map(String);
      out.push({ ref: { location: 'body', name }, value: items.join(','), name, kind: commonKind(items.map(classifyValue)), list: { delimiter: 'json', items, itemKind: commonKind(items.map(classifyValue)) } });
    }
  } else if (value !== null && value !== undefined) {
    const text = String(value);
    if (text.length <= 200) out.push(scalarParam({ location: 'body', name }, name, text));
  }
}

/**
 * Lists every variable of a request. Path segments that look like IDs are always included;
 * `extraPathIndices` adds segments found by comparing requests (such as slugs).
 */
export function extractParams(url: string, body?: string, extraPathIndices: number[] = []): ParamValue[] {
  const params: ParamValue[] = [];
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return params;
  }
  const segments = parsed.pathname.split('/');
  const usedNames = new Map<string, number>();
  segments.forEach((segment, index) => {
    if (!segment || !(isVariableSegment(segment) || extraPathIndices.includes(index))) return;
    const value = safeDecode(segment);
    const list = detectList(value);
    const kind = list ? list.itemKind : classifyValue(value);
    let name = pathParamName(segments, index, kind, !!list);
    const n = (usedNames.get(name) ?? 0) + 1;
    usedNames.set(name, n);
    if (n > 1) name = `${name}${n}`;
    params.push({ ref: { location: 'path', name: String(index) }, value, name, kind, list });
  });
  for (const [name, value] of parsed.searchParams) params.push(scalarParam({ location: 'query', name }, name, value));
  if (body) {
    const json = parseJsonBody(body);
    if (json !== undefined) flattenBody(json, [], params);
    else if (isFormBody(body)) for (const [name, value] of new URLSearchParams(body)) params.push(scalarParam({ location: 'body', name }, name, value));
  }
  return params;
}

export function getParam(url: string, body: string | undefined, ref: ParamRef): string | undefined {
  const extra = ref.location === 'path' ? [Number(ref.name)] : [];
  return extractParams(url, body, extra).find((p) => sameParam(p.ref, ref))?.value;
}

// ---------------------------------------------------------------------------
// Rewriting
// ---------------------------------------------------------------------------

/** Encodes a value but keeps list separators readable, as sites usually send them. */
export function encodeValue(value: string): string {
  return encodeURIComponent(value).replace(/%2C/gi, ',').replace(/%7C/gi, '|').replace(/%3B/gi, ';').replace(/%3A/gi, ':');
}

/**
 * Sets (or with `null`, removes) one query parameter while leaving every other parameter
 * byte-for-byte as it was. `URLSearchParams` would re-encode all commas as `%2C`.
 */
export function setRawQueryParam(url: string, name: string, encodedValue: string | null): string {
  const u = new URL(url);
  const pairs = u.search.replace(/^\?/, '').split('&').filter(Boolean);
  const out: string[] = [];
  let found = false;
  for (const pair of pairs) {
    const rawKey = pair.split('=', 1)[0];
    if (safeDecode(rawKey) !== name) {
      out.push(pair);
      continue;
    }
    if (!found && encodedValue !== null) out.push(`${rawKey}=${encodedValue}`);
    found = true;
  }
  if (!found && encodedValue !== null) out.push(`${encodeURIComponent(name)}=${encodedValue}`);
  u.search = out.length ? `?${out.join('&')}` : '';
  return u.toString();
}

function joinValues(values: readonly string[], delimiter: ListDelimiter): string {
  return values.join(delimiter === 'json' ? ',' : delimiter);
}

/**
 * Returns a new URL/body with the parameter set to `value`. An array is sent as a list:
 * joined with `delimiter` in URLs, or as a JSON array in JSON bodies (numbers stay numbers).
 */
export function applyParam(
  url: string,
  body: string | undefined,
  ref: ParamRef,
  value: string | number | readonly string[],
  delimiter: ListDelimiter = ',',
): { url: string; body: string | undefined } {
  const isList = Array.isArray(value);
  const list = value as readonly string[];
  if (ref.location === 'query') {
    const encoded = isList ? list.map(encodeValue).join(delimiter === 'json' ? ',' : delimiter) : encodeValue(String(value));
    return { url: setRawQueryParam(url, ref.name, encoded), body };
  }
  if (ref.location === 'path') {
    const u = new URL(url);
    const segments = u.pathname.split('/');
    segments[Number(ref.name)] = isList ? list.map(encodeValue).join(delimiter === 'json' ? ',' : delimiter) : encodeValue(String(value));
    u.pathname = segments.join('/');
    return { url: u.toString(), body };
  }
  const json = parseJsonBody(body);
  if (json !== undefined) {
    const path = parsePath(ref.name);
    const existing = getAtPath(json, path);
    let next: unknown;
    if (isList) {
      if (typeof existing === 'string' && delimiter !== 'json') next = joinValues(list, delimiter);
      else {
        const numeric = Array.isArray(existing) && existing.some((v) => typeof v === 'number') && list.every((v) => /^-?\d+(\.\d+)?$/.test(v));
        next = numeric ? list.map(Number) : [...list];
      }
    } else {
      next = typeof existing === 'string' ? String(value) : value;
    }
    return { url, body: JSON.stringify(setAtPath(json, path, next)) };
  }
  const form = new URLSearchParams(body ?? '');
  form.set(ref.name, isList ? joinValues(list, delimiter) : String(value));
  return { url, body: form.toString() };
}

/** Removes a parameter (JSON body values become null), e.g. to start cursor pagination from the beginning. */
export function clearParam(url: string, body: string | undefined, ref: ParamRef): { url: string; body: string | undefined } {
  if (ref.location === 'query') return { url: setRawQueryParam(url, ref.name, null), body };
  if (ref.location === 'path') return { url, body };
  const json = parseJsonBody(body);
  if (json !== undefined) return { url, body: JSON.stringify(setAtPath(json, parsePath(ref.name), null)) };
  const form = new URLSearchParams(body ?? '');
  form.delete(ref.name);
  return { url, body: form.toString() };
}

/** Splits user-entered values (one per line, or separated by commas, pipes, semicolons or tabs). */
export function parseValueList(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\n\r,|;\t]+/)) {
    const v = raw.trim();
    if (v && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

/** Shape of a JSON body (sorted key paths), used to keep different operations apart when grouping. */
export function bodyShape(body: string | undefined): string {
  if (!body) return '';
  const json = parseJsonBody(body);
  if (json === undefined) {
    return isFormBody(body) ? `form:${Array.from(new URLSearchParams(body).keys()).sort().join(',')}` : 'text';
  }
  const keys: string[] = [];
  const walk = (v: unknown, prefix: string, depth: number) => {
    if (!isPlainObject(v) || depth > 4) return;
    for (const [k, child] of Object.entries(v)) {
      const path = prefix ? `${prefix}.${k}` : k;
      keys.push(path);
      walk(child, path, depth + 1);
    }
  };
  walk(json, '', 0);
  const op = isPlainObject(json) ? json.operationName ?? (typeof json.query === 'string' ? json.query.slice(0, 80) : '') : '';
  return `json:${keys.sort().join(',')}|${String(op ?? '')}`;
}
