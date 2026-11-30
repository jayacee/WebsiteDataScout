/** API scraping, step 1: capture the website's requests and choose the one with your data. */

import { useMemo, useState } from 'react';
import type { CapturedRequest, EndpointGroup } from '../types/endpoint';
import { useScout } from './context';
import { Card, ConfidenceBadge, Empty, HttpStatus, Icon, PageHeader, StepFooter, formatBytes } from './components/ui';
import { FORMAT_LABELS } from '../parsers/format-detector';
import { ParamTable } from './components/ParamTable';
import { checkReplaySafety } from '../data/validators';
import { applyEndpoint, bestRequest } from './actions';

type SortKey = 'relevance' | 'size' | 'recent';

export function Endpoints() {
  const { groups, requestById, draft, updateDraft, go, capture, clearRequests, inDevtools } = useScout();
  const [search, setSearch] = useState('');
  const [type, setType] = useState('all');
  const [status, setStatus] = useState('all');
  const [format, setFormat] = useState('all');
  const [sort, setSort] = useState<SortKey>('relevance');
  const [showAll, setShowAll] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(draft.api.groupKey ?? null);

  const formats = useMemo(() => Array.from(new Set(groups.map((g) => g.responseFormat))), [groups]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = groups.filter((g) => {
      if (!showAll && (g.isStaticOrTracking || g.requestType === 'document')) return false;
      if (q && !`${g.method} ${g.origin}${g.template}`.toLowerCase().includes(q)) return false;
      if (type !== 'all' && g.requestType !== type) return false;
      if (format !== 'all' && g.responseFormat !== format) return false;
      if (status === 'ok' && !(g.lastStatus >= 200 && g.lastStatus < 300)) return false;
      if (status === 'error' && g.lastStatus < 400) return false;
      return true;
    });
    if (sort === 'size') list = [...list].sort((a, b) => b.averageSize - a.averageSize);
    if (sort === 'recent') list = [...list].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
    return list;
  }, [groups, search, type, status, format, sort, showAll]);

  const hidden = groups.length - groups.filter((g) => !g.isStaticOrTracking && g.requestType !== 'document').length;

  const header = (
    <>
      <PageHeader
        eyebrow="Step 1 · API scraping"
        icon="api"
        title="Find the data requests"
        subtitle="Record the requests this website makes while you use it, then choose the one that carries your data."
      />
      <CaptureCard />
    </>
  );

  if (groups.length === 0) {
    return (
      <>
        {header}
        <Card>
          <Empty title={capture.active ? 'Listening for requests…' : 'No requests recorded yet'}>
            {capture.active
              ? 'Use the website — scroll, search, open the next page. Data requests will appear here.'
              : inDevtools
                ? 'Press Start recording above, then reload or use the website.'
                : 'Press Start recording above, then use the website or reload it.'}
          </Empty>
        </Card>
        <StepFooter back={{ label: 'Home', onClick: () => go('home') }} />
      </>
    );
  }

  const selectEndpoint = (group: EndpointGroup) => {
    const request = bestRequest(group, requestById);
    if (!request) return;
    updateDraft((d) => applyEndpoint(d, group, request));
    go('fields');
  };

  return (
    <>
      {header}
      <Card
        title={`Data requests (${filtered.length})`}
        subtitle="Most likely data sources first. Open one to inspect it, then press “Use this endpoint”."
        actions={
          <button className="btn small ghost" type="button" onClick={() => confirm('Clear all captured requests for this tab?') && void clearRequests()}>
            Clear
          </button>
        }
      >
        <div className="stack">
          <input className="input" type="search" placeholder="Search endpoints…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="grid-2">
            <select className="input" value={type} onChange={(e) => setType(e.target.value)} aria-label="Request type">
              <option value="all">All types</option>
              <option value="fetch">Fetch</option>
              <option value="xhr">XHR</option>
              <option value="graphql">GraphQL</option>
              <option value="document">Document</option>
              <option value="other">Other</option>
            </select>
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
              <option value="all">Any status</option>
              <option value="ok">Successful (2xx)</option>
              <option value="error">Errors (4xx/5xx)</option>
            </select>
            <select className="input" value={format} onChange={(e) => setFormat(e.target.value)} aria-label="Format">
              <option value="all">Any format</option>
              {formats.map((f) => (
                <option key={f} value={f}>
                  {FORMAT_LABELS[f]}
                </option>
              ))}
            </select>
            <select className="input" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort">
              <option value="relevance">Most likely data first</option>
              <option value="size">Largest response</option>
              <option value="recent">Most recent</option>
            </select>
          </div>
          {hidden > 0 && (
            <label className="check small muted">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
              Show {hidden} page-load, analytics and tracking requests
            </label>
          )}
        </div>
      </Card>

      <div className="stack">
        {filtered.map((group) => (
          <div key={group.key} className="stack">
            <button
              type="button"
              className={`endpoint ${openKey === group.key ? 'active' : ''} ${group.isStaticOrTracking ? 'dim' : ''}`}
              onClick={() => setOpenKey(openKey === group.key ? null : group.key)}
              aria-expanded={openKey === group.key}
            >
              <div className="row">
                <span className="method">{group.method}</span>
                <HttpStatus status={group.lastStatus} />
                <span className="badge">{FORMAT_LABELS[group.responseFormat]}</span>
                <span className="badge">{group.requestType.toUpperCase()}</span>
                {group.dataDetected && <span className="badge ok">data</span>}
                {group.pagination.some((p) => p.kind !== 'values') && <span className="badge accent">pagination</span>}
                {group.params.some((p) => p.ref.location === 'path') && <span className="badge">path params</span>}
                {group.params.some((p) => p.list) && <span className="badge">list values</span>}
                {draft.api.groupKey === group.key && <span className="badge accent">selected</span>}
                <span className="spacer" />
                <span className="faint small">
                  {group.requestIds.length}× · {formatBytes(group.averageSize)}
                </span>
              </div>
              <div className="path">{group.template}</div>
              <div className="faint small truncate">{group.origin}</div>
            </button>
            {openKey === group.key && <EndpointDetail group={group} onUse={() => selectEndpoint(group)} />}
          </div>
        ))}
      </div>

      <StepFooter
        back={{ label: 'Home', onClick: () => go('home') }}
        next={{ label: 'Choose fields', onClick: () => go('fields'), disabled: !draft.api.requestId, hint: 'Choose an endpoint first' }}
      />
    </>
  );
}

/** Start/stop recording the site's requests. */
function CaptureCard() {
  const { capture, tab, inDevtools } = useScout();
  return (
    <Card
      title={
        <span className="row">
          <span className={`dot ${capture.active ? 'live' : ''}`} /> {capture.active ? 'Recording requests' : 'Recording is off'}
        </span>
      }
      subtitle={
        capture.active
          ? capture.source === 'devtools'
            ? 'Recording through DevTools — keep DevTools open on this tab.'
            : 'Requests made before recording started are missed — reload the website to capture everything.'
          : inDevtools
            ? 'Uses the DevTools network panel, which also sees requests from web workers.'
            : 'Chrome asks once for permission to read this site. Nothing leaves your browser.'
      }
    >
      <div className="stack">
        <div className="row">
          {capture.active ? (
            <button className="btn big" type="button" onClick={() => void capture.setCapture(false)}>
              Stop recording
            </button>
          ) : (
            <button className="btn primary big" type="button" onClick={() => void capture.setCapture(true)}>
              <Icon name="api" /> Start recording
            </button>
          )}
          <button className="btn big" type="button" onClick={() => void chrome.tabs.reload(tab.tabId)}>
            Reload website
          </button>
        </div>
        {capture.error && <div className="notice danger">{capture.error}</div>}
      </div>
    </Card>
  );
}

function EndpointDetail({ group, onUse }: { group: EndpointGroup; onUse: () => void }) {
  const { requestById } = useScout();
  const list = group.requestIds.map((id) => requestById.get(id)).filter((r): r is CapturedRequest => !!r);
  const [index, setIndex] = useState(list.length - 1);
  const request = list[Math.min(index, list.length - 1)];
  if (!request) return null;
  const safety = checkReplaySafety(request.method, request.requestBody?.text, request.requestType === 'graphql');

  return (
    <Card>
      <div className="stack">
        <div className="row">
          <ConfidenceBadge value={group.confidence} />
          <span className="small muted">{request.analysis.structure}</span>
          <span className="spacer" />
          <button className="btn primary small" type="button" onClick={onUse}>
            Use this endpoint
          </button>
        </div>
        {request.analysis.confidenceReasons.length > 0 && <div className="small muted">{request.analysis.confidenceReasons.join(' · ')}</div>}
        {!safety.ok && <div className="notice warn">{safety.reason}</div>}

        {group.pagination.length > 0 && (
          <div className="notice info">
            {group.pagination.map((p, i) => (
              <div key={i}>
                <strong>{p.kind === 'values' ? 'List of values' : `${p.kind === 'cursor' ? 'Cursor' : p.kind === 'offset' ? 'Offset' : 'Page'} pagination`}</strong> ({p.confidence}): {p.explanation}
              </div>
            ))}
          </div>
        )}

        {list.length > 1 && (
          <div className="row small">
            <span className="muted">Observed request</span>
            <select className="input" style={{ width: 'auto' }} value={index} onChange={(e) => setIndex(Number(e.target.value))}>
              {list.map((r, i) => (
                <option key={r.id} value={i}>
                  #{i + 1} · {new Date(r.timestamp).toLocaleTimeString()} · {r.status}
                </option>
              ))}
            </select>
          </div>
        )}

        <details open>
          <summary>Parameters ({group.params.length})</summary>
          <div style={{ marginTop: 8 }}>
            <ParamTable params={group.params} />
          </div>
        </details>

        <details open>
          <summary>Request</summary>
          <dl className="kv" style={{ marginTop: 8 }}>
            <dt>URL</dt>
            <dd className="mono">{request.url}</dd>
            <dt>Method</dt>
            <dd>{request.method}</dd>
            <dt>Type</dt>
            <dd>{request.requestType}</dd>
            <dt>Captured</dt>
            <dd>
              {new Date(request.timestamp).toLocaleString()} · {request.durationMs} ms
            </dd>
            {request.requestHeaders.length > 0 && (
              <>
                <dt>Headers</dt>
                <dd>
                  {request.requestHeaders.map((h) => (
                    <div key={h.name} className="mono">
                      {h.name}: {h.value}
                    </div>
                  ))}
                  <div className="faint small">Cookies, authorization and other sensitive headers are never stored.</div>
                </dd>
              </>
            )}
          </dl>
          {request.requestBody && <pre className="code" style={{ marginTop: 8 }}>{request.requestBody.text.slice(0, 4000)}</pre>}
        </details>

        <details>
          <summary>Response</summary>
          <dl className="kv" style={{ marginTop: 8 }}>
            <dt>Status</dt>
            <dd>
              {request.status} {request.statusText}
            </dd>
            <dt>Content type</dt>
            <dd>{request.mimeType || '—'}</dd>
            <dt>Format</dt>
            <dd>{FORMAT_LABELS[request.responseFormat]}</dd>
            <dt>Size</dt>
            <dd>
              {formatBytes(request.responseSize)}
              {request.responseTruncated ? ' (stored copy truncated)' : ''}
            </dd>
            {request.analysis.collections[0] && (
              <>
                <dt>Records</dt>
                <dd>
                  {request.analysis.collections[0].length} at <code>{request.analysis.collections[0].path.join('.') || '(root)'}</code>
                </dd>
              </>
            )}
          </dl>
          {request.analysis.parseError && <div className="notice danger" style={{ marginTop: 8 }}>Parse error: {request.analysis.parseError}</div>}
          <pre className="code" style={{ marginTop: 8 }}>{(request.responseBody ?? '(no body captured)').slice(0, 3000)}</pre>
        </details>
      </div>
    </Card>
  );
}
