/** Step 3, set up & run: pages, limits, then test or run — with optional extras below. */

import { useEffect, useMemo, useState } from 'react';
import type { ApiPaginationConfig, DomPaginationConfig } from '../types/scrape-job';
import type { ParamRef } from '../types/endpoint';
import { useScout, useSelectedRequest } from './context';
import { Card, Field, Icon, NumberInput, PageHeader, StepFooter } from './components/ui';
import { buildConfig, domFieldSelections } from './draft';
import { ensureHostPermission, errorMessage, sendBackground } from './api';
import { extractParams, sameParam, type ParamValue } from '../discovery/request-params';
import { batchCount, buildPageRequest, initialCursorState } from '../scraper/pagination-engine';
import { ValuesEditor } from './ValuesEditor';
import { NextButtonPicker } from './NextButtonPicker';
import { prepareReplayRequest } from '../scraper/api-client';
import { paginationFromInference } from './actions';
import { addTemplates, deleteTemplate, exportTemplatesFile, getTemplates, parseTemplatesFile, saveTemplate, type SavedTemplate } from '../storage/templates';
import { RulesEditor } from './RulesEditor';
import { SchedulesCard } from './SchedulesCard';
import { PythonExport } from './PythonExport';
import { downloadFile } from '../export/json-exporter';
import { parseValueList } from '../discovery/request-params';
import { formatPath, parsePath } from '../shared/paths';
import { displayTemplate } from '../discovery/endpoint-grouper';

export function ScraperConfig() {
  const { tab, draft, updateDraft, go } = useScout();
  const request = useSelectedRequest();
  const [busy, setBusy] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const built = useMemo(() => buildConfig(draft, tab.tabId, tab.origin, request), [draft, tab, request]);

  const run = async (isTest: boolean) => {
    setRunError(null);
    if (!built.config) return;
    const apiOrigin = built.config.api ? new URL(built.config.api.request.url).origin : tab.origin;
    // Permission request must happen first, while the click's user gesture is valid.
    const granted = await ensureHostPermission(tab.origin, apiOrigin).catch(() => false);
    if (!granted) {
      setRunError(`Website Data Scout needs access to ${new URL(apiOrigin).hostname} to run the extraction. Click again and choose Allow.`);
      return;
    }
    setBusy(true);
    const res = await sendBackground({ type: 'job:start', config: built.config, isTest });
    setBusy(false);
    if (!res.ok) {
      setRunError(errorMessage(res.error));
      return;
    }
    updateDraft((d) => ({ ...d, activeJobId: res.jobId }));
    go('results');
  };

  return (
    <>
      <PageHeader
        eyebrow={`Step 3 · ${draft.mode === 'api' ? 'API' : 'Visual'} scraping`}
        icon="run"
        title="Set up and run"
        subtitle="Choose how many pages to collect, then run a quick test or the full extraction."
      />

      {draft.mode === 'api' ? <ApiSettings /> : <DomSettings />}
      <LimitsCard />

      <Card title="Run the extraction" subtitle="Try a small test first (2 requests), or run everything.">
        <div className="stack">
          <div className="small muted">
            Source: <strong>{tab.origin}</strong>
            {draft.mode === 'api' && request ? (
              <>
                {' '}· endpoint <code>{displayTemplate(request.url)}</code>
              </>
            ) : null}
            {draft.mode === 'dom' && draft.dom.itemSelector ? (
              <>
                {' '}· items <code>{draft.dom.itemSelector}</code>
              </>
            ) : null}
          </div>
          {built.errors.map((e) => (
            <div key={e} className="notice warn">
              {e}
            </div>
          ))}
          {built.warnings.map((w) => (
            <div key={w} className="notice">
              {w}
            </div>
          ))}
          {runError && <div className="notice danger">{runError}</div>}
          <div className="row">
            <button className="btn big" type="button" disabled={!built.config || busy} onClick={() => void run(true)} title="Fetch a small sample (at most 2 requests)">
              Test extraction
            </button>
            <button className="btn primary big" type="button" disabled={!built.config || busy} onClick={() => void run(false)}>
              <Icon name="run" /> Run extraction
            </button>
            <span className="spacer" />
            <PythonExport config={built.config} />
          </div>
          <div className="small faint">
            Requests are sent one at a time with a {draft.limits.delayMs / 1000}s delay. Chrome will ask once for permission to access this website.
          </div>
        </div>
      </Card>

      <div className="section-label">More options</div>
      <RulesEditor />
      <SchedulesCard config={built.config} />
      <Templates />

      <StepFooter back={{ label: 'Fields', onClick: () => go('fields') }} next={{ label: 'Results', onClick: () => go('results') }} />
    </>
  );
}

function ApiSettings() {
  const { draft, updateDraft, groups, go } = useScout();
  const request = useSelectedRequest();
  const group = groups.find((g) => g.key === draft.api.groupKey);
  const pagination = draft.api.pagination;

  if (!request) {
    return (
      <Card>
        <div className="row">
          <span className="muted">No endpoint selected.</span>
          <button className="btn small" type="button" onClick={() => go('source')}>
            Choose endpoint
          </button>
        </div>
      </Card>
    );
  }

  const params = extractParams(request.url, request.requestBody?.text, group?.pathParamIndices ?? []);
  const setPagination = (patch: Partial<ApiPaginationConfig>) =>
    updateDraft((d) => ({ ...d, api: { ...d.api, pagination: { ...d.api.pagination, ...patch }, paginationConfirmed: false } }));
  const paramKey = (ref?: ParamRef) => (ref ? `${ref.location}:${ref.name}` : '');
  const cursorHints = request.analysis.paginationHints.filter((h) => h.kind === 'cursor' || h.kind === 'next');

  const previewUrls = (() => {
    if (pagination.type === 'none' || pagination.type === 'cursor' || !pagination.param) return [];
    const { request: base } = prepareReplayRequest(request);
    let state = initialCursorState(pagination);
    const urls: string[] = [];
    for (let i = 0; i < 3; i++) {
      if (pagination.type === 'values') {
        if (i >= batchCount(pagination)) break;
        const r = buildPageRequest(base, pagination, { ...state, nextValue: i });
        urls.push(pagination.param.location === 'body' ? `${r.url}  body: ${r.body?.slice(0, 120)}` : r.url);
        continue;
      }
      if (pagination.end !== null && (state.nextValue ?? 0) > pagination.end) break;
      const r = buildPageRequest(base, pagination, state);
      urls.push(pagination.param.location === 'body' ? `${r.url}  body: ${r.body?.slice(0, 120)}` : r.url);
      state = { ...state, nextValue: (state.nextValue ?? pagination.start) + pagination.increment };
    }
    return urls;
  })();

  return (
    <Card title="Pages to collect" subtitle="How the extension moves from one page of results to the next.">
      <div className="stack">
        {group && group.pagination.length > 0 && (
          <div className="stack">
            <div className="small muted">Detected from the requests you made:</div>
            {group.pagination.map((p, i) => (
              <div key={i} className="row small">
                <span className={`badge ${p.confidence === 'high' ? 'ok' : p.confidence === 'medium' ? 'warn' : ''}`}>{p.confidence}</span>
                <span style={{ flex: 1 }}>{p.explanation}</span>
                <button
                  className="btn small"
                  type="button"
                  onClick={() => updateDraft((d) => ({ ...d, api: { ...d.api, pagination: paginationFromInference(p), paginationConfirmed: false } }))}
                >
                  Apply
                </button>
              </div>
            ))}
          </div>
        )}
        {group && group.pagination.length === 0 && (
          <div className="notice">No pagination was detected. Browse a second page on the website to let the extension infer it, or configure it manually.</div>
        )}

        <div className="grid-2">
          <Field label="Pagination method">
            <select
              className="input"
              value={pagination.type}
              onChange={(e) => {
                const type = e.target.value as ApiPaginationConfig['type'];
                if (type === 'values') {
                  // Start from the best list or path parameter the endpoint has, with its observed values.
                  const suggestion = group?.pagination.find((p) => p.kind === 'values');
                  setPagination(
                    suggestion
                      ? paginationFromInference(suggestion)
                      : { type, values: pagination.values ?? [], batchSize: pagination.batchSize ?? 1, delimiter: pagination.delimiter ?? ',' },
                  );
                  return;
                }
                setPagination({ type, start: type === 'offset' ? 0 : 1, increment: type === 'offset' ? pagination.increment || 20 : 1 });
              }}
            >
              <option value="none">None (single request)</option>
              <option value="page">Page number</option>
              <option value="offset">Offset / skip</option>
              <option value="cursor">Cursor / next token</option>
              <option value="values">List of values (IDs)</option>
            </select>
          </Field>
          {pagination.type !== 'none' && (
            <Field label="Parameter">
              <ParamPicker
                params={params}
                value={pagination.param}
                onChange={(param) => setPagination({ param })}
                keyOf={paramKey}
              />
            </Field>
          )}
        </div>

        {(pagination.type === 'page' || pagination.type === 'offset') && (
          <div className="grid-2">
            <Field label="Start value">
              <NumberInput value={pagination.start} onChange={(v) => setPagination({ start: v ?? 0 })} />
            </Field>
            <Field label="End value" hint="Empty = until the limits below or the data runs out">
              <NumberInput value={pagination.end} onChange={(v) => setPagination({ end: v })} placeholder="no end" />
            </Field>
            <Field label="Increment" hint={pagination.type === 'offset' ? 'Usually the page size' : undefined}>
              <NumberInput value={pagination.increment} min={1} onChange={(v) => setPagination({ increment: v ?? 1 })} />
            </Field>
          </div>
        )}

        {pagination.type === 'cursor' && (
          <Field label="Next cursor is found in response field" hint="The value is read from each response and sent in the next request. It is never calculated.">
            <input
              className="input mono"
              value={formatPath(pagination.cursorResponsePath ?? [])}
              onChange={(e) => setPagination({ cursorResponsePath: parsePath(e.target.value) })}
              placeholder="e.g. pageInfo.endCursor"
              list="cursor-hints"
            />
            <datalist id="cursor-hints">
              {cursorHints.map((h) => (
                <option key={h.path.join('.')} value={h.path.join('.')} />
              ))}
            </datalist>
          </Field>
        )}

        {pagination.type === 'values' && (
          <ValuesEditor
            pagination={pagination}
            observed={group?.params.find((p) => sameParam(p.ref, pagination.param))}
            maxRequests={draft.limits.maxRequests}
            onChange={setPagination}
            onRaiseLimit={(n) => updateDraft((d) => ({ ...d, limits: { ...d.limits, maxRequests: Math.min(10000, n) } }))}
          />
        )}

        {previewUrls.length > 0 && (
          <div className="stack">
            <div className="small muted">First requests:</div>
            <pre className="code">{previewUrls.join('\n')}</pre>
          </div>
        )}

        {pagination.type !== 'none' && (
          <label className="check small">
            <input
              type="checkbox"
              checked={draft.api.paginationConfirmed}
              onChange={(e) => updateDraft((d) => ({ ...d, api: { ...d.api, paginationConfirmed: e.target.checked } }))}
            />
            I've reviewed these settings
          </label>
        )}

        <Field label="Send requests from">
          <select
            className="input"
            value={draft.api.requestContext}
            onChange={(e) => updateDraft((d) => ({ ...d, api: { ...d.api, requestContext: e.target.value as 'page' | 'extension' } }))}
          >
            <option value="page">The website tab (recommended — same as the site's own requests)</option>
            <option value="extension">The extension (works while the tab is closed)</option>
          </select>
        </Field>
      </div>
    </Card>
  );
}

/** Labels like `{productId} — path · ID` or `products — query · comma list`. */
function optionLabel(p: ParamValue): string {
  const name = p.ref.location === 'path' ? `{${p.name}}` : p.ref.location === 'body' ? `body.${p.name}` : p.name;
  const what = p.list ? `${p.list.delimiter === 'json' ? 'JSON' : `"${p.list.delimiter}"`} list` : p.kind;
  return `${name} — ${p.ref.location} · ${what} (${p.value.length > 24 ? `${p.value.slice(0, 24)}…` : p.value})`;
}

function ParamPicker({ params, value, onChange, keyOf }: { params: ParamValue[]; value?: ParamRef; onChange: (ref: ParamRef) => void; keyOf: (r?: ParamRef) => string }) {
  const [custom, setCustom] = useState('');
  const known = params.some((p) => sameParam(p.ref, value));
  return (
    <div className="stack">
      <select
        className="input"
        value={known ? keyOf(value) : ''}
        onChange={(e) => {
          const p = params.find((x) => keyOf(x.ref) === e.target.value);
          if (p) onChange(p.ref);
        }}
      >
        <option value="" disabled>
          Choose…
        </option>
        {params.map((p) => (
          <option key={keyOf(p.ref)} value={keyOf(p.ref)}>
            {optionLabel(p)}
          </option>
        ))}
      </select>
      <div className="row">
        <input className="input mono" style={{ flex: 1 }} placeholder="new query parameter name" value={custom} onChange={(e) => setCustom(e.target.value)} />
        <button className="btn small" type="button" disabled={!custom.trim()} onClick={() => onChange({ location: 'query', name: custom.trim() })}>
          Use
        </button>
      </div>
      {value && !known && <span className="small faint">Using new query parameter: {value.name}</span>}
    </div>
  );
}

function DomSettings() {
  const { draft, updateDraft, go } = useScout();
  const p = draft.dom.pagination;
  const set = (patch: Partial<DomPaginationConfig>) => updateDraft((d) => ({ ...d, dom: { ...d.dom, pagination: { ...d.dom.pagination, ...patch } } }));

  return (
    <Card title="Pages to visit" subtitle="Collect from this page only, or move through more pages.">
      <div className="stack">
        {!draft.dom.itemSelector ? (
          <div className="row">
            <span className="muted">No page items selected yet.</span>
            <button className="btn small" type="button" onClick={() => go('source')}>
              Pick items
            </button>
          </div>
        ) : (
          <div className="small muted">
            Collecting <code>{draft.dom.itemSelector}</code> with {draft.dom.fields.length} fields ({domFieldSelections(draft).map((f) => f.outputName).join(', ')}).
          </div>
        )}
        <div className="grid-2">
          <Field label="Pagination">
            <select className="input" value={p.type} onChange={(e) => set({ type: e.target.value as DomPaginationConfig['type'] })}>
              <option value="none">This page only</option>
              <option value="next-click">Click a "next" button</option>
              <option value="scroll">Infinite scroll</option>
              <option value="url-param">Change a URL parameter</option>
              <option value="url-list">Visit each URL in a list</option>
            </select>
          </Field>
          {p.type !== 'none' && p.type !== 'url-list' && (
            <Field label="Maximum pages">
              <NumberInput value={p.maxPages} min={1} onChange={(v) => set({ maxPages: Math.max(1, v ?? 1) })} />
            </Field>
          )}
        </div>
        {p.type === 'next-click' && <NextButtonPicker value={p.nextSelector ?? ''} onChange={(nextSelector) => set({ nextSelector })} />}
        {p.type === 'url-param' && (
          <div className="grid-2">
            <Field label="URL parameter">
              <input className="input mono" value={p.param ?? ''} onChange={(e) => set({ param: e.target.value })} placeholder="page" />
            </Field>
            <Field label="First value">
              <NumberInput value={p.start} onChange={(v) => set({ start: v ?? 1 })} />
            </Field>
            <Field label="Increment">
              <NumberInput value={p.increment} min={1} onChange={(v) => set({ increment: v ?? 1 })} />
            </Field>
          </div>
        )}
        {p.type !== 'none' && (
          <Field label="Wait after each page (seconds)">
            <NumberInput value={p.waitMs / 1000} min={0} step={0.5} onChange={(v) => set({ waitMs: Math.round((v ?? 0) * 1000) })} />
          </Field>
        )}
        {p.type === 'url-list' && (
          <UrlListEditor urls={p.urls ?? []} onChange={(urls) => set({ urls })} />
        )}
        {(p.type === 'url-param' || p.type === 'url-list') && <div className="notice small">The website tab will navigate to each page in turn.</div>}
      </div>
    </Card>
  );
}

/** URLs for multi-level scraping: the same fields are extracted on every page. */
function UrlListEditor({ urls, onChange }: { urls: string[]; onChange: (urls: string[]) => void }) {
  const [text, setText] = useState(urls.join('\n'));
  useEffect(() => {
    if (parseValueList(text.replace(/,/g, '\n')).join('\n') !== urls.join('\n')) setText(urls.join('\n'));
  }, [urls.join('\n')]);
  return (
    <Field
      label={`URLs to visit (${urls.length})`}
      hint="One per line. Open one of these pages and pick the items and fields in steps 1–2 first; they are extracted the same way on every URL. Step 4 (Results) can fill this list from a field of an earlier extraction."
    >
      <textarea
        className="input"
        rows={4}
        value={text}
        placeholder={'https://example.com/products/1\nhttps://example.com/products/2'}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseValueList(e.target.value.replace(/,/g, '\n')).filter((u) => /^https?:\/\//i.test(u)));
        }}
      />
    </Field>
  );
}

function LimitsCard() {
  const { draft, updateDraft } = useScout();
  const limits = draft.limits;
  const setLimits = (patch: Partial<typeof limits>) => updateDraft((d) => ({ ...d, limits: { ...d.limits, ...patch } }));
  const fieldNames = draft.mode === 'api' ? draft.fields.map((f) => f.path) : draft.dom.fields.map((f) => f.name);

  return (
    <Card title="Limits and duplicates" subtitle="Keep runs bounded and polite to the website.">
      <div className="stack">
        <div className="grid-2">
          <Field label="Maximum requests / pages">
            <NumberInput value={limits.maxRequests} min={1} onChange={(v) => setLimits({ maxRequests: Math.min(10000, Math.max(1, v ?? 1)) })} />
          </Field>
          <Field label="Maximum records">
            <NumberInput value={limits.maxRecords} min={1} onChange={(v) => setLimits({ maxRecords: Math.min(1_000_000, Math.max(1, v ?? 1)) })} />
          </Field>
          <Field label="Delay between requests (s)">
            <NumberInput value={limits.delayMs / 1000} min={0} step={0.5} onChange={(v) => setLimits({ delayMs: Math.round(Math.max(0, v ?? 0) * 1000) })} />
          </Field>
          <Field label="Timeout (s)">
            <NumberInput value={limits.timeoutMs / 1000} min={1} onChange={(v) => setLimits({ timeoutMs: Math.round(Math.max(1, v ?? 30) * 1000) })} />
          </Field>
        </div>
        <Field label="Duplicate records">
          <select
            className="input"
            value={draft.dedupe.mode}
            onChange={(e) => updateDraft((d) => ({ ...d, dedupe: { ...d.dedupe, mode: e.target.value as typeof d.dedupe.mode } }))}
          >
            <option value="record">Skip identical records</option>
            <option value="keys">Skip records with the same key field(s)</option>
            <option value="none">Keep everything</option>
          </select>
        </Field>
        {draft.dedupe.mode === 'keys' && (
          <div className="row small">
            {fieldNames.map((name) => (
              <label key={name} className="check">
                <input
                  type="checkbox"
                  checked={draft.dedupe.keys.includes(name)}
                  onChange={(e) =>
                    updateDraft((d) => ({
                      ...d,
                      dedupe: { ...d.dedupe, keys: e.target.checked ? [...d.dedupe.keys, name] : d.dedupe.keys.filter((k) => k !== name) },
                    }))
                  }
                />
                <code>{name}</code>
              </label>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

function Templates() {
  const { tab, draft, updateDraft } = useScout();
  const request = useSelectedRequest();
  const [templates, setTemplates] = useState<SavedTemplate[]>([]);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void getTemplates().then(setTemplates);
  }, []);
  const siteTemplates = templates.filter((t) => t.origin === tab.origin);

  const save = async () => {
    const built = buildConfig({ ...draft, api: { ...draft.api, paginationConfirmed: true } }, tab.tabId, tab.origin, request);
    if (!built.config) {
      setMessage(built.errors[0] ?? 'Configuration is incomplete.');
      return;
    }
    await saveTemplate(name.trim() || `Template ${siteTemplates.length + 1}`, built.config);
    setTemplates(await getTemplates());
    setName('');
    setMessage('Template saved.');
  };

  const load = (t: SavedTemplate) => {
    const c = t.config;
    updateDraft((d) => ({
      ...d,
      mode: c.mode,
      fields: c.mode === 'api' ? c.fields : d.fields,
      limits: c.limits,
      dedupe: c.dedupe,
      transforms: c.transforms ?? [],
      filters: c.filters ?? [],
      dom: c.dom ?? d.dom,
      api: c.api
        ? { ...d.api, recordPath: c.api.recordPath, pagination: c.api.pagination, requestContext: c.api.requestContext, paginationConfirmed: false }
        : d.api,
    }));
    setMessage(
      c.mode === 'api'
        ? `Loaded "${t.name}". Select the matching endpoint (${c.api?.endpointTemplate}) in step 1 (Find data) if it isn't selected.`
        : `Loaded "${t.name}".`,
    );
  };

  return (
    <Card title="Saved templates" subtitle="Save this setup to reuse it on this website later.">
      <div className="stack">
        <div className="row">
          <input className="input" style={{ flex: 1 }} placeholder="Template name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn small" type="button" onClick={() => void save().catch((e) => setMessage(errorMessage(e)))}>
            Save current
          </button>
        </div>
        {message && <div className="small muted">{message}</div>}
        {siteTemplates.map((t) => (
          <div key={t.id} className="row small">
            <span style={{ flex: 1 }} className="truncate">
              <strong>{t.name}</strong> <span className="faint">· {t.config.mode === 'api' ? t.config.api?.endpointTemplate : t.config.dom?.itemSelector}</span>
            </span>
            <button className="btn small" type="button" onClick={() => load(t)}>
              Load
            </button>
            <button
              className="btn small ghost"
              type="button"
              aria-label={`Delete ${t.name}`}
              onClick={() => void deleteTemplate(t.id).then(getTemplates).then(setTemplates)}
            >
              ✕
            </button>
          </div>
        ))}
        {siteTemplates.length === 0 && <div className="small faint">No templates for this website yet.</div>}
        <div className="row small">
          <span className="faint">
            {templates.length} template{templates.length === 1 ? '' : 's'} saved
          </span>
          <span className="spacer" />
          <>
              <button
                className="btn small"
                type="button"
                disabled={templates.length === 0}
                onClick={() => downloadFile(exportTemplatesFile(templates), 'website-data-scout-templates.json', 'application/json')}
              >
                Export all
              </button>
              <label className="btn small">
                Import…
                <input
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    void file
                      .text()
                      .then(parseTemplatesFile)
                      .then(async (imported) => {
                        await addTemplates(imported);
                        setTemplates(await getTemplates());
                        setMessage(`Imported ${imported.length} template(s).`);
                      })
                      .catch((err) => setMessage(errorMessage(err)));
                  }}
                />
              </label>
          </>
        </div>
      </div>
    </Card>
  );
}
