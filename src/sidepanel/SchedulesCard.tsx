/** Schedule this extraction to re-run automatically, with change detection. */

import { useState } from 'react';
import type { ExtractionConfig } from '../types/scrape-job';
import { useScout } from './context';
import { Card } from './components/ui';
import { ScheduleRow } from './components/Schedules';
import { createSchedule, describeInterval, INTERVAL_OPTIONS } from '../scheduling/schedules';
import { useSchedules } from './schedule-state';
import { ensureHostPermission } from './api';
import { domFieldSelections } from './draft';

export function SchedulesCard({ config }: { config: ExtractionConfig | null }) {
  const { tab, draft } = useScout();
  const { schedules, nextRuns } = useSchedules();
  const [interval, setIntervalMinutes] = useState(1440);
  const [matchKeys, setMatchKeys] = useState<string[]>([]);
  const [notify, setNotify] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const siteSchedules = schedules.filter((s) => s.origin === tab.origin);
  const fieldNames = draft.mode === 'api' ? draft.fields.map((f) => f.path) : domFieldSelections(draft).map((f) => f.path);

  const create = async () => {
    setMessage(null);
    if (!config) return;
    const apiOrigin = config.api ? new URL(config.api.request.url).origin : tab.origin;
    // Permissions must be requested first, while the click's user gesture is valid.
    const granted = await ensureHostPermission(tab.origin, apiOrigin).catch(() => false);
    if (!granted) {
      setMessage('Scheduled runs need access to this website. Click again and choose Allow.');
      return;
    }
    if (notify) await chrome.permissions.request({ permissions: ['notifications'] }).catch(() => false);
    const name = config.mode === 'api' ? config.api?.endpointTemplate ?? 'API extraction' : `Page: ${config.dom?.itemSelector}`;
    await createSchedule({ name, origin: tab.origin, config, intervalMinutes: interval, enabled: true, matchKeys, notify });
    setMessage(`Scheduled ${describeInterval(interval).toLowerCase()}. The first run is one interval from now — or use “Run now”.`);
  };

  return (
    <Card title="Schedule" subtitle="Re-run this extraction automatically and see what changed since the last run.">
      <div className="stack">
        <div className="notice small">
          Schedules keep running in the background — also after Chrome restarts — until you pause or delete them. While one is on, the toolbar icon shows <strong>ON</strong>,
          and a bar at the top of Data Scout lets you stop it. Page scraping opens the page in a background tab labelled “Data Scout · scheduled run”, closed when the run ends.
          Runs missed while Chrome was closed are skipped.
        </div>
        <div className="grid-2">
          <select className="input" value={interval} onChange={(e) => setIntervalMinutes(Number(e.target.value))} aria-label="Interval">
            {INTERVAL_OPTIONS.map((o) => (
              <option key={o.minutes} value={o.minutes}>
                {o.label}
              </option>
            ))}
          </select>
          <label className="check small">
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Notify me about changes
          </label>
        </div>
        {fieldNames.length > 0 && (
          <div className="stack">
            <div className="small muted">Recognise the same record by (leave empty to compare whole records):</div>
            <div className="row small">
              {fieldNames.map((name) => (
                <label key={name} className="check">
                  <input type="checkbox" checked={matchKeys.includes(name)} onChange={(e) => setMatchKeys(e.target.checked ? [...matchKeys, name] : matchKeys.filter((k) => k !== name))} />
                  <code>{name}</code>
                </label>
              ))}
            </div>
          </div>
        )}
        <div className="row">
          <button className="btn small primary" type="button" disabled={!config} onClick={() => void create()}>
            Create schedule
          </button>
          {!config && <span className="small faint">Finish the setup above first.</span>}
        </div>
        {message && <div className="notice ok small">{message}</div>}
        {siteSchedules.map((s) => (
          <ScheduleRow key={s.id} schedule={s} nextRun={nextRuns[s.id]} />
        ))}
      </div>
    </Card>
  );
}
