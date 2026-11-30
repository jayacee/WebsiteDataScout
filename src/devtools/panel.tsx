/** DevTools panel: capture controls for the inspected tab, plus the full interface. */

import { createRoot } from 'react-dom/client';
import { App } from '../sidepanel/App';
import { CaptureBar } from './CaptureBar';
import '../sidepanel/styles.css';

const tabId = chrome.devtools.inspectedWindow.tabId;

createRoot(document.getElementById('root')!).render(
  <>
    <CaptureBar tabId={tabId} />
    <App fixedTabId={tabId} inDevtools />
  </>,
);
