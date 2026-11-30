/**
 * Capture controls at the top of the DevTools panel. Capture started here uses the DevTools
 * Network API, which also sees requests from web workers and service workers.
 */

import { useCapture, useRequests } from '../sidepanel/state';

export function CaptureBar({ tabId }: { tabId: number }) {
  const { active, source, error, setCapture } = useCapture(tabId, { source: 'devtools' });
  const { requests, clear } = useRequests(tabId);

  return (
    <div className="capture-bar" role="region" aria-label="Capture controls">
      <span className={`dot ${active ? 'live' : ''}`} />
      <strong>{active ? (source === 'page' ? 'Recording in the page' : 'Recording via DevTools') : 'Recording is off'}</strong>
      {error && <span className="small" style={{ color: 'var(--danger)' }}>{error}</span>}
      <span className="muted small">{requests.length} requests stored</span>
      <span className="spacer" />
      {active ? (
        <button className="btn small" type="button" onClick={() => void setCapture(false)}>
          Stop recording
        </button>
      ) : (
        <button className="btn small primary" type="button" onClick={() => void setCapture(true)}>
          Start recording
        </button>
      )}
      <button className="btn small" type="button" onClick={() => chrome.devtools.inspectedWindow.reload({})} title="Reload the page to capture requests made while it loads">
        Reload website
      </button>
      <button className="btn small ghost" type="button" onClick={() => void clear()} disabled={requests.length === 0}>
        Clear
      </button>
    </div>
  );
}
