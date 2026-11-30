/** Helpers for talking to the content script in a website tab. */

import type { ContentRequest } from '../types/messages';

export const CONTENT_SCRIPT = 'content/content-script.js';

export async function ensureContentScript(tabId: number): Promise<void> {
  try {
    const pong = await chrome.tabs.sendMessage(tabId, { type: 'ping' } satisfies ContentRequest);
    if (pong?.ok) return;
  } catch {
    // not injected yet
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: [CONTENT_SCRIPT] });
}

export async function sendToTab<T>(tabId: number, message: ContentRequest): Promise<T> {
  await ensureContentScript(tabId);
  const response = await chrome.tabs.sendMessage(tabId, message);
  if (response && typeof response === 'object' && 'error' in response) throw new Error(String(response.error));
  return response as T;
}

/** Polls until the tab reports a finished load (used when navigation already started). */
export async function pollTabComplete(tabId: number, timeoutMs = 30_000): Promise<void> {
  await new Promise((r) => setTimeout(r, 500));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('The page took too long to load.');
}

export function waitForTabComplete(tabId: number, timeoutMs = 30_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('The page took too long to load.'));
    }, timeoutMs);
    const listener = (id: number, info: chrome.tabs.TabChangeInfo) => {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}
