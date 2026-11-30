/** Home: choose how to collect data (two equal methods), current progress, history, plan and data. */

import type { ScrapeMode } from '../types/scrape-job';
import { useScout } from './context';
import { Card, Icon, PageHeader, Stat, StatusBadge, timeAgo, type IconName } from './components/ui';
import { clearRequests, deleteRecords } from '../storage/database';
import { clearDrafts } from './draft';
import { SchedulesOverview } from './components/Schedules';

const METHODS: Array<{ mode: ScrapeMode; icon: IconName; title: string; summary: string; bestFor: string; steps: string[]; cta: string }> = [
  {
    mode: 'api',
    icon: 'api',
    title: 'API scraping',
    summary: 'Collect the data the website loads in the background — usually the cleanest and most complete.',
    bestFor: 'Best for: shops, feeds, search results and dashboards.',
    steps: ['Record the requests while you use the site', 'Choose the request with your data', 'Pick fields, set up pages, run'],
    cta: 'Start API scraping',
  },
  {
    mode: 'dom',
    icon: 'visual',
    title: 'Visual scraping',
    summary: 'Point and click on the page to collect what you see — no technical knowledge needed.',
    bestFor: 'Best for: listings, tables, articles and simple sites.',
    steps: ['Click one item on the page', 'Choose the fields of each item', 'Set up next pages, run'],
    cta: 'Start visual scraping',
  },
];

export function Dashboard() {
  const { tab, groups, requests, draft, updateDraft, jobs, go } = useScout();

  const siteJobs = jobs.filter((j) => j.source === tab.origin);
  const latest = siteJobs[0];
  const dataEndpoints = groups.filter((g) => !g.isStaticOrTracking && g.dataDetected);

  const start = (mode: ScrapeMode) => {
    updateDraft((d) => ({ ...d, mode }));
    go('source');
  };

  const deleteEverything = async () => {
    if (!confirm('Delete all captured requests, extracted records, jobs, drafts and templates stored by Website Data Scout?')) return;
    for (const job of jobs) await chrome.runtime.sendMessage({ type: 'job:delete', jobId: job.jobId }).catch(() => undefined);
    await clearRequests();
    await deleteRecords();
    await clearDrafts();
    await chrome.storage.local.remove(['jobs', 'templates', 'schedules']);
    location.reload();
  };

  return (
    <>
      <PageHeader eyebrow={new URL(tab.origin).hostname} title="What would you like to collect?" subtitle="Choose a method. You can switch at any time with the buttons at the top." />

      <div className="method-cards">
        {METHODS.map((m) => (
          <article key={m.mode} className={`method-card mode-${m.mode} ${draft.mode === m.mode ? 'active' : ''}`}>
            <div className="head">
              <span className="badge-icon">
                <Icon name={m.icon} />
              </span>
              <h3>{m.title}</h3>
            </div>
            <p>{m.summary}</p>
            <ol>
              {m.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <p className="small faint">{m.bestFor}</p>
            <button className={`btn big ${draft.mode === m.mode ? 'primary' : ''}`} type="button" onClick={() => start(m.mode)}>
              {m.cta} →
            </button>
          </article>
        ))}
      </div>

      <Card title="This website" subtitle="What has been found and collected so far.">
        <div className="stats">
          <Stat label="Data requests found" value={dataEndpoints.length} />
          <Stat label="Requests recorded" value={requests.length} />
          <Stat label="Items picked" value={draft.dom.itemSelector ? '✓' : '—'} />
          <Stat label="Records collected" value={latest?.recordsCollected ?? 0} />
        </div>
        {latest && (
          <div className="row small" style={{ marginTop: 10 }}>
            <span className="muted">Latest extraction</span>
            <StatusBadge status={latest.status} />
            <span className="spacer" />
            <button className="btn small" type="button" onClick={() => go('results')}>
              View results →
            </button>
          </div>
        )}
      </Card>

      <SchedulesOverview />

      <Card title="Recent extractions" subtitle="Your last runs on any website. Open one from its own website.">
        {jobs.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            No extractions yet.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Website</th>
                  <th>Method</th>
                  <th>Status</th>
                  <th>Records</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {jobs.slice(0, 10).map((job) => {
                  const sameSite = job.source === tab.origin;
                  return (
                    <tr
                      key={job.jobId}
                      className={sameSite ? 'clickable' : ''}
                      title={sameSite ? 'Open in Results' : 'Open this website to view these results'}
                      onClick={() => {
                        if (!sameSite) return;
                        updateDraft((d) => ({ ...d, activeJobId: job.jobId }));
                        go('results');
                      }}
                    >
                      <td className="truncate">{job.source.replace(/^https?:\/\//, '')}</td>
                      <td className="truncate">
                        {job.mode === 'api' ? 'API' : 'Visual'} {job.isTest ? '(test)' : ''}
                      </td>
                      <td>
                        <StatusBadge status={job.status} />
                      </td>
                      <td className="num">{job.recordsCollected}</td>
                      <td className="faint">{timeAgo(job.createdAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Your data" subtitle="Everything stays in this browser. Nothing is sent to any server.">
        <p className="small muted" style={{ marginTop: 0 }}>
          Cookies, tokens and other credentials are removed from recorded requests and never exported. The extension only reads a website after you press a button that
          needs it, and asks Chrome for permission for that site alone.
        </p>
        <button className="btn danger small" type="button" onClick={() => void deleteEverything()}>
          Delete all stored data
        </button>
      </Card>
    </>
  );
}
