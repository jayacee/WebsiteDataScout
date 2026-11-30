/** React hooks that connect the UI to tabs, capture state, stored requests, drafts and jobs. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CapturedRequest, EndpointGroup } from '../types/endpoint';
import type { ScrapeJob } from '../types/scrape-job';
import type { Broadcast } from '../types/messages';
import { clearRequests, getRequestsByTab } from '../storage/database';
import { getCaptureState, getSettings, isCaptureKey, isDevtoolsOpen, setCaptureState, type CaptureState } from '../storage/settings';
import { startPageCapture, stopPageCapture } from '../capture/page-capture';
import { ensureHostPermission, errorMessage } from './api';
import { getJobs, onJobsChanged } from '../storage/jobs';
import { groupRequests } from '../discovery/endpoint-grouper';
import { defaultDraft, loadDraft, saveDraft, type Draft } from './draft';

export interface TabInfo {
  tabId: number;
  url: string;
  origin: string;
  title: string;
}

function toTabInfo(tab: chrome.tabs.Tab | undefined): TabInfo | null {
  if (!tab?.id) return null;
  let origin = '';
  try {
    origin = new URL(tab.url ?? '').origin;
  } catch {
    origin = '';
  }
  return { tabId: tab.id, url: tab.url ?? '', origin: origin === 'null' ? '' : origin, title: tab.title ?? '' };
}

/** Follows the active tab (side panel), or a fixed tab (DevTools panel). */
export function useTab(fixedTabId?: number): TabInfo | null {
  const [tab, setTab] = useState<TabInfo | null>(null);
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      let t: chrome.tabs.Tab | undefined;
      if (fixedTabId !== undefined) t = await chrome.tabs.get(fixedTabId).catch(() => undefined);
      else {
        const win = await chrome.windows.getCurrent().catch(() => undefined);
        [t] = await chrome.tabs.query(win?.id !== undefined ? { active: true, windowId: win.id } : { active: true, lastFocusedWindow: true });
      }
      if (!cancelled) setTab(toTabInfo(t));
    };
    void refresh();
    const onActivated = () => void refresh();
    const onUpdated = (id: number, info: chrome.tabs.TabChangeInfo) => {
      if ((info.url || info.title || info.status === 'complete') && (fixedTabId === undefined || id === fixedTabId)) void refresh();
    };
    if (fixedTabId === undefined) chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      cancelled = true;
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [fixedTabId]);
  return tab;
}

export interface CaptureOptions {
  /** Website origin, needed to start in-page capture. */
  origin?: string;
  /** How a new capture records requests: in the page (default, no DevTools) or via DevTools. */
  source?: 'page' | 'devtools';
}

export function useCapture(tabId: number | undefined, options: CaptureOptions = {}) {
  const { origin, source = 'page' } = options;
  const [state, setState] = useState<CaptureState>({ active: false });
  const [devtoolsOpen, setDevtoolsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (tabId === undefined) return;
    void getCaptureState(tabId).then(setState);
    const checkDevtools = () => void isDevtoolsOpen(tabId).then(setDevtoolsOpen);
    checkDevtools();
    const timer = setInterval(checkDevtools, 5000);
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'session') return;
      for (const [key, change] of Object.entries(changes)) {
        if (isCaptureKey(key, tabId)) setState((change.newValue as CaptureState | undefined) ?? { active: false });
        if (key === `devtools:${tabId}`) checkDevtools();
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => {
      clearInterval(timer);
      chrome.storage.onChanged.removeListener(listener);
    };
  }, [tabId]);

  /** Call from a click handler: starting in-page capture asks Chrome for access to the site first. */
  const setCapture = useCallback(
    async (value: boolean) => {
      if (tabId === undefined) return;
      setError(null);
      try {
        if (value && source === 'page') {
          // Requested before any other await so the click's user gesture is still valid.
          const granted = origin ? await ensureHostPermission(origin) : false;
          if (!granted) {
            setError('Website Data Scout needs access to this website to see its requests. Click Start Discovery again and choose Allow.');
            return;
          }
          await startPageCapture(tabId, origin!);
        } else if (value) {
          await setCaptureState(tabId, { active: true, startedAt: new Date().toISOString(), source: 'devtools' });
        } else {
          const current = await getCaptureState(tabId);
          if (current.source === 'page') await stopPageCapture(tabId);
          else await setCaptureState(tabId, { active: false });
        }
        setState(await getCaptureState(tabId));
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [tabId, origin, source],
  );
  return { active: state.active, source: state.source ?? (state.active ? 'devtools' : undefined), devtoolsOpen, error, setCapture };
}

export function useRequests(tabId: number | undefined) {
  const [requests, setRequests] = useState<CapturedRequest[]>([]);
  const reload = useCallback(async () => {
    if (tabId === undefined) return;
    setRequests(await getRequestsByTab(tabId));
  }, [tabId]);

  useEffect(() => {
    void reload();
    const listener = (message: Broadcast) => {
      if (message?.type === 'requests:updated' && message.tabId === tabId) void reload();
      return false;
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [tabId, reload]);

  const groups: EndpointGroup[] = useMemo(() => groupRequests(requests), [requests]);
  const byId = useMemo(() => new Map(requests.map((r) => [r.id, r])), [requests]);
  const clear = useCallback(async () => {
    if (tabId === undefined) return;
    await clearRequests(tabId);
    setRequests([]);
  }, [tabId]);
  return { requests, groups, byId, reload, clear };
}

export function useDraft(origin: string | undefined) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setDraft(null);
    if (!origin) return;
    let cancelled = false;
    void (async () => {
      const settings = await getSettings();
      const loaded = (await loadDraft(origin)) ?? defaultDraft(settings.limits, settings.requestContext);
      if (!cancelled) setDraft(loaded);
    })();
    return () => {
      cancelled = true;
    };
  }, [origin]);

  const update = useCallback(
    (fn: (d: Draft) => Draft) => {
      setDraft((current) => {
        if (!current || !origin) return current;
        const next = fn(current);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void saveDraft(origin, next), 250);
        return next;
      });
    },
    [origin],
  );
  return [draft, update] as const;
}

export function useJobs(): ScrapeJob[] {
  const [jobs, setJobs] = useState<Record<string, ScrapeJob>>({});
  useEffect(() => {
    void getJobs().then(setJobs);
    return onJobsChanged(setJobs);
  }, []);
  return useMemo(() => Object.values(jobs).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [jobs]);
}
