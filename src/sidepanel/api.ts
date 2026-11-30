/** UI-side helpers for talking to the service worker, the website tab and permissions. */

import type { BackgroundRequest, BackgroundResponse, ContentRequest } from '../types/messages';

export async function sendBackground(request: BackgroundRequest): Promise<BackgroundResponse> {
  try {
    return ((await chrome.runtime.sendMessage(request)) as BackgroundResponse) ?? { ok: false, error: 'No response from the background worker.' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function originPattern(origin: string): string {
  return `${origin}/*`;
}

export async function hasHostPermission(origin: string): Promise<boolean> {
  if (!/^https?:/.test(origin)) return false;
  return chrome.permissions.contains({ origins: [originPattern(origin)] });
}

/**
 * Requests access to one website only, when a feature needs it. Must be called from a
 * user gesture (button click).
 */
export async function ensureHostPermission(...origins: string[]): Promise<boolean> {
  const valid = Array.from(new Set(origins.filter((o) => /^https?:/.test(o))));
  if (valid.length === 0) return false;
  // Called first (no earlier await) so the click's user gesture is still valid.
  // Resolves immediately without a prompt when access was already granted.
  return chrome.permissions.request({ origins: valid.map(originPattern) });
}

export async function sendToTab<T>(tabId: number, message: ContentRequest): Promise<T> {
  let alive = false;
  try {
    alive = !!(await chrome.tabs.sendMessage(tabId, { type: 'ping' } satisfies ContentRequest))?.ok;
  } catch {
    alive = false;
  }
  if (!alive) await chrome.scripting.executeScript({ target: { tabId }, files: ['content/content-script.js'] });
  const response = await chrome.tabs.sendMessage(tabId, message);
  if (response && typeof response === 'object' && 'error' in response) throw new Error(String(response.error));
  return response as T;
}

export function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (/Cannot access|cannot be scripted|chrome:\/\/|extensions gallery/i.test(message)) {
    return 'This page cannot be accessed by extensions (browser pages and the Chrome Web Store are protected).';
  }
  if (/Missing host permission|permission/i.test(message)) return 'Permission to access this website is required. Click the button again and allow access.';
  return message;
}
