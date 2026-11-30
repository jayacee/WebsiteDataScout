/** Validates and dispatches messages sent to the service worker by extension pages. */

import type { BackgroundRequest, BackgroundResponse } from '../types/messages';
import { parseBackgroundRequest } from '../data/validators';
import { deleteJob, pauseJob, resumeJob, startJob, stopJob } from './job-manager';
import { runSchedule, stopScheduledRun } from './scheduler';

function isExtensionPage(sender: chrome.runtime.MessageSender): boolean {
  return sender.id === chrome.runtime.id && !sender.tab && (sender.url ?? '').startsWith(`chrome-extension://${chrome.runtime.id}/`);
}

async function handle(request: BackgroundRequest): Promise<BackgroundResponse> {
  switch (request.type) {
    case 'job:start':
      return { ok: true, jobId: (await startJob(request.config, request.isTest)).jobId };
    case 'job:pause':
      await pauseJob(request.jobId);
      return { ok: true };
    case 'job:resume':
      await resumeJob(request.jobId);
      return { ok: true };
    case 'job:stop':
      await stopJob(request.jobId);
      return { ok: true };
    case 'job:delete':
      await deleteJob(request.jobId);
      return { ok: true };
    case 'schedule:run':
      void runSchedule(request.scheduleId);
      return { ok: true };
    case 'schedule:stop-run':
      await stopScheduledRun();
      return { ok: true };
  }
}

export function registerMessageRouter(): void {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (typeof message?.type !== 'string' || !/^(job|schedule):/.test(message.type)) return false;
    if (!isExtensionPage(sender)) {
      sendResponse({ ok: false, error: 'Rejected: job commands are only accepted from extension pages.' });
      return false;
    }
    const request = parseBackgroundRequest(message);
    if (!request) {
      sendResponse({ ok: false, error: 'Invalid message.' } satisfies BackgroundResponse);
      return false;
    }
    handle(request)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies BackgroundResponse));
    return true;
  });
}
