/** Types describing captured network requests and grouped API endpoints. */

export type ResponseFormat =
  | 'json'
  | 'json-ld'
  | 'graphql'
  | 'xml'
  | 'html'
  | 'csv'
  | 'text'
  | 'binary'
  | 'empty'
  | 'unknown';

export type RequestType = 'fetch' | 'xhr' | 'graphql' | 'document' | 'other';

export type Confidence = 'high' | 'medium' | 'low';

/** Where a request variable lives. Body paths use dot notation (e.g. `variables.page`). */
export type ParamLocation = 'query' | 'body' | 'path';

export interface ParamRef {
  location: ParamLocation;
  /** Query parameter name, dot path into a JSON body, or path segment index (as a string). */
  name: string;
}

/** What a parameter value looks like. */
export type ValueKind = 'integer' | 'decimal' | 'uuid' | 'hex' | 'date' | 'identifier' | 'slug' | 'boolean' | 'text';

/** Separator of a multi-value parameter; `json` means a JSON array in the request body. */
export type ListDelimiter = ',' | '|' | ';' | 'json';

export interface ListInfo {
  delimiter: ListDelimiter;
  items: string[];
  itemKind: ValueKind;
}

/** A parameter observed across all requests of an endpoint. */
export interface ParamSummary {
  ref: ParamRef;
  /** Readable name: the query/body key, or a name derived for path segments (e.g. `productId`). */
  name: string;
  kind: ValueKind;
  /** Up to 10 distinct observed values. */
  examples: string[];
  distinct: number;
  varies: boolean;
  /** Present when the parameter carries delimited values such as `123,456,789`. */
  list?: { delimiter: ListDelimiter; itemKind: ValueKind; maxItems: number; items: string[] };
}

export interface HeaderPair {
  name: string;
  value: string;
}

export interface CapturedRequest {
  id: string;
  /** Tab the request was observed in. */
  tabId: number;
  /** Redacted absolute URL. */
  url: string;
  method: string;
  status: number;
  statusText: string;
  requestType: RequestType;
  /** Response MIME type as reported by the browser. */
  mimeType: string;
  /** Approved, non-sensitive request headers only. */
  requestHeaders: HeaderPair[];
  /** Redacted request body text (JSON or form encoded). */
  requestBody?: { mimeType: string; text: string };
  responseSize: number;
  /** Response body text, possibly truncated. Never contains request credentials. */
  responseBody?: string;
  responseTruncated: boolean;
  responseFormat: ResponseFormat;
  /** Retry-After / pagination related response headers worth keeping. */
  responseHeaders: HeaderPair[];
  timestamp: string;
  durationMs: number;
  groupKey: string;
  analysis: ResponseAnalysis;
}

export interface RecordCollectionCandidate {
  /** Path to the array, as keys. `[]` means the root value. */
  path: string[];
  length: number;
  /** Average number of fields per record. */
  fieldCount: number;
  score: number;
}

export interface PaginationHint {
  kind: 'next' | 'hasMore' | 'total' | 'count' | 'cursor' | 'page' | 'pageInfo';
  path: string[];
  value: unknown;
}

export interface ResponseAnalysis {
  format: ResponseFormat;
  structure: string;
  confidence: Confidence;
  confidenceReasons: string[];
  dataDetected: boolean;
  collections: RecordCollectionCandidate[];
  paginationHints: PaginationHint[];
  parseError?: string;
  isStaticOrTracking: boolean;
}

/** `values` = request a list of IDs (path parameter or delimited list), one batch per request. */
export type PaginationKind = 'page' | 'offset' | 'cursor' | 'values';

export interface PaginationInference {
  kind: PaginationKind;
  param: ParamRef;
  type: 'numeric' | 'opaque' | 'list';
  /** For `values`: observed values, separator and items per request. */
  values?: string[];
  delimiter?: ListDelimiter;
  batchSize?: number;
  start?: number;
  increment?: number;
  end?: number;
  /** Number of observations backing the inference. */
  observations: number;
  confidence: Confidence;
  /** For cursor pagination: where the next cursor was found in the previous response. */
  cursorResponsePath?: string[];
  /** For offset pagination: the companion page-size parameter, when present. */
  sizeParam?: ParamRef;
  explanation: string;
}

export interface EndpointGroup {
  key: string;
  tabId: number;
  method: string;
  origin: string;
  /** Display template such as `/api/products?page={page}`. */
  template: string;
  requestType: RequestType;
  responseFormat: ResponseFormat;
  requestIds: string[];
  lastStatus: number;
  statuses: number[];
  totalSize: number;
  averageSize: number;
  dataDetected: boolean;
  confidence: Confidence;
  pagination: PaginationInference[];
  /** Parameters that vary between observed requests. */
  variableParams: string[];
  /** Every parameter seen on this endpoint: path segments, query, body. */
  params: ParamSummary[];
  /** Path segments identified only by comparing requests (e.g. slugs); needed to read them back. */
  pathParamIndices: number[];
  isStaticOrTracking: boolean;
  firstSeen: string;
  lastSeen: string;
}
