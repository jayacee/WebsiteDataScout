/** Main interface: shared by the side panel and the DevTools panel. */

import { useMemo, useState } from 'react';
import type { ScrapeMode } from '../types/scrape-job';
import { ScoutContext, type ScoutContextValue, type Section } from './context';
import { useCapture, useDraft, useJobs, useRequests, useTab } from './state';
import { Dashboard } from './Dashboard';
import { Endpoints } from './Endpoints';
import { ApiFields } from './DataExplorer';
import { VisualFields, VisualSource } from './VisualPicker';
import { ScraperConfig } from './ScraperConfig';
import { Results } from './Results';
import { Empty, Icon, type IconName } from './components/ui';
import { buildConfig } from './draft';
import { ScheduleBanner } from './components/Schedules';

const STEPS: Array<{ id: Section; label: string; number?: number; icon?: IconName }> = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'source', label: 'Find data', number: 1 },
  { id: 'fields', label: 'Fields', number: 2 },
  { id: 'run', label: 'Set up & run', number: 3 },
  { id: 'results', label: 'Results', number: 4 },
];

const MODES: Array<{ id: ScrapeMode; label: string; hint: string; icon: IconName }> = [
  { id: 'api', label: 'API scraping', hint: "Use the site's data requests", icon: 'api' },
  { id: 'dom', label: 'Visual scraping', hint: 'Click items on the page', icon: 'visual' },
];

export function App({ fixedTabId, inDevtools = false }: { fixedTabId?: number; inDevtools?: boolean }) {
  const tab = useTab(fixedTabId);
  const capture = useCapture(tab?.tabId, { origin: tab?.origin, source: inDevtools ? 'devtools' : 'page' });
  const { requests, groups, byId, clear } = useRequests(tab?.tabId);
  const [draft, updateDraft] = useDraft(tab?.origin || undefined);
  const jobs = useJobs();
  const [section, setSection] = useState<Section>('home');

  const siteJobs = useMemo(() => jobs.filter((j) => j.source === tab?.origin), [jobs, tab?.origin]);
  const visibleGroups = groups.filter((g) => !g.isStaticOrTracking).length;

  if (!tab) return <Empty title="No active tab">Open a website to get started.</Empty>;
  if (!tab.origin || !/^https?:/.test(tab.origin)) {
    return (
      <div className="app">
        <main className="content">
          <Empty title="This page can't be scouted">
            Website Data Scout works on regular http(s) websites. Browser pages such as <code>chrome://</code> and the Web Store are protected.
          </Empty>
        </main>
      </div>
    );
  }
  if (!draft) return null;

  const value: ScoutContextValue = {
    tab,
    inDevtools,
    capture,
    requests,
    groups,
    requestById: byId,
    clearRequests: clear,
    draft,
    updateDraft,
    jobs,
    go: setSection,
  };

  const api = draft.mode === 'api';
  const configReady = !!buildConfig({ ...draft, api: { ...draft.api, paginationConfirmed: true } }, tab.tabId, tab.origin, draft.api.requestId ? byId.get(draft.api.requestId) : undefined).config;
  const done: Partial<Record<Section, boolean>> = {
    source: api ? !!draft.api.requestId && byId.has(draft.api.requestId) : !!draft.dom.itemSelector,
    fields: api ? draft.fields.length > 0 : draft.dom.fields.length > 0,
    run: configReady,
    results: siteJobs.some((j) => j.recordsCollected > 0),
  };
  const counts: Partial<Record<Section, number>> = { source: api ? visibleGroups : undefined, results: siteJobs.length || undefined };

  return (
    <ScoutContext.Provider value={value}>
      <div className="app" data-mode={draft.mode}>
        <header className="app-header">
          <div className="topbar">
            <span className="brand">
              <Icon name="scout" /> Data Scout
            </span>
            <span className="site" title={tab.url}>
              {new URL(tab.origin).hostname}
            </span>
            {capture.active && (
              <span className="chip" title="Recording this site's requests">
                <span className="dot live" /> Capturing
              </span>
            )}
          </div>

          <ScheduleBanner />

          <div className="mode-switch" role="group" aria-label="How to collect data">
            {MODES.map((m) => (
              <button key={m.id} type="button" className={`mode-${m.id}`} aria-pressed={draft.mode === m.id} onClick={() => updateDraft((d) => ({ ...d, mode: m.id }))}>
                <Icon name={m.icon} />
                <span className="label">
                  <strong>{m.label}</strong>
                  <small>{m.hint}</small>
                </span>
              </button>
            ))}
          </div>

          <nav className="stepper" aria-label="Steps">
            {STEPS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={done[s.id] && section !== s.id ? 'done' : ''}
                aria-current={section === s.id ? 'step' : undefined}
                onClick={() => setSection(s.id)}
              >
                <span className="num">{s.icon ? <Icon name={s.icon} /> : done[s.id] && section !== s.id ? <Icon name="check" /> : s.number}</span>
                <span>
                  {s.label}
                  {counts[s.id] ? <span className="count"> {counts[s.id]}</span> : null}
                </span>
              </button>
            ))}
          </nav>
        </header>
        <main className="content">
          {section === 'home' && <Dashboard />}
          {section === 'source' && (api ? <Endpoints /> : <VisualSource />)}
          {section === 'fields' && (api ? <ApiFields /> : <VisualFields />)}
          {section === 'run' && <ScraperConfig />}
          {section === 'results' && <Results />}
        </main>
      </div>
    </ScoutContext.Provider>
  );
}
