/**
 * Starts and stops in-page capture for a website. While capture is on for an origin, the
 * hook and relay scripts are registered to run at document_start on that origin (so a
 * reload captures everything the page loads) and are also injected into the open tab
 * right away. The caller must already hold host permission for the origin.
 */

import { hashString } from '../shared/paths';
import { clearCaptureState, getAllCaptureStates, getCaptureState, setCaptureState } from '../storage/settings';

export const HOOK_SCRIPT = 'content/network-hook.js';
export const RELAY_SCRIPT = 'content/capture-relay.js';

const ids = (origin: string) => {
  const h = hashString(origin);
  return { hook: `wds-hook-${h}`, relay: `wds-relay-${h}` };
};

export async function registerCaptureScripts(origin: string): Promise<void> {
  const { hook, relay } = ids(origin);
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [hook, relay] });
  if (existing.length === 2) return;
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
  const matches = [`${origin}/*`];
  await chrome.scripting.registerContentScripts([
    { id: relay, matches, js: [RELAY_SCRIPT], runAt: 'document_start', world: 'ISOLATED', allFrames: true, persistAcrossSessions: false },
    { id: hook, matches, js: [HOOK_SCRIPT], runAt: 'document_start', world: 'MAIN', allFrames: true, persistAcrossSessions: false },
  ]);
}

export async function unregisterCaptureScripts(origin: string): Promise<void> {
  const { hook, relay } = ids(origin);
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [hook, relay] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
}

/** Injects the relay and hook into the already-open page, so capture starts without a reload. */
async function injectIntoTab(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId }, files: [RELAY_SCRIPT], world: 'ISOLATED', injectImmediately: true });
  await chrome.scripting.executeScript({ target: { tabId }, files: [HOOK_SCRIPT], world: 'MAIN', injectImmediately: true });
  await chrome.tabs.sendMessage(tabId, { type: 'capture:resume' }).catch(() => undefined);
}

export async function startPageCapture(tabId: number, origin: string): Promise<void> {
  await registerCaptureScripts(origin);
  await setCaptureState(tabId, { active: true, startedAt: new Date().toISOString(), source: 'page', origin });
  await injectIntoTab(tabId);
}

/** Stops capture in a tab; the origin's scripts are removed once no other tab captures it. */
export async function stopPageCapture(tabId: number): Promise<void> {
  const state = await getCaptureState(tabId);
  await setCaptureState(tabId, { active: false });
  await chrome.tabs.sendMessage(tabId, { type: 'capture:stop' }).catch(() => undefined);
  if (state.origin) await releaseOrigin(state.origin, tabId);
}

/** Cleans up after a tab closes or leaves the captured website. */
export async function endTabCapture(tabId: number): Promise<void> {
  const state = await getCaptureState(tabId);
  if (!state.active || state.source !== 'page') return;
  await clearCaptureState(tabId);
  if (state.origin) await releaseOrigin(state.origin, tabId);
}

async function releaseOrigin(origin: string, exceptTabId: number): Promise<void> {
  const states = await getAllCaptureStates();
  const stillUsed = Array.from(states.entries()).some(([id, s]) => id !== exceptTabId && s.active && s.source === 'page' && s.origin === origin);
  if (!stillUsed) await unregisterCaptureScripts(origin);
}
