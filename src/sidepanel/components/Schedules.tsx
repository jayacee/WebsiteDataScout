/** Scheduled scraping UI: the always-visible banner, one row per schedule, and the Home overview. */

import { useEffect } from 'react';
import { useScout } from '../context';
import { Card, Icon, timeAgo } from './ui';
import { deleteSchedule, describeInterval, markChangesSeen, updateSchedule, type Schedule } from '../../scheduling/schedules';
import { describeChanges } from '../../scheduling/diff';
import { formatWhen, useSchedules } from '../schedule-state';
import { errorMessage, sendBackground } from '../api';

/** Shown under the top bar whenever a schedule is on or running, with a one-click stop. */
export function ScheduleBanner() {
  const { go } = useScout();
  const { enabled, run, nextRun, stopAll, stopRun } = useSchedules();
  if (!run && enabled.length === 0) return null;
  if (run) {
    return (
      <div className="schedule-banner running" role="status">
        <span className="dot live" />
        <span className="text">
          <strong>Scheduled scraping is running</strong> · {run.name}
        </span>
        <button className="btn small" type="button" onClick={() => void stopRun()}>
          Stop this run
        </button>
      </div>
    );
  }
  return (
    <div className="schedule-banner" role="status">
      <Icon name="clock" />
      <span className="text">
        <strong>Scheduled scraping is on</strong> · {enabled.length} schedule{enabled.length === 1 ? '' : 's'} · next {formatWhen(nextRun)}
      </span>
      <button className="btn small ghost" type="button" onClick={() => go('home')}>
        Manage
      </button>
      <button className="btn small" type="button" onClick={() => confirm('Pause all scheduled scraping? You can resume each schedule later.') && void stopAll()}>
        Stop all
      </button>
    </div>
  );
}

export function ScheduleRow({ schedule, nextRun, showSite = false }: { schedule: Schedule; nextRun?: number; showSite?: boolean }) {
  const { tab, updateDraft, go } = useScout();
  const sameSite = schedule.origin === tab.origin;
  const s = schedule;

  const runNow = async () => {
    const res = await sendBackground({ type: 'schedule:run', scheduleId: s.id });
    if (!res.ok) alert(errorMessage(res.error));
  };

  return (
    <div className={`schedule-row ${s.enabled ? 'on' : ''}`}>
      <div className="row small">
        <strong className="truncate" style={{ flex: 1 }} title={s.name}>
          {s.name}
        </strong>
        <span className={`badge ${s.enabled ? 'ok' : ''}`}>{s.enabled ? 'On' : 'Paused'}</span>
      </div>
      <div className="small muted">
        {showSite && <>{s.origin.replace(/^https?:\/\//, '')} · </>}
        {describeInterval(s.intervalMinutes)}
        {s.enabled && nextRun ? ` · next ${formatWhen(nextRun)}` : ''}
        {s.lastRunAt ? ` · last run ${timeAgo(s.lastRunAt)} (${s.lastStatus})` : ' · not run yet'}
      </div>
      {s.lastChange && <div className="small">{describeChanges(s.lastChange)}</div>}
      {s.lastError && <div className="notice warn small">{s.lastError}</div>}
      <div className="row" style={{ marginTop: 4 }}>
        <button className="btn small" type="button" onClick={() => void updateSchedule(s.id, { enabled: !s.enabled, lastError: undefined })}>
          {s.enabled ? 'Pause' : 'Resume'}
        </button>
        <button className="btn small" type="button" onClick={() => void runNow()}>
          Run now
        </button>
        {s.lastJobId && sameSite && (
          <button
            className="btn small ghost"
            type="button"
            onClick={() => {
              updateDraft((d) => ({ ...d, activeJobId: s.lastJobId }));
              go('results');
            }}
          >
            View results
          </button>
        )}
        <span className="spacer" />
        <button className="btn small ghost danger" type="button" onClick={() => confirm(`Delete the schedule "${s.name}"?`) && void deleteSchedule(s.id)}>
          Delete
        </button>
      </div>
    </div>
  );
}

/** Every schedule on every website, on Home. Opening it clears the "changes" count on the badge. */
export function SchedulesOverview() {
  const { schedules, enabled, nextRuns, stopAll } = useSchedules();
  useEffect(() => {
    void markChangesSeen();
  }, []);
  if (schedules.length === 0) return null;
  return (
    <Card
      title="Scheduled scraping"
      subtitle="Schedules keep running in the background, also after Chrome restarts, until you pause or delete them."
      actions={
        enabled.length > 0 ? (
          <button className="btn small danger" type="button" onClick={() => void stopAll()}>
            Stop all
          </button>
        ) : undefined
      }
    >
      <div className="stack">
        {schedules.map((s) => (
          <ScheduleRow key={s.id} schedule={s} nextRun={nextRuns[s.id]} showSite />
        ))}
      </div>
    </Card>
  );
}
