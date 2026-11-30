/**
 * Optional capture mode: observes the inspected tab's network traffic through the DevTools
 * Network API while the user has DevTools capture switched on. Unlike in-page capture it
 * also sees requests made by web workers and service workers.
 */

import type { HarEntryLike } from '../discovery/endpoint-detector';
import { buildCapturedRequest, shouldCapture } from '../discovery/endpoint-detector';
import { putRequest } from '../storage/database';
import { getCaptureState, getSettings, isCaptureKey, setDevtoolsHeartbeat, type CaptureState, type Settings } from '../storage/settings';

type DevtoolsRequest = chrome.devtools.network.Request & HarEntryLike;

export function startNetworkMonitor(): void {
  const tabId = chrome.devtools.inspectedWindow.tabId;
  let active = false;
  let settings: Settings | null = null;
  let notifyTimer: ReturnType<typeof setTimeout> | null = null;

  const notify = () => {
    if (notifyTimer) return;
    notifyTimer = setTimeout(() => {
      notifyTimer = null;
      chrome.runtime.sendMessage({ type: 'requests:updated', tabId }).catch(() => undefined);
    }, 300);
  };

  const handle = async (entry: DevtoolsRequest) => {
    settings ??= await getSettings();
    if (!shouldCapture(entry, settings.captureDocuments)) return;
    const body = await new Promise<string | null>((resolve) => {
      try {
        entry.getContent((content, encoding) => resolve(encoding === 'base64' ? null : content ?? null));
      } catch {
        resolve(null);
      }
    });
    try {
      await putRequest(buildCapturedRequest(entry, tabId, body, settings.maxBodyKB * 1024));
      notify();
    } catch (err) {
      console.warn('[Website Data Scout] could not store request', err);
    }
  };

  /** Imports requests DevTools already recorded before capture started. */
  const importExisting = () => {
    chrome.devtools.network.getHAR((har) => {
      for (const entry of (har?.entries ?? []) as unknown as DevtoolsRequest[]) {
        if (typeof entry.getContent === 'function') void handle(entry);
      }
    });
  };

  // Only record when DevTools is the chosen capture source; in-page capture handles the rest.
  const isDevtoolsCapture = (state: CaptureState | undefined) => !!state?.active && (state.source ?? 'devtools') === 'devtools';

  void getCaptureState(tabId).then((state) => {
    active = isDevtoolsCapture(state);
    if (active) importExisting();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes.settings) settings = null;
    if (area !== 'session') return;
    for (const [key, change] of Object.entries(changes)) {
      if (!isCaptureKey(key, tabId)) continue;
      const nowActive = isDevtoolsCapture(change.newValue as CaptureState | undefined);
      if (nowActive && !active) importExisting();
      active = nowActive;
    }
  });

  chrome.devtools.network.onRequestFinished.addListener((request) => {
    if (active) void handle(request as DevtoolsRequest);
  });

  // Lets other views know DevTools is open on this tab (and therefore able to capture).
  void setDevtoolsHeartbeat(tabId);
  setInterval(() => void setDevtoolsHeartbeat(tabId), 10_000);
}
