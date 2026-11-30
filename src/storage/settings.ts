/** User preferences (chrome.storage.sync) and small shared state helpers. */

import type { Limits } from '../types/scrape-job';

export interface Settings {
  limits: Limits;
  requestContext: 'page' | 'extension';
  /** Maximum response body size kept per captured request, in KB. */
  maxBodyKB: number;
  captureDocuments: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  limits: { maxRequests: 100, maxRecords: 2000, delayMs: 1000, timeoutMs: 30_000, maxRetries: 2 },
  requestContext: 'page',
  maxBodyKB: 2048,
  captureDocuments: false,
};

export async function getSettings(): Promise<Settings> {
  const stored = (await chrome.storage.sync.get('settings')).settings as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...stored, limits: { ...DEFAULT_SETTINGS.limits, ...stored?.limits } };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.sync.set({ settings });
}

// ---- Capture state (per inspected tab, cleared when the browser restarts) ----

export interface CaptureState {
  active: boolean;
  startedAt?: string;
  /**
   * `page`: the in-page hook (no DevTools needed). `devtools`: the DevTools Network API.
   * Only the chosen source records, so the same request is never stored twice.
   */
  source?: 'page' | 'devtools';
  /** Website origin being captured (page source), used to remove its scripts on stop. */
  origin?: string;
}

/** All capture states in this browser session, keyed by tab id. */
export async function getAllCaptureStates(): Promise<Map<number, CaptureState>> {
  const all = await chrome.storage.session.get(null);
  const out = new Map<number, CaptureState>();
  for (const [key, value] of Object.entries(all)) {
    const m = key.match(/^capture:(\d+)$/);
    if (m) out.set(Number(m[1]), value as CaptureState);
  }
  return out;
}

export async function clearCaptureState(tabId: number): Promise<void> {
  await chrome.storage.session.remove(captureKey(tabId));
}

const captureKey = (tabId: number) => `capture:${tabId}`;

export async function getCaptureState(tabId: number): Promise<CaptureState> {
  const key = captureKey(tabId);
  return ((await chrome.storage.session.get(key))[key] as CaptureState | undefined) ?? { active: false };
}

export async function setCaptureState(tabId: number, state: CaptureState): Promise<void> {
  await chrome.storage.session.set({ [captureKey(tabId)]: state });
}

export function isCaptureKey(key: string, tabId: number): boolean {
  return key === captureKey(tabId);
}

// ---- DevTools presence (heartbeat written by the DevTools page) ----

const devtoolsKey = (tabId: number) => `devtools:${tabId}`;
export const DEVTOOLS_HEARTBEAT_MS = 25_000;

export async function setDevtoolsHeartbeat(tabId: number): Promise<void> {
  await chrome.storage.session.set({ [devtoolsKey(tabId)]: Date.now() });
}

export async function isDevtoolsOpen(tabId: number): Promise<boolean> {
  const key = devtoolsKey(tabId);
  const at = (await chrome.storage.session.get(key))[key] as number | undefined;
  return !!at && Date.now() - at < DEVTOOLS_HEARTBEAT_MS;
}
