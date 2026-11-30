/** Toolbar popup: quick status for the current website and the two ways to start. */

import { useMemo } from 'react';
import type { ScrapeMode } from '../types/scrape-job';
import { useCapture, useJobs, useRequests, useTab } from '../sidepanel/state';
import { loadDraft, saveDraft, defaultDraft } from '../sidepanel/draft';
import { Icon, Stat, StatusBadge } from '../sidepanel/components/ui';
import { groupRequests } from '../discovery/endpoint-grouper';
import { formatWhen, useSchedules } from '../sidepanel/schedule-state';

export function Popup() {
  const tab = useTab();
  const capture = useCapture(tab?.tabId);
  const { requests } = useRequests(tab?.tabId);
  const jobs = useJobs();
  const endpoints = useMemo(() => groupRequests(requests).filter((g) => g.dataDetected && !g.isStaticOrTracking).length, [requests]);
  const latest = jobs.find((j) => j.source === tab?.origin);
  const scoutable = !!tab?.origin && /^https?:/.test(tab.origin);
  const { enabled, run, nextRun, stopAll } = useSchedules();

  /** Opens the side panel in the chosen mode. sidePanel.open must run first, while the click's gesture is valid. */
  const open = async (mode?: ScrapeMode) => {
    if (!tab) return;
    const opening = chrome.sidePanel.open({ tabId: tab.tabId });
    if (mode && tab.origin) {
      const draft = (await loadDraft(tab.origin)) ?? defaultDraft();
      await saveDraft(tab.origin, { ...draft, mode });
    }
    await opening;
    window.close();
  };

  return (
    <div className="popup">
      <div className="topbar">
        <span className="brand">
          <Icon name="scout" /> Data Scout
        </span>
        <span className="site">{scoutable ? new URL(tab!.origin).hostname : ''}</span>
        {capture.active && (
          <span className="chip">
            <span className="dot live" /> Capturing
          </span>
        )}
      </div>
      {(run || enabled.length > 0) && (
        <div className={`schedule-banner ${run ? 'running' : ''}`} role="status">
          <span className="text">
            {run ? (
              <>
                <strong>Scheduled scraping is running</strong> · {run.name}
              </>
            ) : (
              <>
                <strong>Scheduled scraping is on</strong> · {enabled.length} schedule{enabled.length === 1 ? '' : 's'} · next {formatWhen(nextRun)}
              </>
            )}
          </span>
          <button className="btn small" type="button" onClick={() => void stopAll()}>
            Stop all
          </button>
        </div>
      )}
      <div className="popup-body">
        {!scoutable ? (
          <div className="notice">Open a regular website (http or https) to collect its data.</div>
        ) : (
          <>
            <div className="mode-switch" style={{ padding: 0 }}>
              <button type="button" className="mode-api" onClick={() => void open('api')}>
                <Icon name="api" />
                <span className="label">
                  <strong>API scraping</strong>
                  <small>Use the site's data requests</small>
                </span>
              </button>
              <button type="button" className="mode-dom" onClick={() => void open('dom')}>
                <Icon name="visual" />
                <span className="label">
                  <strong>Visual scraping</strong>
                  <small>Click items on the page</small>
                </span>
              </button>
            </div>
            <div className="stats">
              <Stat label="Data requests found" value={endpoints} />
              <Stat label="Records collected" value={latest?.recordsCollected ?? 0} />
            </div>
            {latest && (
              <div className="row small">
                <span className="muted">Latest extraction</span>
                <StatusBadge status={latest.status} />
              </div>
            )}
            <button className="btn primary big" type="button" onClick={() => void open()}>
              Open Website Data Scout
            </button>
          </>
        )}
      </div>
    </div>
  );
}
