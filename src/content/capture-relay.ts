/**
 * Isolated-world relay for the in-page network hook. The hook cannot talk to the extension
 * directly, so it posts window messages that this script forwards. Messages can be forged
 * by the page, so only well-formed, size-limited messages are forwarded, at a bounded rate;
 * the service worker validates them again.
 */

import { HOOK_SOURCE, HOOK_MAX_BODY, RELAY_SOURCE } from '../capture/hook-protocol';

declare global {
  interface Window {
    __websiteDataScoutRelay?: boolean;
  }
}

const MAX_PER_SECOND = 30;

export function isHookMessage(data: unknown): data is { source: string; entry: { url: string; body: unknown } } {
  if (!data || typeof data !== 'object') return false;
  const d = data as { source?: unknown; entry?: { url?: unknown; body?: unknown } };
  if (d.source !== HOOK_SOURCE || !d.entry || typeof d.entry !== 'object') return false;
  if (typeof d.entry.url !== 'string' || d.entry.url.length > 8192) return false;
  return d.entry.body === null || (typeof d.entry.body === 'string' && d.entry.body.length <= HOOK_MAX_BODY);
}

/** Simple sliding one-second window limiter. */
export function createRateLimiter(maxPerSecond: number, now: () => number = Date.now) {
  let windowStart = 0;
  let count = 0;
  return () => {
    const t = now();
    if (t - windowStart >= 1000) {
      windowStart = t;
      count = 0;
    }
    count++;
    return count <= maxPerSecond;
  };
}

if (typeof window !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime?.id && !window.__websiteDataScoutRelay) {
  window.__websiteDataScoutRelay = true;
  // Idle until the service worker confirms this tab is recording.
  let enabled = false;
  const allow = createRateLimiter(MAX_PER_SECOND);
  const targetOrigin = location.origin && location.origin !== 'null' ? location.origin : '*';
  const tellHook = () => window.postMessage({ source: RELAY_SOURCE, enabled }, targetOrigin);
  const setEnabled = (value: boolean) => {
    enabled = value;
    tellHook();
  };

  try {
    void chrome.runtime
      .sendMessage({ type: 'capture:status' })
      .then((res: { active?: boolean } | undefined) => setEnabled(res?.active === true))
      .catch(() => undefined);
  } catch {
    // extension context gone
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.data?.source === HOOK_SOURCE && event.data.ready === true) {
      tellHook();
      return;
    }
    if (!enabled || !isHookMessage(event.data) || !allow()) return;
    try {
      void chrome.runtime.sendMessage({ type: 'capture:entry', entry: event.data.entry }).catch(() => undefined);
    } catch {
      // The extension was reloaded or removed; stop relaying.
      enabled = false;
    }
  });

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === 'capture:stop') setEnabled(false);
    if (message?.type === 'capture:resume') setEnabled(true);
    return false;
  });
}
