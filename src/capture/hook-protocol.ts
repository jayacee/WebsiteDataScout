/**
 * Shared, dependency-free definitions for the in-page network hook. Kept separate so the
 * hook script injected into websites stays small and imports nothing else.
 */

import type { HeaderPair } from '../types/endpoint';

/** Message tag used between the page hook and the isolated-world relay. */
export const HOOK_SOURCE = '__website_data_scout_hook__';
/** Tag of relay → hook messages that switch recording on or off for this tab. */
export const RELAY_SOURCE = '__website_data_scout_relay__';

/** Request headers worth forwarding at all; the redactor narrows them again. Never cookies or auth. */
export const HOOK_REQUEST_HEADERS = ['accept', 'accept-language', 'content-type', 'x-requested-with', 'apollo-require-preflight', 'x-apollo-operation-name'];
export const HOOK_RESPONSE_HEADERS = ['content-type', 'retry-after', 'link', 'x-total-count', 'x-total', 'x-next-page', 'x-page', 'x-per-page'];

/** Largest response body the hook reads (characters). Bodies are truncated beyond this. */
export const HOOK_MAX_BODY = 2 * 1024 * 1024;

export interface HookEntry {
  url: string;
  method: string;
  resourceType: 'fetch' | 'xhr';
  requestHeaders: HeaderPair[];
  requestBody?: { mimeType: string; text: string };
  status: number;
  statusText: string;
  mimeType: string;
  responseHeaders: HeaderPair[];
  /** Response text, or null when it wasn't read (binary, streaming or unreadable). */
  body: string | null;
  truncated: boolean;
  startedDateTime: string;
  durationMs: number;
}
