/**
 * Scheduled extractions, stored in chrome.storage.local. The service worker turns enabled
 * schedules into chrome.alarms, which keep firing after Chrome restarts until the schedule
 * is paused or deleted — so the UI always shows when scheduled scraping is on.
 */

import type { ChangeSummary, ExtractionConfig } from '../types/scrape-job';
import { createId } from '../shared/paths';

export interface Schedule {
  id: string;
  name: string;
  origin: string;
  /** Snapshot of the configuration to run. */
  config: ExtractionConfig;
  intervalMinutes: number;
  enabled: boolean;
  /** Fields that identify the same record across runs (empty = compare whole records). */
  matchKeys: string[];
  /** Show a desktop notification when something changed (needs the notifications permission). */
  notify: boolean;
  createdAt: string;
  lastRunAt?: string;
  lastJobId?: string;
  lastStatus?: string;
  lastChange?: ChangeSummary;
  lastError?: string;
  /** Changes found by runs the user hasn't looked at yet (shown on the toolbar badge). */
  unseenChanges?: number;
}

/** The scheduled run in progress, if any (chrome.storage.session, so it's gone after a restart). */
export interface ScheduleRun {
  scheduleId: string;
  name: string;
  startedAt: string;
  jobId?: string;
  /** Background tab opened for page scraping, closed when the run ends. */
  tabId?: number;
}

export const RUN_KEY = 'scheduleRun';
/** Title of the tab group that holds tabs opened by scheduled runs. */
export const SCHEDULED_TAB_GROUP = 'Data Scout · scheduled run';

export const MIN_INTERVAL_MINUTES = 15;
export const INTERVAL_OPTIONS = [
  { minutes: 15, label: 'Every 15 minutes' },
  { minutes: 60, label: 'Every hour' },
  { minutes: 360, label: 'Every 6 hours' },
  { minutes: 720, label: 'Every 12 hours' },
  { minutes: 1440, label: 'Every day' },
  { minutes: 10080, label: 'Every week' },
];

const KEY = 'schedules';

let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

export async function getSchedules(): Promise<Record<string, Schedule>> {
  return ((await chrome.storage.local.get(KEY))[KEY] as Record<string, Schedule> | undefined) ?? {};
}

export async function getSchedule(id: string): Promise<Schedule | undefined> {
  return (await getSchedules())[id];
}

export function createSchedule(input: Omit<Schedule, 'id' | 'createdAt'>): Promise<Schedule> {
  return serial(async () => {
    const schedule: Schedule = { ...input, intervalMinutes: Math.max(MIN_INTERVAL_MINUTES, input.intervalMinutes), id: createId('sch'), createdAt: new Date().toISOString() };
    const all = await getSchedules();
    all[schedule.id] = schedule;
    await chrome.storage.local.set({ [KEY]: all });
    return schedule;
  });
}

export function updateSchedule(id: string, patch: Partial<Schedule>): Promise<Schedule | undefined> {
  return serial(async () => {
    const all = await getSchedules();
    if (!all[id]) return undefined;
    all[id] = { ...all[id], ...patch, id };
    await chrome.storage.local.set({ [KEY]: all });
    return all[id];
  });
}

export function deleteSchedule(id: string): Promise<void> {
  return serial(async () => {
    const all = await getSchedules();
    delete all[id];
    await chrome.storage.local.set({ [KEY]: all });
  });
}

/** Pauses every schedule. Their alarms are removed by the service worker. */
export function pauseAllSchedules(): Promise<void> {
  return serial(async () => {
    const all = await getSchedules();
    for (const s of Object.values(all)) s.enabled = false;
    await chrome.storage.local.set({ [KEY]: all });
  });
}

/** Clears the "new changes" count shown on the toolbar badge. */
export function markChangesSeen(): Promise<void> {
  return serial(async () => {
    const all = await getSchedules();
    if (!Object.values(all).some((s) => s.unseenChanges)) return;
    for (const s of Object.values(all)) s.unseenChanges = 0;
    await chrome.storage.local.set({ [KEY]: all });
  });
}

export async function getScheduleRun(): Promise<ScheduleRun | undefined> {
  return (await chrome.storage.session.get(RUN_KEY))[RUN_KEY] as ScheduleRun | undefined;
}

export function onSchedulesChanged(callback: (all: Record<string, Schedule>) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[KEY]) callback((changes[KEY].newValue as Record<string, Schedule>) ?? {});
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export function describeInterval(minutes: number): string {
  return INTERVAL_OPTIONS.find((o) => o.minutes === minutes)?.label ?? `Every ${minutes} minutes`;
}
