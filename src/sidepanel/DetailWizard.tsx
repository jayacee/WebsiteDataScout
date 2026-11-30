/**
 * List → detail wizard: take a field of collected records (IDs or URLs) and set up a
 * follow-up extraction that fetches each one — via an API endpoint with an ID parameter
 * ("list of values"), or by visiting each URL and scraping the same fields (multi-level).
 */

import { useMemo, useState } from 'react';
import type { StoredRecord } from '../types/record';
import type { EndpointGroup, ParamSummary } from '../types/endpoint';
import { useScout } from './context';
import { Card } from './components/ui';
import { flattenRecord } from '../data/field-detector';
import { applyEndpoint, bestRequest, paginationFromInference } from './actions';
import { paramLabel } from '../discovery/request-params';

const ID_KINDS = ['integer', 'uuid', 'hex', 'identifier', 'slug'];

/** Endpoints with a parameter that can take the IDs: an ID path segment or a delimited list. */
function detailTargets(groups: EndpointGroup[]): Array<{ group: EndpointGroup; param: ParamSummary }> {
  const out: Array<{ group: EndpointGroup; param: ParamSummary }> = [];
  for (const group of groups) {
    if (group.isStaticOrTracking) continue;
    for (const param of group.params) {
      if (param.list || (param.ref.location === 'path' && ID_KINDS.includes(param.kind))) out.push({ group, param });
    }
  }
  return out;
}

export function DetailWizard({ stored }: { stored: StoredRecord[] }) {
  const { groups, requestById, updateDraft, go, tab } = useScout();
  const [field, setField] = useState('');
  const [target, setTarget] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const fields = useMemo(() => {
    const keys = new Set<string>();
    for (const r of stored.slice(0, 50)) Object.keys(flattenRecord(r.raw)).forEach((k) => keys.add(k));
    return Array.from(keys);
  }, [stored]);

  const values = useMemo(() => {
    if (!field) return [];
    const seen = new Set<string>();
    for (const r of stored) {
      const v = flattenRecord(r.raw)[field];
      if (v !== null && v !== undefined && v !== '' && typeof v !== 'object') seen.add(String(v).trim());
    }
    return Array.from(seen);
  }, [stored, field]);

  const urls = values.filter((v) => /^https?:\/\//i.test(v) || v.startsWith('/'));
  const absoluteUrls = urls.map((u) => new URL(u, tab.url).href);
  const targets = useMemo(() => detailTargets(groups), [groups]);
  const chosen = targets.find((t) => `${t.group.key}|${t.param.ref.location}:${t.param.ref.name}` === target);

  const setUpApi = () => {
    if (!chosen) return;
    const request = bestRequest(chosen.group, requestById);
    if (!request) return;
    const suggestion = chosen.group.pagination.find((p) => p.kind === 'values' && p.param.name === chosen.param.ref.name && p.param.location === chosen.param.ref.location);
    updateDraft((d) => {
      const next = applyEndpoint(d, chosen.group, request);
      const base = suggestion ? paginationFromInference(suggestion) : paginationFromInference(undefined);
      return {
        ...next,
        api: {
          ...next.api,
          recordPath: request.analysis.collections[0]?.path ?? [],
          pagination: { ...base, type: 'values', param: chosen.param.ref, values, batchSize: chosen.param.list ? Math.max(1, chosen.param.list.maxItems) : 1, delimiter: chosen.param.list?.delimiter ?? ',' },
          paginationConfirmed: false,
        },
      };
    });
    go('run');
  };

  const setUpPages = () => {
    updateDraft((d) => ({ ...d, mode: 'dom', dom: { ...d.dom, pagination: { ...d.dom.pagination, type: 'url-list', urls: absoluteUrls } } }));
    setMessage(`Added ${absoluteUrls.length} URLs. Opening the first one — pick the fields to collect on it, then run it from step 3 (Set up & run).`);
    void chrome.tabs.update(tab.tabId, { url: absoluteUrls[0] }).then(() => go('source'));
  };

  return (
    <Card
      title="Fetch details for each record"
      subtitle="Use the IDs or links in these results to collect more about each one."
    >
      <div className="stack">
          <select className="input" value={field} onChange={(e) => setField(e.target.value)} aria-label="Field with IDs or URLs">
            <option value="">Choose the field holding IDs or links…</option>
            {fields.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          {field && <div className="small faint">{values.length} distinct values{urls.length ? `, ${urls.length} of them links` : ''}.</div>}

          {field && values.length > 0 && (
            <>
              <div className="small muted">Option 1 — an API endpoint that takes the ID:</div>
              {targets.length === 0 ? (
                <div className="notice small">No captured endpoint has an ID parameter yet. Open one detail page on the website while discovery is running, then come back.</div>
              ) : (
                <div className="row">
                  <select className="input" style={{ flex: 1 }} value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Detail endpoint">
                    <option value="">Choose the detail endpoint…</option>
                    {targets.map(({ group, param }) => (
                      <option key={`${group.key}|${param.ref.location}:${param.ref.name}`} value={`${group.key}|${param.ref.location}:${param.ref.name}`}>
                        {group.method} {group.template} — {paramLabel(param.ref, group.origin + group.template.replace(/\{[^}]+\}/g, '0'))}
                      </option>
                    ))}
                  </select>
                  <button className="btn small primary" type="button" disabled={!chosen} onClick={setUpApi}>
                    Set up
                  </button>
                </div>
              )}

              <div className="small muted">Option 2 — visit each link and scrape the same fields on every page:</div>
              <div className="row">
                <button className="btn small" type="button" disabled={absoluteUrls.length === 0} onClick={setUpPages}>
                  Visit {absoluteUrls.length} links
                </button>
              </div>
              {absoluteUrls.length === 0 && <div className="small faint">This field doesn't contain links.</div>}
            </>
          )}
          {message && <div className="notice">{message}</div>}
      </div>
    </Card>
  );
}
