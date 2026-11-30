/**
 * Content script, injected on demand (activeTab/scripting) after a user action.
 * Handles the element picker and DOM extraction requests.
 */

import type { ContentRequest, DomExtractResult } from '../types/messages';
import { extractRecords, summariseTables } from './dom-extractor';
import { clearHighlights, highlightAll, startControlPicker, startPicker, stopPicker } from './element-picker';

declare global {
  interface Window {
    __websiteDataScoutLoaded?: boolean;
  }
}

function isDisabled(el: Element): boolean {
  return (
    el.hasAttribute('disabled') ||
    el.getAttribute('aria-disabled') === 'true' ||
    /(^|\s|-)disabled(\s|$)/i.test(el.getAttribute('class') ?? '')
  );
}

/** Waits until the DOM changes (or the timeout passes). Resolves true if it changed. */
function waitForMutation(timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      clearTimeout(timer);
      // Give the page a moment to finish rendering the batch.
      setTimeout(() => resolve(true), 300);
    });
    const timer = setTimeout(() => {
      observer.disconnect();
      resolve(false);
    }, timeoutMs);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  });
}

async function clickNext(selector: string): Promise<{ ok: boolean; reason?: string }> {
  let el: Element | null;
  try {
    el = document.querySelector(selector);
  } catch {
    return { ok: false, reason: `Invalid next-page selector: ${selector}` };
  }
  if (!el) return { ok: false, reason: 'The next-page control was not found on this page — stopping. If more pages exist, adjust the selector.' };
  if (isDisabled(el)) return { ok: false, reason: 'The next-page control is disabled — reached the last page.' };
  const changed = waitForMutation(10_000);
  (el as HTMLElement).click();
  const result = await changed;
  return result ? { ok: true } : { ok: false, reason: 'Clicking next did not change the page within 10 seconds.' };
}

async function scrollDown(): Promise<{ ok: boolean }> {
  const before = document.documentElement.scrollHeight;
  window.scrollTo({ top: before, behavior: 'auto' });
  const changed = await waitForMutation(4000);
  return { ok: changed || document.documentElement.scrollHeight > before };
}

function handle(message: ContentRequest, sendResponse: (response: unknown) => void): boolean {
  switch (message.type) {
    case 'ping':
      sendResponse({ ok: true });
      return false;
    case 'picker:start': {
      const cancel = () => void chrome.runtime.sendMessage({ type: 'picker:cancelled' });
      if (message.mode === 'control') startControlPicker((result) => void chrome.runtime.sendMessage({ type: 'picker:control', result }), cancel);
      else startPicker((result) => void chrome.runtime.sendMessage({ type: 'picker:result', result }), cancel);
      sendResponse({ ok: true });
      return false;
    }
    case 'picker:stop':
      stopPicker();
      clearHighlights();
      sendResponse({ ok: true });
      return false;
    case 'dom:highlight':
      sendResponse({ ok: true, count: highlightAll(message.selector) });
      return false;
    case 'dom:tables':
      sendResponse({ ok: true, tables: summariseTables(document) });
      return false;
    case 'dom:extract': {
      try {
        const records = extractRecords(document, message.config.itemSelector, message.config.fields);
        sendResponse({ records, url: location.href } satisfies DomExtractResult);
      } catch (err) {
        sendResponse({ error: err instanceof Error ? err.message : String(err) });
      }
      return false;
    }
    case 'dom:click':
      clickNext(message.selector).then(sendResponse);
      return true;
    case 'dom:scroll':
      scrollDown().then(sendResponse);
      return true;
    default:
      return false;
  }
}

if (!window.__websiteDataScoutLoaded) {
  window.__websiteDataScoutLoaded = true;
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Only accept messages from this extension.
    if (sender.id !== chrome.runtime.id || typeof message?.type !== 'string') return false;
    return handle(message as ContentRequest, sendResponse);
  });
}
