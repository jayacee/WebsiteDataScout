/** Typed messages exchanged between extension contexts. Validated at runtime in data/validators.ts. */

import type { ExtractionConfig, DomSourceConfig, DomFieldConfig } from './scrape-job';

export type BackgroundRequest =
  | { type: 'job:start'; config: ExtractionConfig; isTest: boolean }
  | { type: 'job:pause'; jobId: string }
  | { type: 'job:resume'; jobId: string }
  | { type: 'job:stop'; jobId: string }
  | { type: 'job:delete'; jobId: string }
  | { type: 'schedule:run'; scheduleId: string }
  | { type: 'schedule:stop-run' };

export type BackgroundResponse = { ok: true; jobId?: string } | { ok: false; error: string };


/** Broadcasts any extension page may listen for. */
export type Broadcast =
  | { type: 'requests:updated'; tabId: number }
  | { type: 'records:updated'; jobId: string }
  | { type: 'picker:result'; tabId: number; result: PickerResult }
  | { type: 'picker:cancelled'; tabId: number }
  | { type: 'picker:control'; result: ElementPickResult };

export interface PickerResult {
  itemSelector: string;
  itemCount: number;
  fields: DomFieldConfig[];
  preview: Record<string, string>[];
  pageUrl: string;
}

/** A single control picked on the page, such as a "Next" button. */
export interface ElementPickResult {
  selector: string;
  /** Visible text or label of the control, to confirm the right one was picked. */
  text: string;
  /** How many elements the selector matches (the first one is clicked). */
  matches: number;
}

export interface TableSummary {
  selector: string;
  caption: string;
  headers: string[];
  rowCount: number;
  itemSelector: string;
  fields: DomFieldConfig[];
}

export type ContentRequest =
  | { type: 'ping' }
  | { type: 'picker:start'; mode?: 'items' | 'control' }
  | { type: 'picker:stop' }
  | { type: 'dom:extract'; config: Pick<DomSourceConfig, 'itemSelector' | 'fields'> }
  | { type: 'dom:tables' }
  | { type: 'dom:highlight'; selector: string }
  | { type: 'dom:click'; selector: string }
  | { type: 'dom:scroll' };

export interface DomExtractResult {
  records: Record<string, string>[];
  url: string;
}
