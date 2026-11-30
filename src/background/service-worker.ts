/** Background service worker: session coordination and job management. */

import { registerMessageRouter } from './message-router';
import { registerCaptureRouter } from './capture-router';
import { registerScheduler } from './scheduler';
import { recoverJobs } from './job-manager';

// Listeners must be registered synchronously at the top level so events wake the worker.
registerMessageRouter();
registerCaptureRouter();
registerScheduler();

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
});

chrome.runtime.onStartup.addListener(() => {
  void recoverJobs();
});

// Also recover when the worker restarts mid-session (not only on browser start).
void recoverJobs();
