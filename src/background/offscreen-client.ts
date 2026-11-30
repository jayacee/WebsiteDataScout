/**
 * Service workers have no DOMParser, so XML/HTML parsing during extraction jobs is
 * delegated to an offscreen document.
 */

import type { ParseResult } from '../parsers/json-parser';
import type { ResponseFormat } from '../types/endpoint';
import { parseResponse } from '../parsers/parse-response';
import type { HookEntry } from '../capture/hook-protocol';

const OFFSCREEN_URL = 'offscreen/offscreen.html';
let creating: Promise<void> | null = null;

export async function ensureOffscreen(): Promise<void> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
  });
  if (contexts.length > 0) return;
  if (!creating) {
    creating = chrome.offscreen
      .createDocument({ url: OFFSCREEN_URL, reasons: [chrome.offscreen.Reason.DOM_PARSER], justification: 'Parse XML and HTML API responses during discovery and extraction jobs.' })
      .finally(() => {
        creating = null;
      });
  }
  await creating;
}

export async function parseInWorker(format: ResponseFormat, text: string): Promise<ParseResult> {
  if (format !== 'xml' && format !== 'html') return parseResponse(format, text);
  await ensureOffscreen();
  const result = (await chrome.runtime.sendMessage({ target: 'offscreen', type: 'parse', format, text })) as ParseResult | undefined;
  return result ?? { ok: false, error: 'The parser did not respond.' };
}

/** Analyses and stores a request observed by the in-page hook (XML analysis needs DOMParser). */
export async function captureInOffscreen(tabId: number, entry: HookEntry, maxBodyChars: number): Promise<void> {
  await ensureOffscreen();
  await chrome.runtime.sendMessage({ target: 'offscreen', type: 'capture', tabId, entry, maxBodyChars });
}
