/**
 * Receives requests seen by the in-page network hook. Entries come from website tabs and
 * are untrusted: they are accepted only from tabs where the user switched on in-page
 * capture, validated, and then stored through the offscreen document.
 */

import { parseHookEntry } from '../capture/hook-entry';
import { endTabCapture } from '../capture/page-capture';
import { getCaptureState, getSettings } from '../storage/settings';
import { captureInOffscreen } from './offscreen-client';

async function handleEntry(tabId: number, frameUrl: string | undefined, raw: unknown): Promise<void> {
  const state = await getCaptureState(tabId);
  if (!state.active || state.source !== 'page') return;
  // Frames from other websites can't send data into this site's capture.
  if (state.origin && frameUrl && !frameUrl.startsWith(state.origin)) return;
  const entry = parseHookEntry(raw);
  if (!entry) return;
  const settings = await getSettings();
  await captureInOffscreen(tabId, entry, settings.maxBodyKB * 1024);
}

export function registerCaptureRouter(): void {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || sender.tab?.id === undefined) return false;
    if (message?.type === 'capture:status') {
      // The page hook stays idle unless this tab is recording.
      void getCaptureState(sender.tab.id).then((s) => sendResponse({ active: s.active && s.source === 'page' }));
      return true;
    }
    if (message?.type !== 'capture:entry') return false;
    void handleEntry(sender.tab.id, sender.url, message.entry).catch((err) => console.warn('[Website Data Scout] capture failed', err));
    return false;
  });

  // Stop capturing when the tab closes or leaves the captured website.
  chrome.tabs.onRemoved.addListener((tabId) => void endTabCapture(tabId));
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (!info.url) return;
    void getCaptureState(tabId).then((state) => {
      if (state.active && state.source === 'page' && state.origin && !info.url!.startsWith(`${state.origin}/`)) void endTabCapture(tabId);
    });
  });
}
