/**
 * Runs scheduled extractions from chrome.alarms, compares each run with the previous one,
 * and keeps scheduled scraping visible: the toolbar badge says ON / RUN / number of changes,
 * and tabs opened for scheduled page scraping sit in a labelled tab group.
 *
 * Alarms survive browser restarts, and Chrome fires a periodic alarm it missed as soon as it
 * starts again. Those catch-up runs are skipped, so closing Chrome doesn't cause a burst of
 * activity on the next start.
 */

import type { ExtractionConfig } from '../types/scrape-job';
import { getSchedule, getSchedules, RUN_KEY, SCHEDULED_TAB_GROUP, updateSchedule, getScheduleRun, type Schedule, type ScheduleRun } from '../scheduling/schedules';
import { compareRuns, describeChanges } from '../scheduling/diff';
import { badgeFor, isMissedRun } from '../scheduling/status';
import { getJob, saveJob } from '../storage/jobs';
import { getRecords } from '../storage/database';
import { startJob, stopJob } from './job-manager';
import { pollTabComplete } from './tab-bridge';

const ALARM_PREFIX = 'wds-schedule:';
const running = new Set<string>();

export async function refreshBadge(): Promise<void> {
  const badge = badgeFor(Object.values(await getSchedules()), await getScheduleRun());
  await chrome.action.setBadgeText({ text: badge.text });
  await chrome.action.setBadgeBackgroundColor({ color: badge.color });
  await chrome.action.setBadgeTextColor?.({ color: '#ffffff' });
  await chrome.action.setTitle({ title: badge.title });
}

export async function syncAlarms(): Promise<void> {
  const schedules = await getSchedules();
  const wanted = new Map(
    Object.values(schedules)
      .filter((s) => s.enabled)
      .map((s) => [`${ALARM_PREFIX}${s.id}`, s]),
  );
  for (const alarm of await chrome.alarms.getAll()) {
    if (!alarm.name.startsWith(ALARM_PREFIX)) continue;
    const s = wanted.get(alarm.name);
    if (!s || alarm.periodInMinutes !== s.intervalMinutes) await chrome.alarms.clear(alarm.name);
  }
  const existing = new Set((await chrome.alarms.getAll()).map((a) => a.name));
  for (const [name, s] of wanted) {
    if (!existing.has(name)) await chrome.alarms.create(name, { delayInMinutes: s.intervalMinutes, periodInMinutes: s.intervalMinutes });
  }
  await refreshBadge();
}

async function originAllowed(origin: string): Promise<boolean> {
  return chrome.permissions.contains({ origins: [`${origin}/*`] });
}

async function setRun(run: ScheduleRun | undefined): Promise<void> {
  if (run) await chrome.storage.session.set({ [RUN_KEY]: run });
  else await chrome.storage.session.remove(RUN_KEY);
  await refreshBadge();
}

/** Opens the page for a scheduled page-scraping run in a background tab inside a labelled group. */
async function openScheduledTab(url: string): Promise<number> {
  const tab = await chrome.tabs.create({ url, active: false });
  if (tab.id === undefined) throw new Error('Could not open a tab for the scheduled run.');
  try {
    const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
    await chrome.tabGroups.update(groupId, { title: SCHEDULED_TAB_GROUP, color: 'cyan', collapsed: false });
  } catch {
    // Tab groups are optional; the run works without them.
  }
  await pollTabComplete(tab.id);
  return tab.id;
}

/** Prepares the stored configuration for an unattended run. */
async function prepareConfig(schedule: Schedule): Promise<{ config: ExtractionConfig; openedTab?: number }> {
  const config = structuredClone(schedule.config);
  if (config.mode === 'api' && config.api) {
    config.api.requestContext = 'extension';
    return { config };
  }
  const url = config.dom?.pagination.type === 'url-list' ? config.dom.pagination.urls?.[0] : config.dom?.pageUrl;
  if (!url) throw new Error('The schedule has no page to open.');
  const tabId = await openScheduledTab(url);
  config.tabId = tabId;
  return { config, openedTab: tabId };
}

async function notifyChanges(schedule: Schedule, message: string, changes: number): Promise<void> {
  if (!schedule.notify || changes === 0) return;
  if (!(await chrome.permissions.contains({ permissions: ['notifications'] }))) return;
  chrome.notifications.create(`wds-${schedule.id}-${Date.now()}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: `${schedule.name}: changes found`,
    message,
  });
}

export async function runSchedule(id: string): Promise<void> {
  if (running.has(id)) return;
  running.add(id);
  let openedTab: number | undefined;
  try {
    const schedule = await getSchedule(id);
    if (!schedule) return;
    const apiOrigin = schedule.config.api ? new URL(schedule.config.api.request.url).origin : schedule.origin;
    if (!(await originAllowed(schedule.origin)) || !(await originAllowed(apiOrigin))) {
      await updateSchedule(id, { lastError: `Access to ${new URL(apiOrigin).hostname} was removed. Run the extraction once manually to grant it again.` });
      return;
    }

    const previousJobId = schedule.lastJobId;
    const run: ScheduleRun = { scheduleId: id, name: schedule.name, startedAt: new Date().toISOString() };
    await setRun(run);
    const prepared = await prepareConfig(schedule);
    openedTab = prepared.openedTab;
    const { jobId, done } = await startJob(prepared.config, false, id);
    await setRun({ ...run, jobId, tabId: openedTab });
    await updateSchedule(id, { lastRunAt: new Date().toISOString(), lastStatus: 'running', lastError: undefined });
    const job = await done;

    if (job.status !== 'completed') {
      await updateSchedule(id, { lastJobId: jobId, lastStatus: job.status, lastError: job.stopReason });
      return;
    }
    const current = (await getRecords(jobId)).map((r) => r.raw);
    const previous = previousJobId && (await getJob(previousJobId)) ? (await getRecords(previousJobId)).map((r) => r.raw) : null;
    const comparison = compareRuns(previous ?? [], current, schedule.matchKeys, previous ? previousJobId : undefined);
    const latest = (await getJob(jobId)) ?? job;
    await saveJob({ ...latest, comparison });
    const changes = previous ? comparison.added + comparison.changed + comparison.removed : 0;
    const fresh = await getSchedule(id);
    await updateSchedule(id, { lastJobId: jobId, lastStatus: job.status, lastChange: comparison, unseenChanges: (fresh?.unseenChanges ?? 0) + changes });
    if (changes > 0) await notifyChanges(schedule, describeChanges(comparison), changes);
  } catch (err) {
    await updateSchedule(id, { lastStatus: 'failed', lastError: err instanceof Error ? err.message : String(err) });
  } finally {
    if (openedTab !== undefined) await chrome.tabs.remove(openedTab).catch(() => undefined);
    running.delete(id);
    await setRun(undefined);
  }
}

/** Stops the scheduled run in progress (if any) and closes its tab. */
export async function stopScheduledRun(): Promise<void> {
  const run = await getScheduleRun();
  if (!run) return;
  if (run.jobId) await stopJob(run.jobId);
  if (run.tabId !== undefined) await chrome.tabs.remove(run.tabId).catch(() => undefined);
}

/**
 * Closes tabs left behind by scheduled runs: after the service worker restarted mid-run, or
 * restored by Chrome after a restart (they keep their labelled group).
 */
export async function cleanUpScheduledTabs(): Promise<void> {
  const run = await getScheduleRun();
  if (run && !running.has(run.scheduleId)) {
    if (run.tabId !== undefined) await chrome.tabs.remove(run.tabId).catch(() => undefined);
    await setRun(undefined);
  }
  // Never touch the group while a run in this worker is using it.
  if (running.size > 0) return;
  try {
    for (const group of await chrome.tabGroups.query({ title: SCHEDULED_TAB_GROUP })) {
      const tabs = await chrome.tabs.query({ groupId: group.id });
      const ids = tabs.map((t) => t.id).filter((id): id is number => id !== undefined && id !== run?.tabId);
      if (ids.length) await chrome.tabs.remove(ids);
    }
  } catch {
    // tabGroups unavailable
  }
}

export function registerScheduler(): void {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (!alarm.name.startsWith(ALARM_PREFIX)) return;
    const id = alarm.name.slice(ALARM_PREFIX.length);
    if (isMissedRun(alarm.scheduledTime)) {
      // Fired late because Chrome (or the computer) was off: skip instead of running on startup.
      void updateSchedule(id, { lastError: `Skipped a run that was due at ${new Date(alarm.scheduledTime).toLocaleString()} while Chrome was closed.` });
      return;
    }
    void runSchedule(id);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.schedules) void syncAlarms();
  });
  chrome.runtime.onStartup.addListener(() => void cleanUpScheduledTabs());
  void cleanUpScheduledTabs().then(syncAlarms);
}
