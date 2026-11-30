/** Types for extracted records, detected fields and output schema. */

export type DetectedType =
  | 'string'
  | 'integer'
  | 'decimal'
  | 'currency'
  | 'percentage'
  | 'quantity'
  | 'identifier'
  | 'boolean'
  | 'date'
  | 'url'
  | 'array'
  | 'object'
  | 'null'
  | 'mixed';

export interface NumericAnalysis {
  original: unknown;
  /** Normalised number, or null when the value should not be converted. */
  value: number | null;
  type: DetectedType;
  unit?: string;
  currency?: string;
  confidence: number;
}

export interface FieldInfo {
  /** Dot path inside a record (e.g. `price.amount`). */
  path: string;
  type: DetectedType;
  /** Fraction of sampled records containing the field (0–1). */
  coverage: number;
  examples: unknown[];
  unit?: string;
  currency?: string;
  numeric: boolean;
}

export type OutputType = 'auto' | 'string' | 'number' | 'boolean' | 'raw';

export interface FieldSelection {
  path: string;
  outputName: string;
  type: OutputType;
}

export interface StoredRecord {
  /** Auto-increment key assigned by IndexedDB. */
  id?: number;
  jobId: string;
  seq: number;
  /** Raw record as extracted (JSON value or DOM field map). */
  raw: unknown;
  sourceUrl: string;
  page: number;
  dedupeKey: string;
}

export interface SchemaField {
  name: string;
  sourcePath: string;
  type: string;
  unit?: string;
}

export type NormalisedRecord = Record<string, unknown>;

/** A change applied to one output field after normalisation. */
export interface TransformRule {
  field: string;
  op: 'regex' | 'replace' | 'split' | 'lowercase' | 'uppercase' | 'prefix' | 'suffix' | 'default' | 'round' | 'number';
  /** regex: pattern · replace: find · split: separator · prefix/suffix/default: text · round: decimals */
  arg?: string;
  /** regex: capture group (default 1) · replace: replacement */
  arg2?: string;
}

/** Keeps only records matching every filter. */
export interface FilterRule {
  field: string;
  op: 'equals' | 'notEquals' | 'contains' | 'notContains' | 'gt' | 'lt' | 'empty' | 'notEmpty' | 'regex';
  value?: string;
}
