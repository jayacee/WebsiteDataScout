/** Analyses a response body: format, structure, record collections, pagination hints and confidence. */

import type { Confidence, ResponseAnalysis } from '../types/endpoint';
import { detectFormat, FORMAT_LABELS } from '../parsers/format-detector';
import { describeJson, findPaginationHints, findRecordCollections } from '../parsers/json-parser';
import { parseResponse } from '../parsers/parse-response';
import { isPlainObject } from '../shared/paths';

export interface AnalyseInput {
  mimeType?: string;
  body: string;
  graphqlRequest?: boolean;
  tracking?: boolean;
}

export function analyseResponse({ mimeType, body, graphqlRequest, tracking = false }: AnalyseInput): ResponseAnalysis {
  const format = detectFormat({ mimeType, body, graphqlRequest });
  const reasons: string[] = [];
  const base: ResponseAnalysis = {
    format,
    structure: FORMAT_LABELS[format],
    confidence: 'low',
    confidenceReasons: reasons,
    dataDetected: false,
    collections: [],
    paginationHints: [],
    isStaticOrTracking: tracking,
  };
  if (tracking) reasons.push('Looks like an analytics or tracking request');

  if (format === 'empty' || format === 'binary' || format === 'unknown' || format === 'text') {
    if (format === 'empty') reasons.push('Empty response');
    return base;
  }

  const parsed = parseResponse(format, body);
  if (!parsed.ok) {
    reasons.push(`Could not parse ${FORMAT_LABELS[format]}: ${parsed.error}`);
    return { ...base, parseError: parsed.error };
  }

  const value = parsed.value;
  const collections = findRecordCollections(value);
  const hints = findPaginationHints(value);
  let confidence: Confidence = 'low';

  if (format === 'html') {
    const tables = (isPlainObject(value) && Array.isArray(value.tables) ? value.tables : []) as unknown[][];
    const rows = tables.reduce((n, t) => n + t.length, 0);
    base.structure = `HTML with ${tables.length} data tables (${rows} rows)`;
    if (rows > 0) {
      confidence = 'medium';
      reasons.push('HTML contains structured tables');
    }
  } else if (format === 'csv') {
    base.structure = `CSV with ${(value as unknown[]).length} rows`;
    confidence = (value as unknown[]).length > 0 ? 'high' : 'low';
    reasons.push('CSV rows are records');
  } else {
    base.structure = format === 'xml' ? `XML document` : describeJson(value);
    const best = collections[0];
    if (best && best.length >= 2) {
      confidence = 'high';
      reasons.push(`${format === 'xml' ? 'Repeating XML elements' : 'Array of records'} (${best.length} items)`);
    } else if (best) {
      confidence = 'medium';
      reasons.push('Contains a small record collection');
    } else if (isPlainObject(value) && Object.keys(value).length >= 3) {
      confidence = 'medium';
      reasons.push('Structured object');
    }
  }
  if (hints.some((h) => h.kind !== 'count')) reasons.push('Response contains pagination metadata');

  if (tracking) confidence = 'low';
  return {
    ...base,
    confidence,
    dataDetected: confidence !== 'low',
    collections: collections.slice(0, 10),
    paginationHints: hints.slice(0, 20),
  };
}
