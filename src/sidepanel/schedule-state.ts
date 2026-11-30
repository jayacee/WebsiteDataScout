/** React hook for scheduled scraping: every schedule, the run in progress, and next run times. */

import { useCallback, useEffect, useState } from 'react';
import { getScheduleRun, getSchedules, onSchedulesChanged, pauseAllSchedules, RUN_KEY, type Schedule, type ScheduleRun } from '../scheduling/schedules';
import { sendBackground } from './api';

const ALARM_PREFIX = 'wds-schedule:';

export function useSchedules() {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [run, setRun] = useState<ScheduleRun | undefined>();
  const [nextRuns, setNextRuns] = useState<Record<string, number>>({});

  const refreshAlarms = useCallback(async () => {
    const alarms = await chrome.alarms.getAll().catch(() => [] as chrome.alarms.Alarm[]);
    setNextRuns(Object.fromEntries(alarms.filter((a) => a.name.startsWith(ALARM_PREFIX)).map((a) => [a.name.slice(ALARM_PREFIX.length), a.scheduledTime])));
  }, []);

  useEffect(() => {
    const apply = (all: Record<string, Schedule>) => {
      setSchedules(Object.values(all).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      // Alarms are re-synced by the service worker right after a change; read them shortly after.
      setTimeout(() => void refreshAlarms(), 300);
    };
    void getSchedules().then(apply);
    void getScheduleRun().then(setRun);
    const unsubscribe = onSchedulesChanged(apply);
    const onSession = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes[RUN_KEY]) setRun(changes[RUN_KEY].newValue as ScheduleRun | undefined);
    };
    chrome.storage.onChanged.addListener(onSession);
    const timer = setInterval(() => void refreshAlarms(), 30_000);
    return () => {
      unsubscribe();
      chrome.storage.onChanged.removeListener(onSession);
      clearInterval(timer);
    };
  }, [refreshAlarms]);

  const enabled = schedules.filter((s) => s.enabled);
  const nextRun = enabled.map((s) => nextRuns[s.id]).filter((t): t is number => !!t).sort((a, b) => a - b)[0];

  /** Pauses every schedule and stops a run in progress. */
  const stopAll = useCallback(async () => {
    await pauseAllSchedules();
    await sendBackground({ type: 'schedule:stop-run' });
  }, []);
  const stopRun = useCallback(() => sendBackground({ type: 'schedule:stop-run' }), []);

  return { schedules, enabled, run, nextRuns, nextRun, stopAll, stopRun };
}

export function formatWhen(time: number | undefined): string {
  if (!time) return '—';
  const d = new Date(time);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}
