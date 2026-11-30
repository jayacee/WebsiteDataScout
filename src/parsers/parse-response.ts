/** Parses a response body into a JavaScript value according to its detected format. */

import type { ResponseFormat } from '../types/endpoint';
import { parseJson, type ParseResult } from './json-parser';
import { parseXml } from './xml-parser';
import { parseCsv } from './csv-parser';
import { extractTables, parseHtml } from './html-parser';

export function parseResponse(format: ResponseFormat, text: string): ParseResult {
  switch (format) {
    case 'json':
    case 'json-ld':
    case 'graphql':
      return parseJson(text);
    case 'xml':
      return parseXml(text);
    case 'csv':
      return parseCsv(text);
    case 'html': {
      const doc = parseHtml(text);
      if (!doc.ok) return doc;
      const tables = extractTables(doc.value);
      return { ok: true, value: { tables: tables.map((t) => t.rows) } };
    }
    case 'empty':
      return { ok: false, error: 'The response was empty.' };
    case 'binary':
      return { ok: false, error: 'Binary responses cannot be parsed.' };
    default:
      return { ok: false, error: `No structured parser for ${format} responses.` };
  }
}
