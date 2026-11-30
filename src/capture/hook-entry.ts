/**
 * Requests observed by the in-page network hook (no DevTools needed). The hook runs in the
 * website's own JavaScript context, so everything it sends is untrusted: entries are
 * validated and size-limited here before they reach the discovery pipeline.
 */

import { z } from 'zod';
import type { CapturedRequest } from '../types/endpoint';
import { HOOK_MAX_BODY, type HookEntry } from './hook-protocol';
import { buildCapturedRequest, shouldCapture, type HarEntryLike } from '../discovery/endpoint-detector';

export { HOOK_SOURCE, HOOK_MAX_BODY, type HookEntry } from './hook-protocol';

const header = z.object({ name: z.string().max(200), value: z.string().max(4000) });

export const hookEntrySchema = z.object({
  url: z.string().max(8192).regex(/^https?:\/\//i),
  method: z.string().max(16),
  resourceType: z.enum(['fetch', 'xhr']),
  requestHeaders: z.array(header).max(50),
  requestBody: z.object({ mimeType: z.string().max(200), text: z.string().max(1_000_000) }).optional(),
  status: z.number().int().min(0).max(999),
  statusText: z.string().max(200),
  mimeType: z.string().max(200),
  responseHeaders: z.array(header).max(50),
  body: z.string().max(HOOK_MAX_BODY).nullable(),
  truncated: z.boolean(),
  startedDateTime: z.string().max(40),
  durationMs: z.number().min(0).max(3_600_000),
});

export function parseHookEntry(value: unknown): HookEntry | null {
  const result = hookEntrySchema.safeParse(value);
  return result.success ? (result.data as HookEntry) : null;
}

export function toHarEntry(entry: HookEntry): HarEntryLike {
  return {
    startedDateTime: entry.startedDateTime,
    time: entry.durationMs,
    _resourceType: entry.resourceType,
    request: {
      method: entry.method,
      url: entry.url,
      headers: entry.requestHeaders,
      postData: entry.requestBody,
    },
    response: {
      status: entry.status,
      statusText: entry.statusText,
      headers: entry.responseHeaders,
      content: { size: entry.body?.length ?? 0, mimeType: entry.mimeType },
    },
  };
}

/** Turns a validated hook entry into a stored request, or null if it isn't worth keeping. */
export function processHookEntry(entry: HookEntry, tabId: number, maxBodyChars: number): CapturedRequest | null {
  if (entry.status === 0) return null;
  const har = toHarEntry(entry);
  if (!shouldCapture(har, false)) return null;
  const captured = buildCapturedRequest(har, tabId, entry.body, maxBodyChars);
  if (entry.truncated) captured.responseTruncated = true;
  return captured;
}
