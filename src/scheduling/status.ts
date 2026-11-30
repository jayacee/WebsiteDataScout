/** What the toolbar badge says about scheduled scraping, and when to skip a missed run. */

import type { Schedule, ScheduleRun } from './schedules';

export interface BadgeState {
  text: string;
  color: string;
  title: string;
}

const DEFAULT_TITLE = 'Website Data Scout';

export function badgeFor(schedules: Schedule[], run?: ScheduleRun): BadgeState {
  if (run) return { text: 'RUN', color: '#0b7a73', title: `Scheduled scraping is running now: ${run.name}` };
  const enabled = schedules.filter((s) => s.enabled);
  const unseen = schedules.reduce((n, s) => n + (s.unseenChanges ?? 0), 0);
  if (unseen > 0) {
    return { text: String(Math.min(unseen, 999)), color: '#2456c9', title: `Scheduled scraping found ${unseen} change(s). Open Data Scout to see them.` };
  }
  if (enabled.length > 0) {
    return {
      text: 'ON',
      color: '#152036',
      title: `Scheduled scraping is on (${enabled.length} schedule${enabled.length === 1 ? '' : 's'}). Open Data Scout to pause or stop it.`,
    };
  }
  return { text: '', color: '#152036', title: DEFAULT_TITLE };
}

/** A run counts as missed when its alarm fires long after it was due — usually because Chrome was closed. */
export const MISSED_RUN_GRACE_MS = 10 * 60_000;

export function isMissedRun(scheduledTime: number, now = Date.now()): boolean {
  return now - scheduledTime > MISSED_RUN_GRACE_MS;
}
