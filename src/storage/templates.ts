/** Saved scraper templates (reusable extraction configurations) in chrome.storage.local. */

import type { ExtractionConfig } from '../types/scrape-job';
import { createId } from '../shared/paths';
import { extractionConfigSchema } from '../data/validators';

export interface SavedTemplate {
  id: string;
  name: string;
  origin: string;
  config: Omit<ExtractionConfig, 'tabId'>;
  createdAt: string;
}

const KEY = 'templates';

export async function getTemplates(): Promise<SavedTemplate[]> {
  return ((await chrome.storage.local.get(KEY))[KEY] as SavedTemplate[] | undefined) ?? [];
}

export async function saveTemplate(name: string, config: ExtractionConfig): Promise<SavedTemplate> {
  const { tabId: _tabId, ...rest } = config;
  void _tabId;
  const template: SavedTemplate = { id: createId('tpl'), name, origin: config.sourceOrigin, config: rest, createdAt: new Date().toISOString() };
  await chrome.storage.local.set({ [KEY]: [template, ...(await getTemplates())] });
  return template;
}

/** File format for template import/export. */
export interface TemplateFile {
  format: 'website-data-scout-templates';
  version: 1;
  templates: SavedTemplate[];
}

export function exportTemplatesFile(templates: SavedTemplate[]): string {
  const file: TemplateFile = { format: 'website-data-scout-templates', version: 1, templates };
  return JSON.stringify(file, null, 2);
}

/** Validates an imported file; every template's configuration must pass the same checks as a job. */
export function parseTemplatesFile(text: string): SavedTemplate[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('The file is not valid JSON.');
  }
  const file = data as Partial<TemplateFile>;
  if (file?.format !== 'website-data-scout-templates' || !Array.isArray(file.templates)) throw new Error('This is not a Website Data Scout templates file.');
  return file.templates.map((t, i) => {
    const parsed = extractionConfigSchema.safeParse({ ...(t?.config ?? {}), tabId: 0 });
    if (!parsed.success || typeof t.name !== 'string' || typeof t.origin !== 'string') {
      throw new Error(`Template ${i + 1} is invalid: ${parsed.success ? 'missing name' : parsed.error.issues[0]?.message}`);
    }
    const { tabId: _tabId, ...config } = parsed.data as ExtractionConfig;
    void _tabId;
    return { id: createId('tpl'), name: t.name.slice(0, 200), origin: t.origin, config, createdAt: new Date().toISOString() };
  });
}

export async function addTemplates(templates: SavedTemplate[]): Promise<void> {
  await chrome.storage.local.set({ [KEY]: [...templates, ...(await getTemplates())] });
}

export async function deleteTemplate(id: string): Promise<void> {
  await chrome.storage.local.set({ [KEY]: (await getTemplates()).filter((t) => t.id !== id) });
}
