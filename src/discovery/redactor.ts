/**
 * Removes credentials and session values from captured request metadata.
 * Everything that is stored, displayed or exported passes through here first.
 */

import type { HeaderPair } from '../types/endpoint';
import { isPlainObject } from '../shared/paths';

export const REDACTED = '[REDACTED]';

/** Names of query parameters, body keys and headers that carry secrets. */
const SENSITIVE_NAME =
  /(^key$|pass(word|wd)?|secret|token|auth|api[-_]?key|apikey|access[-_]?key|session|sess(id)?|sid|csrf|xsrf|cookie|signature|^sig$|credential|bearer|jwt|private[-_]?key|client[-_]?secret|otp|code_verifier)/i;

/** Names that look sensitive by pattern but are pagination cursors we must keep visible. */
const CURSOR_ALLOWLIST = /^(page_?token|next_?page_?token|continuation_?token|cursor|after|before|end_?cursor|start_?cursor)$/i;

/** Request headers that are safe and useful to replay. Everything else is dropped. */
const APPROVED_HEADERS = new Set([
  'accept',
  'accept-language',
  'content-type',
  'x-requested-with',
  'apollo-require-preflight',
  'x-apollo-operation-name',
]);

const SENSITIVE_VALUE = [
  /^Bearer\s+\S+/i,
  /^Basic\s+\S+/i,
  /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+$/, // JWT
];

export function isSensitiveName(name: string): boolean {
  return SENSITIVE_NAME.test(name) && !CURSOR_ALLOWLIST.test(name);
}

export function isSensitiveValue(value: string): boolean {
  return SENSITIVE_VALUE.some((p) => p.test(value.trim()));
}

export function sanitizeHeaders(headers: HeaderPair[]): HeaderPair[] {
  return headers
    .filter((h) => APPROVED_HEADERS.has(h.name.toLowerCase()))
    .filter((h) => !isSensitiveValue(h.value))
    .map((h) => ({ name: h.name.toLowerCase(), value: h.value }));
}

export function redactUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  parsed.username = '';
  parsed.password = '';
  // Rewrite only the sensitive pairs, so other values (e.g. `ids=1,2,3`) keep their exact encoding.
  const pairs = parsed.search.replace(/^\?/, '').split('&').filter(Boolean);
  const out = pairs.map((pair) => {
    const eq = pair.indexOf('=');
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    const key = decodeSafe(rawKey);
    const value = eq === -1 ? '' : decodeSafe(pair.slice(eq + 1));
    return isSensitiveName(key) || isSensitiveValue(value) ? `${rawKey}=${REDACTED}` : pair;
  });
  parsed.search = out.length ? `?${out.join('&')}` : '';
  return parsed.toString().replace(/%5BREDACTED%5D/g, REDACTED);
}

function decodeSafe(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return text;
  }
}

export function redactJsonValue(value: unknown, depth = 0): unknown {
  if (depth > 20) return value;
  if (Array.isArray(value)) return value.map((v) => redactJsonValue(v, depth + 1));
  if (isPlainObject(value)) {
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      result[key] = isSensitiveName(key) && child !== null && typeof child !== 'object' ? REDACTED : redactJsonValue(child, depth + 1);
    }
    return result;
  }
  if (typeof value === 'string' && isSensitiveValue(value)) return REDACTED;
  return value;
}

/** Redacts a request body, handling JSON and form-encoded payloads. */
export function redactBody(text: string, mimeType: string): string {
  const mime = mimeType.toLowerCase();
  const trimmed = text.trim();
  if (mime.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.stringify(redactJsonValue(JSON.parse(text)));
    } catch {
      // fall through to form handling
    }
  }
  if (mime.includes('x-www-form-urlencoded') || /^[^=&\s]+=[^&]*(&[^=&\s]+=[^&]*)*$/.test(trimmed)) {
    const params = new URLSearchParams(text);
    const out = new URLSearchParams();
    for (const [key, value] of params) out.append(key, isSensitiveName(key) || isSensitiveValue(value) ? REDACTED : value);
    return out.toString().replace(/%5BREDACTED%5D/g, REDACTED);
  }
  return text;
}

/** True if a value has been redacted (and so a request cannot be replayed faithfully). */
export function containsRedaction(text: string | undefined): boolean {
  return !!text && text.includes(REDACTED);
}
