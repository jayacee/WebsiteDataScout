/**
 * The in-progress extraction configuration ("draft") for a website. Both the API and the
 * page-scraping configurations are kept, so switching modes never loses work.
 */

import type { CapturedRequest } from '../types/endpoint';
import type { FieldSelection, FilterRule, TransformRule } from '../types/record';
import type { ApiPaginationConfig, DedupeConfig, DomSourceConfig, ExtractionConfig, Limits, ScrapeMode } from '../types/scrape-job';
import { prepareReplayRequest } from '../scraper/api-client';
import { checkReplaySafety, validateConfig } from '../data/validators';
import { DEFAULT_SETTINGS } from '../storage/settings';
import { displayTemplate } from '../discovery/endpoint-grouper';

export interface ApiDraft {
  groupKey?: string;
  requestId?: string;
  recordPath: string[];
  pagination: ApiPaginationConfig;
  requestContext: 'page' | 'extension';
  /** Pagination settings the user has reviewed (required before multi-request runs). */
  paginationConfirmed: boolean;
}

export interface Draft {
  mode: ScrapeMode;
  api: ApiDraft;
  dom: DomSourceConfig;
  fields: FieldSelection[];
  limits: Limits;
  dedupe: DedupeConfig;
  transforms: TransformRule[];
  filters: FilterRule[];
  activeJobId?: string;
}

export function defaultDraft(limits: Limits = DEFAULT_SETTINGS.limits, requestContext: 'page' | 'extension' = 'page'): Draft {
  return {
    mode: 'api',
    api: {
      recordPath: [],
      pagination: { type: 'none', start: 1, end: null, increment: 1 },
      requestContext,
      paginationConfirmed: false,
    },
    dom: {
      pageUrl: '',
      itemSelector: '',
      fields: [],
      pagination: { type: 'none', start: 1, increment: 1, maxPages: 10, waitMs: 1500 },
    },
    fields: [],
    limits,
    dedupe: { mode: 'record', keys: [] },
    transforms: [],
    filters: [],
  };
}

const draftKey = (origin: string) => `draft:${origin}`;

export async function loadDraft(origin: string): Promise<Draft | null> {
  const stored = (await chrome.storage.local.get(draftKey(origin)))[draftKey(origin)] as Draft | undefined;
  if (!stored) return null;
  const base = defaultDraft();
  return { ...base, ...stored, api: { ...base.api, ...stored.api }, dom: { ...base.dom, ...stored.dom } };
}

export async function saveDraft(origin: string, draft: Draft): Promise<void> {
  await chrome.storage.local.set({ [draftKey(origin)]: draft });
}

export async function clearDrafts(): Promise<void> {
  const all = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('draft:')));
}

export function domFieldSelections(draft: Draft): FieldSelection[] {
  return draft.dom.fields.map((f) => ({ path: f.name, outputName: f.name, type: 'auto' }));
}

export interface BuiltConfig {
  config: ExtractionConfig | null;
  errors: string[];
  warnings: string[];
}

export function buildConfig(draft: Draft, tabId: number, origin: string, captured: CapturedRequest | undefined): BuiltConfig {
  const warnings: string[] = [];
  const errors: string[] = [];
  let config: ExtractionConfig;

  if (draft.mode === 'api') {
    if (!captured) return { config: null, errors: ['Select an endpoint on the Endpoints tab first.'], warnings };
    const safety = checkReplaySafety(captured.method, captured.requestBody?.text, captured.requestType === 'graphql');
    if (!safety.ok) errors.push(safety.reason!);
    const { request, warnings: replayWarnings } = prepareReplayRequest(captured);
    warnings.push(...replayWarnings);
    if (draft.api.pagination.type !== 'none' && !draft.api.paginationConfirmed) {
      errors.push('Review and confirm the pagination settings before running a multi-request extraction.');
    }
    config = {
      mode: 'api',
      tabId,
      sourceOrigin: origin,
      api: {
        endpointKey: captured.groupKey,
        endpointTemplate: displayTemplate(captured.url),
        request,
        responseFormat: captured.responseFormat,
        recordPath: draft.api.recordPath,
        pagination: draft.api.pagination,
        requestContext: draft.api.requestContext,
      },
      fields: draft.fields,
      limits: draft.limits,
      dedupe: draft.dedupe,
      transforms: draft.transforms,
      filters: draft.filters,
    };
  } else {
    config = {
      mode: 'dom',
      tabId,
      sourceOrigin: origin,
      dom: draft.dom,
      fields: domFieldSelections(draft),
      limits: draft.limits,
      dedupe: draft.dedupe,
      transforms: draft.transforms,
      filters: draft.filters,
    };
  }
  errors.push(...validateConfig(config));
  return { config: errors.length ? null : config, errors, warnings };
}
