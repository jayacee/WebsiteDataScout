/** "Next" button selector for page navigation: type it, or click the button on the page. */

import { useEffect, useState } from 'react';
import type { ElementPickResult } from '../types/messages';
import { useScout } from './context';
import { ensureHostPermission, errorMessage, sendToTab } from './api';

type PickerMessage = { type: 'picker:control'; result: ElementPickResult } | { type: 'picker:cancelled' };

export function NextButtonPicker({ value, onChange }: { value: string; onChange: (selector: string) => void }) {
  const { tab } = useScout();
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<ElementPickResult | null>(null);
  const [matches, setMatches] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const listener = (message: PickerMessage, sender: chrome.runtime.MessageSender) => {
      if (sender.tab?.id !== tab.tabId || !picking) return false;
      if (message.type === 'picker:control') {
        setPicking(false);
        setPicked(message.result);
        setMatches(message.result.matches);
        onChange(message.result.selector);
      } else if (message.type === 'picker:cancelled') {
        setPicking(false);
      }
      return false;
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [tab.tabId, picking, onChange]);

  const withAccess = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      // Requested first so the click's user gesture is still valid.
      if (!(await ensureHostPermission(tab.origin))) {
        setError(`Access to ${new URL(tab.origin).hostname} is needed to pick on the page. Click again and choose Allow.`);
        return;
      }
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const pick = () =>
    withAccess(async () => {
      await sendToTab(tab.tabId, { type: 'picker:start', mode: 'control' });
      setPicking(true);
      setPicked(null);
      const t = await chrome.tabs.get(tab.tabId);
      if (t.windowId !== undefined) await chrome.windows.update(t.windowId, { focused: true });
    });

  const cancel = () =>
    withAccess(async () => {
      await sendToTab(tab.tabId, { type: 'picker:stop' });
      setPicking(false);
    });

  const highlight = () =>
    withAccess(async () => {
      const res = await sendToTab<{ count: number }>(tab.tabId, { type: 'dom:highlight', selector: value });
      setMatches(res.count);
    });

  return (
    <div className="field">
      <span>Next button selector</span>
      <div className="row">
        <input
          className="input mono"
          style={{ flex: 1 }}
          value={value}
          onChange={(e) => {
            setPicked(null);
            setMatches(null);
            onChange(e.target.value);
          }}
          placeholder="a[rel=next], .pagination .next"
          aria-label="Next button selector"
        />
        {picking ? (
          <button className="btn small" type="button" onClick={() => void cancel()}>
            Cancel
          </button>
        ) : (
          <button className="btn small primary" type="button" onClick={() => void pick()} title="Click the website's Next button to fill in this selector">
            Pick on page
          </button>
        )}
        <button className="btn small" type="button" onClick={() => void highlight()} disabled={!value || picking}>
          Highlight
        </button>
      </div>
      {picking && <div className="notice info">Click the "Next" button or link on the website. The click won't change the page. Press Esc to cancel.</div>}
      {picked && (
        <div className="notice ok">
          Picked {picked.text ? <strong>“{picked.text}”</strong> : 'the control'}
          {picked.matches > 1 ? ` — the selector matches ${picked.matches} elements; the first one is clicked.` : '.'}
        </div>
      )}
      {!picked && matches !== null && (
        <div className={`notice ${matches === 0 ? 'warn' : ''}`}>{matches === 0 ? 'No element on the current page matches this selector.' : `Matches ${matches} element(s); the first one is clicked.`}</div>
      )}
      {error && <div className="notice danger">{error}</div>}
      <small className="faint">Clicks happen only within the limits you set; extraction stops when the button is missing or disabled.</small>
    </div>
  );
}
