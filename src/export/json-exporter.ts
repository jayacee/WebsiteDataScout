/**
 * Builds exports — JSON (metadata envelope or records-only), plus CSV, NDJSON and Excel for
 * Pro — and triggers a local download.
 */

import type { FieldSelection, StoredRecord } from '../types/record';
import type { ScrapeJob } from '../types/scrape-job';
import { defaultSelections, normaliseRecords } from '../data/normaliser';
import { removeDuplicates } from '../data/deduplicator';
import { redactJsonValue, redactUrl } from '../discovery/redactor';
import { paramLabel } from '../discovery/request-params';
import { FORMAT_LABELS } from '../parsers/format-detector';
import { exportEnvelopeSchema, TOOL_NAME, TOOL_VERSION, type ExportEnvelope } from './export-schema';
import { applyTransformsAndFilters } from '../data/transforms';
import { toCsv, toNdjson, toXlsx } from './tabular';

export type ExportFormat = 'json' | 'csv' | 'ndjson' | 'xlsx';

export const FORMAT_FILE: Record<ExportFormat, { ext: string; mime: string; label: string }> = {
  json: { ext: 'json', mime: 'application/json', label: 'JSON' },
  csv: { ext: 'csv', mime: 'text/csv;charset=utf-8', label: 'CSV' },
  ndjson: { ext: 'ndjson', mime: 'application/x-ndjson', label: 'NDJSON (one record per line)' },
  xlsx: { ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Excel (.xlsx)' },
};

export interface ExportOptions {
  structure: 'standard' | 'records';
  fields: 'selected' | 'all';
  pretty: boolean;
  preserveRaw: boolean;
  includeSource: boolean;
  removeDuplicates: boolean;
  format: ExportFormat;
  /** Apply the configuration's transformations and filters. */
  applyRules: boolean;
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  format: 'json',
  applyRules: true,
  structure: 'standard',
  fields: 'selected',
  pretty: true,
  preserveRaw: false,
  includeSource: false,
  removeDuplicates: true,
};

export interface ExportResult {
  /** JSON text (also used as the preview for every format). */
  json: string;
  filename: string;
  recordCount: number;
  warnings: string[];
  /** The file to download in the chosen format. */
  file: { data: string | Uint8Array; mime: string; filename: string };
}

export function buildFilename(source: string, date = new Date(), ext = 'json'): string {
  let host = 'export';
  try {
    host = new URL(source).hostname.replace(/^www\./, '');
  } catch {
    // keep default
  }
  const slug = host.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'export';
  return `website-data-scout-${slug}-${date.toISOString().slice(0, 10)}.${ext}`;
}

function describeConfiguration(job: ScrapeJob): Record<string, unknown> {
  const { config } = job;
  if (config.mode === 'api' && config.api) {
    const { request, pagination, endpointTemplate } = config.api;
    const out: Record<string, unknown> = {
      endpoint: endpointTemplate,
      url: redactUrl(request.url),
      method: request.method,
      paginationType: pagination.type,
    };
    if (pagination.param) out.parameter = paramLabel(pagination.param, request.url);
    if (pagination.type === 'page' || pagination.type === 'offset') {
      out.start = pagination.start;
      out.increment = pagination.increment;
      if (pagination.end !== null) out.end = pagination.end;
    }
    if (pagination.type === 'cursor' && pagination.cursorResponsePath) out.cursorField = pagination.cursorResponsePath.join('.');
    if (pagination.type === 'values') {
      out.valueCount = pagination.values?.length ?? 0;
      out.valuesPerRequest = pagination.batchSize ?? 1;
      if ((pagination.batchSize ?? 1) > 1) out.delimiter = pagination.delimiter === 'json' ? 'JSON array' : pagination.delimiter ?? ',';
    }
    out.recordPath = config.api.recordPath.join('.') || '(root)';
    out.pagesFetched = job.pagesFetched;
    out.requestsCompleted = job.requestsCompleted;
    out.requestsFailed = job.requestsFailed;
    out.stopReason = job.stopReason ?? null;
    return redactJsonValue(out) as Record<string, unknown>;
  }
  const dom = config.dom;
  return {
    pageUrl: dom ? redactUrl(dom.pageUrl) : '',
    itemSelector: dom?.itemSelector,
    fields: dom ? Object.fromEntries(dom.fields.map((f) => [f.name, f.selector])) : {},
    paginationType: dom?.pagination.type ?? 'none',
    pagesFetched: job.pagesFetched,
    stopReason: job.stopReason ?? null,
  };
}

export function buildExport(job: ScrapeJob, stored: StoredRecord[], options: ExportOptions, extraSelections?: FieldSelection[]): ExportResult {
  const raw = stored.map((r) => r.raw);
  const warnings: string[] = [...job.warnings];
  let selections = options.fields === 'all' || !(extraSelections ?? job.config.fields).length ? defaultSelections(raw) : extraSelections ?? job.config.fields;
  if (options.fields === 'selected' && !(extraSelections ?? job.config.fields).length) warnings.push('No fields were selected, so all detected fields were exported.');
  selections = selections.filter((s) => s.outputName.trim());

  const normalised = normaliseRecords(raw, selections, {
    preserveRaw: options.preserveRaw,
    includeSource: options.includeSource,
    sources: stored.map((r) => ({ url: redactUrl(r.sourceUrl), page: r.page })),
  });
  let records = normalised.records;
  warnings.push(...normalised.warnings);
  const { transforms = [], filters = [] } = job.config;
  if (transforms.length || filters.length) {
    if (options.applyRules) {
      const ruled = applyTransformsAndFilters(records, transforms, filters);
      records = ruled.records;
      warnings.push(...ruled.warnings);
    }
  }
  if (options.removeDuplicates) {
    const { records: unique, duplicates } = removeDuplicates(records, { mode: 'record', keys: [] });
    records = unique;
    if (duplicates > 0) warnings.push(`${duplicates} duplicate record(s) were removed from the export.`);
  }
  if (records.length === 0) warnings.push('No records were collected.');

  const indent = options.pretty ? 2 : undefined;
  const filename = buildFilename(job.source);
  const fileFor = (json: string): ExportResult['file'] => {
    const meta = FORMAT_FILE[options.format];
    const name = buildFilename(job.source, new Date(), meta.ext);
    if (options.format === 'csv') return { data: toCsv(records), mime: meta.mime, filename: name };
    if (options.format === 'ndjson') return { data: toNdjson(records), mime: meta.mime, filename: name };
    if (options.format === 'xlsx') return { data: toXlsx(records), mime: meta.mime, filename: name };
    return { data: json, mime: meta.mime, filename: name };
  };
  if (options.structure === 'records' || options.format !== 'json') {
    const json = JSON.stringify(records, null, indent);
    return { json, filename, recordCount: records.length, warnings, file: fileFor(json) };
  }

  const format = job.config.mode === 'api' ? FORMAT_LABELS[job.config.api?.responseFormat ?? 'json'] : 'HTML';
  const envelope: ExportEnvelope = {
    metadata: {
      tool: TOOL_NAME,
      version: TOOL_VERSION,
      sourceWebsite: job.source,
      extractionDate: new Date().toISOString(),
      recordCount: records.length,
      sourceType: job.config.mode === 'api' ? 'API' : 'DOM',
      responseFormat: format,
    },
    configuration: describeConfiguration(job),
    schema: { fields: normalised.schema },
    records,
    warnings,
  };
  const checked = exportEnvelopeSchema.safeParse(envelope);
  if (!checked.success) throw new Error(`Export failed validation: ${checked.error.issues[0]?.message}`);
  const json = JSON.stringify(envelope, null, indent);
  return { json, filename, recordCount: records.length, warnings, file: fileFor(json) };
}

/** Downloads text as a file using a Blob URL (no downloads permission needed). */
export function downloadJson(json: string, filename: string): void {
  downloadFile(json, filename, 'application/json');
}

export function downloadFile(data: string | Uint8Array, filename: string, mime: string): void {
  const blob = new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
