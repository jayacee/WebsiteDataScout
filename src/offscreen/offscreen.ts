/**
 * Offscreen document: provides DOMParser-based parsing to the service worker, and analyses
 * and stores requests seen by the in-page network hook. Only chrome.runtime is available
 * here; IndexedDB is shared with the rest of the extension.
 */

import { parseResponse } from '../parsers/parse-response';
import type { ResponseFormat } from '../types/endpoint';
import { parseHookEntry, processHookEntry } from '../capture/hook-entry';
import { putRequest } from '../storage/database';

const pendingNotify = new Map<number, ReturnType<typeof setTimeout>>();

function notify(tabId: number) {
  if (pendingNotify.has(tabId)) return;
  pendingNotify.set(
    tabId,
    setTimeout(() => {
      pendingNotify.delete(tabId);
      chrome.runtime.sendMessage({ type: 'requests:updated', tabId }).catch(() => undefined);
    }, 300),
  );
}

async function capture(tabId: number, rawEntry: unknown, maxBodyChars: number): Promise<{ ok: boolean }> {
  const entry = parseHookEntry(rawEntry);
  if (!entry) return { ok: false };
  const captured = processHookEntry(entry, tabId, maxBodyChars);
  if (!captured) return { ok: true };
  await putRequest(captured);
  notify(tabId);
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || sender.tab || message?.target !== 'offscreen') return false;
  if (message.type === 'capture') {
    capture(Number(message.tabId), message.entry, Number(message.maxBodyChars) || 2_000_000)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type !== 'parse') return false;
  const format = message.format as ResponseFormat;
  if ((format !== 'xml' && format !== 'html') || typeof message.text !== 'string') {
    sendResponse({ ok: false, error: 'Unsupported parse request' });
    return false;
  }
  sendResponse(parseResponse(format, message.text));
  return false;
});
