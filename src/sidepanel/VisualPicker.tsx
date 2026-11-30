/**
 * Visual scraping, as two steps that mirror API scraping:
 * step 1 picks the repeating items on the page, step 2 chooses the fields of each item.
 */

import { useEffect, useState } from 'react';
import type { Broadcast, DomExtractResult, PickerResult, TableSummary } from '../types/messages';
import type { DomFieldConfig } from '../types/scrape-job';
import { useScout } from './context';
import { Card, Empty, Field, Icon, PageHeader, StepFooter } from './components/ui';
import { RecordTable } from './components/RecordTable';
import { ensureHostPermission, errorMessage, sendToTab } from './api';
import { normaliseRecords } from '../data/normaliser';
import { domFieldSelections } from './draft';

/** Runs page actions after asking for access to the site (from a click, so the prompt can show). */
function useTabAccess() {
  const { tab } = useScout();
  const [error, setError] = useState<string | null>(null);
  const withAccess = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      if (!(await ensureHostPermission(tab.origin))) {
        setError(`Access to ${new URL(tab.origin).hostname} is needed to read the page. Click again and choose Allow.`);
        return;
      }
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return { error, setError, withAccess };
}

export function VisualSource() {
  const { tab, draft, updateDraft, go } = useScout();
  const { error, setError, withAccess } = useTabAccess();
  const [picking, setPicking] = useState(false);
  const [tables, setTables] = useState<TableSummary[] | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [preview, setPreview] = useState<Record<string, string>[] | null>(null);
  const dom = draft.dom;

  useEffect(() => {
    const listener = (message: Broadcast | { type: 'picker:result'; result: PickerResult }, sender: chrome.runtime.MessageSender) => {
      if (sender.tab?.id !== tab.tabId) return false;
      if (message.type === 'picker:result') {
        const result = message.result;
        setPicking(false);
        if (!result.itemSelector) {
          setError('No repeating items were found around that element. Try clicking a whole card or row, or enter a selector below.');
        } else {
          setError(null);
          setCount(result.itemCount);
          setPreview(result.preview);
        }
        updateDraft((d) => ({
          ...d,
          dom: { ...d.dom, pageUrl: result.pageUrl, itemSelector: result.itemSelector || d.dom.itemSelector, fields: result.fields },
        }));
      } else if (message.type === 'picker:cancelled') {
        setPicking(false);
      }
      return false;
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [tab.tabId, updateDraft, setError]);

  const startPicking = () =>
    withAccess(async () => {
      await sendToTab(tab.tabId, { type: 'picker:start' });
      setPicking(true);
      // Bring the page into focus so the user can click it.
      const t = await chrome.tabs.get(tab.tabId);
      if (t.windowId !== undefined) await chrome.windows.update(t.windowId, { focused: true });
    });

  const stopPicking = () =>
    withAccess(async () => {
      await sendToTab(tab.tabId, { type: 'picker:stop' });
      setPicking(false);
    });

  const findTables = () =>
    withAccess(async () => {
      const res = await sendToTab<{ tables: TableSummary[] }>(tab.tabId, { type: 'dom:tables' });
      setTables(res.tables);
    });

  const highlight = () =>
    withAccess(async () => {
      const res = await sendToTab<{ count: number }>(tab.tabId, { type: 'dom:highlight', selector: dom.itemSelector });
      setCount(res.count);
    });

  const applyTable = (t: TableSummary) => {
    updateDraft((d) => ({ ...d, dom: { ...d.dom, pageUrl: tab.url, itemSelector: t.itemSelector, fields: t.fields } }));
    setCount(t.rowCount);
    setPreview(null);
    setTables(null);
  };

  const normalisedPreview = preview ? normaliseRecords(preview.slice(0, 5), domFieldSelections(draft)).records : null;

  return (
    <>
      <PageHeader
        eyebrow="Step 1 · Visual scraping"
        icon="visual"
        title="Pick the data on the page"
        subtitle="Click one item you want to collect. The extension finds every similar item on the page."
      />

      <Card title="Pick an item" subtitle="A product card, search result, listing or table row.">
        <div className="stack">
          <div className="row">
            {picking ? (
              <button className="btn big" type="button" onClick={() => void stopPicking()}>
                Cancel picking
              </button>
            ) : (
              <button className="btn primary big" type="button" onClick={() => void startPicking()}>
                <Icon name="visual" /> Pick on page
              </button>
            )}
            <button className="btn big" type="button" onClick={() => void findTables()}>
              <Icon name="table" /> Find tables
            </button>
          </div>
          {picking && <div className="notice info">Picker active: hover over the page and click an item. Press Esc to cancel.</div>}
          {error && <div className="notice danger">{error}</div>}
        </div>
      </Card>

      {tables && (
        <Card title="Tables on this page" subtitle="Each row becomes a record and each column a field.">
          <div className="stack">
            {tables.length === 0 && <div className="notice">No data tables found on this page.</div>}
            {tables.map((t) => (
              <div key={t.selector} className="row small">
                <span className="truncate" style={{ flex: 1 }}>
                  <strong>{t.caption}</strong> <span className="faint">· {t.rowCount} rows · {t.headers.length} columns</span>
                </span>
                <button className="btn small" type="button" onClick={() => applyTable(t)}>
                  Use table
                </button>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title="Selected items" subtitle="Each matching element becomes one record.">
        <div className="stack">
          <Field label="Repeating item selector" hint={count !== null ? `${count} item(s) match on the current page.` : 'Filled in when you pick an item. You can also edit it.'}>
            <div className="row">
              <input
                className="input mono"
                style={{ flex: 1 }}
                value={dom.itemSelector}
                onChange={(e) => updateDraft((d) => ({ ...d, dom: { ...d.dom, itemSelector: e.target.value } }))}
                placeholder=".product-card"
              />
              <button className="btn small" type="button" onClick={() => void highlight()} disabled={!dom.itemSelector}>
                Highlight
              </button>
            </div>
          </Field>
          {normalisedPreview && normalisedPreview.length > 0 && (
            <>
              <div className="section-label">First items found</div>
              <RecordTable records={normalisedPreview} />
            </>
          )}
        </div>
      </Card>

      <StepFooter
        back={{ label: 'Home', onClick: () => go('home') }}
        next={{ label: 'Choose fields', onClick: () => go('fields'), disabled: !dom.itemSelector, hint: 'Pick an item first' }}
      />
    </>
  );
}

export function VisualFields() {
  const { tab, draft, updateDraft, go } = useScout();
  const { error, withAccess } = useTabAccess();
  const [preview, setPreview] = useState<Record<string, string>[] | null>(null);
  const dom = draft.dom;

  if (!dom.itemSelector) {
    return (
      <>
        <PageHeader eyebrow="Step 2 · Visual scraping" icon="fields" title="Choose the fields" subtitle="Decide which parts of each item become columns in your data." />
        <Card>
          <Empty title="No items picked yet">
            Pick the repeating items on the page first.
            <div style={{ marginTop: 12 }}>
              <button className="btn primary" type="button" onClick={() => go('source')}>
                Go to step 1
              </button>
            </div>
          </Empty>
        </Card>
      </>
    );
  }

  const runPreview = () =>
    withAccess(async () => {
      const res = await sendToTab<DomExtractResult>(tab.tabId, { type: 'dom:extract', config: { itemSelector: dom.itemSelector, fields: dom.fields } });
      setPreview(res.records.slice(0, 10));
      updateDraft((d) => ({ ...d, dom: { ...d.dom, pageUrl: res.url } }));
    });

  const setFields = (fields: DomFieldConfig[]) => updateDraft((d) => ({ ...d, dom: { ...d.dom, fields } }));
  const normalisedPreview = preview ? normaliseRecords(preview, domFieldSelections(draft)).records : null;

  return (
    <>
      <PageHeader eyebrow="Step 2 · Visual scraping" icon="fields" title="Choose the fields" subtitle="Decide which parts of each item become columns in your data." />

      <Card
        title={`Fields (${dom.fields.length})`}
        subtitle={
          <>
            Selectors are relative to each item. Add <code>@attr</code> to read an attribute, e.g. <code>a@href</code>. Leave empty for the item's own text.
          </>
        }
      >
        <div className="stack">
          <div className="small faint">
            Items: <code>{dom.itemSelector}</code>
          </div>
          {dom.fields.map((f, i) => (
            <div key={i} className="row">
              <input className="input" style={{ width: 120 }} value={f.name} aria-label="Field name" onChange={(e) => setFields(dom.fields.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <input className="input mono" style={{ flex: 1 }} value={f.selector} aria-label="Field selector" onChange={(e) => setFields(dom.fields.map((x, j) => (j === i ? { ...x, selector: e.target.value } : x)))} />
              <button className="btn small ghost" type="button" aria-label={`Remove ${f.name}`} onClick={() => setFields(dom.fields.filter((_, j) => j !== i))}>
                ✕
              </button>
            </div>
          ))}
          <div className="row">
            <button className="btn small" type="button" onClick={() => setFields([...dom.fields, { name: `field${dom.fields.length + 1}`, selector: '' }])}>
              Add field
            </button>
            <span className="spacer" />
            <button className="btn small primary" type="button" onClick={() => void runPreview()} disabled={dom.fields.length === 0}>
              Preview records
            </button>
          </div>
          {error && <div className="notice danger">{error}</div>}
        </div>
      </Card>

      {normalisedPreview && (
        <Card title="Preview" subtitle="How the first records will look in your export.">
          <RecordTable records={normalisedPreview} />
        </Card>
      )}

      <StepFooter
        back={{ label: 'Find data', onClick: () => go('source') }}
        next={{ label: 'Set up & run', onClick: () => go('run'), disabled: dom.fields.length === 0, hint: 'Add at least one field' }}
      />
    </>
  );
}
