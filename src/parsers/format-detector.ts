/**
 * Detects a response's format from both its content-type header and its body,
 * because many sites label responses incorrectly.
 */

import type { ResponseFormat } from '../types/endpoint';

const BINARY_MIME = /^(image|audio|video|font)\/|application\/(octet-stream|pdf|zip|wasm|x-protobuf|protobuf|grpc)/i;

export function normaliseMime(contentType: string | undefined | null): string {
  return (contentType ?? '').split(';')[0].trim().toLowerCase();
}

function looksLikeJson(body: string): boolean {
  const t = stripJsonPrefix(body).trimStart();
  if (!(t.startsWith('{') || t.startsWith('['))) return false;
  try {
    JSON.parse(stripJsonPrefix(body));
    return true;
  } catch {
    return false;
  }
}

/** Removes common anti-JSON-hijacking prefixes such as `)]}'` or `while(1);`. */
export function stripJsonPrefix(body: string): string {
  return body.replace(/^\s*(\)\]\}'?,?|while\s*\(1\);|for\s*\(;;\);)\s*/, '');
}

function looksLikeGraphql(parsed: unknown): boolean {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
  const keys = Object.keys(parsed);
  return keys.includes('data') && keys.every((k) => ['data', 'errors', 'extensions'].includes(k));
}

function looksLikeXml(body: string): boolean {
  const t = body.trimStart();
  if (t.startsWith('<?xml')) return true;
  if (!t.startsWith('<')) return false;
  return !/^<(!doctype\s+html|html|head|body)\b/i.test(t) && /^<[A-Za-z_][\w:.-]*[\s>/]/.test(t);
}

function looksLikeHtml(body: string): boolean {
  return /^\s*(<!doctype\s+html|<html\b|<head\b|<body\b)/i.test(body) || /<(div|span|p|table|ul)\b[^>]*>/i.test(body.slice(0, 2000));
}

function looksLikeCsv(body: string): boolean {
  const lines = body.split(/\r?\n/).filter((l) => l.trim()).slice(0, 6);
  if (lines.length < 2) return false;
  for (const delimiter of [',', ';', '\t']) {
    const counts = lines.map((l) => l.split(delimiter).length);
    if (counts[0] > 1 && counts.every((c) => c === counts[0])) return true;
  }
  return false;
}

export interface FormatDetectionInput {
  mimeType?: string | null;
  body?: string | null;
  /** True when the request body was a GraphQL operation. */
  graphqlRequest?: boolean;
}

export function detectFormat({ mimeType, body, graphqlRequest }: FormatDetectionInput): ResponseFormat {
  const mime = normaliseMime(mimeType);
  const text = body ?? '';
  if (BINARY_MIME.test(mime)) return 'binary';
  if (!text.trim()) return 'empty';

  if (mime === 'application/ld+json') return 'json-ld';
  if (mime.includes('json') || looksLikeJson(text)) {
    if (looksLikeJson(text)) {
      const parsed = JSON.parse(stripJsonPrefix(text));
      if (graphqlRequest || (mime.includes('graphql') && looksLikeGraphql(parsed))) return 'graphql';
      if (graphqlRequest === undefined && looksLikeGraphql(parsed)) return 'graphql';
      return 'json';
    }
    // Labelled as JSON but not parseable: report as text so the parse error is surfaced.
    return mime.includes('json') ? 'json' : 'text';
  }
  if (mime === 'text/csv' || mime === 'application/csv') return 'csv';
  if (mime.includes('xml') && !mime.includes('html')) return looksLikeHtml(text) && !looksLikeXml(text) ? 'html' : 'xml';
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return looksLikeXml(text) && !looksLikeHtml(text) ? 'xml' : 'html';
  if (looksLikeXml(text)) return 'xml';
  if (looksLikeHtml(text)) return 'html';
  if (looksLikeCsv(text)) return 'csv';
  if (mime.startsWith('text/') || mime === '' || mime.includes('javascript')) return 'text';
  return 'unknown';
}

export const FORMAT_LABELS: Record<ResponseFormat, string> = {
  json: 'JSON',
  'json-ld': 'JSON-LD',
  graphql: 'GraphQL JSON',
  xml: 'XML',
  html: 'HTML',
  csv: 'CSV',
  text: 'Text',
  binary: 'Binary',
  empty: 'Empty',
  unknown: 'Unknown',
};

export function isJsonFormat(format: ResponseFormat): boolean {
  return format === 'json' || format === 'json-ld' || format === 'graphql';
}
