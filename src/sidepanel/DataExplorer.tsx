/** API scraping, step 2: inspect the chosen response, pick the record collection and the fields. */

import { useMemo, useState } from 'react';
import { useScout, useSelectedRequest } from './context';
import { Card, Empty, PageHeader, Segmented, StepFooter } from './components/ui';
import { JsonTree } from './components/JsonTree';
import { FieldTable } from './components/FieldTable';
import { RecordTable } from './components/RecordTable';
import { parseCaptured, recordsAt } from './actions';
import { detectFields } from '../data/field-detector';
import { defaultSelections, normaliseRecords } from '../data/normaliser';
import { formatPath, parsePath } from '../shared/paths';
import { FORMAT_LABELS } from '../parsers/format-detector';
const HEADER = { eyebrow: 'Step 2 · API scraping', icon: 'fields' as const, title: 'Choose the fields', subtitle: 'Pick which list in the response holds your records, and which fields to keep.' };

export function ApiFields() {
  const { draft, updateDraft, go } = useScout();
  const request = useSelectedRequest();
  const [view, setView] = useState<'tree' | 'raw'>('tree');
  const [pathText, setPathText] = useState(formatPath(draft.api.recordPath));

  const parsed = useMemo(() => (request ? parseCaptured(request) : null), [request]);
  const records = useMemo(() => recordsAt(request, draft.api.recordPath), [request, draft.api.recordPath]);
  const detected = useMemo(() => detectFields(records), [records]);
  const preview = useMemo(() => normaliseRecords(records.slice(0, 5), draft.fields), [records, draft.fields]);

  if (!request) {
    return (
      <>
        <PageHeader {...HEADER} />
        <Card>
          <Empty title="No data source chosen yet">
            Choose one of the website's data requests in step 1 first.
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

  const setRecordPath = (path: string[]) => {
    setPathText(formatPath(path));
    const items = recordsAt(request, path);
    updateDraft((d) => ({ ...d, api: { ...d.api, recordPath: path }, fields: defaultSelections(items) }));
  };

  return (
    <>
      <PageHeader {...HEADER} />
      <Card
        title="Response"
        subtitle="What the website sent back. Click “use as records” on the list that holds your data."
        actions={
          <button className="btn small ghost" type="button" onClick={() => go('source')}>
            Change endpoint
          </button>
        }
      >
        <div className="stack">
          <div className="small">
            <span className="method">{request.method}</span> <span className="mono break">{request.url}</span>
          </div>
          <div className="row small">
            <span className="badge">{FORMAT_LABELS[request.responseFormat]}</span>
            <span className="muted">{request.analysis.structure}</span>
            <span className="spacer" />
            <Segmented
              value={view}
              options={[
                { value: 'tree', label: 'Tree' },
                { value: 'raw', label: 'Raw' },
              ]}
              onChange={setView}
            />
          </div>
          {request.responseFormat === 'xml' && view === 'tree' && <div className="notice small">XML shown as its converted JSON structure. Repeating elements become arrays; attributes start with @.</div>}
          {parsed && !parsed.ok && <div className="notice danger">Could not parse the response: {parsed.error}</div>}
          {view === 'raw' || !parsed?.ok ? (
            <pre className="code">{(request.responseBody ?? '').slice(0, 20000)}</pre>
          ) : (
            <JsonTree value={parsed.value} selectedPath={draft.api.recordPath} onSelectCollection={setRecordPath} />
          )}
        </div>
      </Card>

      <Card title="Records" subtitle="The list in the response where each item becomes one record.">
        <div className="stack">
          {request.analysis.collections.length > 0 ? (
            <select
              className="input"
              value={draft.api.recordPath.join('.')}
              onChange={(e) => setRecordPath(parsePath(e.target.value))}
              aria-label="Record collection"
            >
              {request.analysis.collections.map((c, i) => (
                <option key={c.path.join('.')} value={c.path.join('.')}>
                  {formatPath(c.path)} — {c.length} items, ~{c.fieldCount} fields{i === 0 ? ' (suggested)' : ''}
                </option>
              ))}
              {!request.analysis.collections.some((c) => c.path.join('.') === draft.api.recordPath.join('.')) && (
                <option value={draft.api.recordPath.join('.')}>{formatPath(draft.api.recordPath)} (custom)</option>
              )}
            </select>
          ) : (
            <div className="notice warn">No record array was detected automatically. Enter the path to the data below, or pick it in the tree.</div>
          )}
          <div className="row">
            <input className="input mono" style={{ flex: 1 }} value={pathText} onChange={(e) => setPathText(e.target.value)} aria-label="Record path" placeholder="e.g. data.items" />
            <button className="btn small" type="button" onClick={() => setRecordPath(parsePath(pathText))}>
              Apply path
            </button>
          </div>
          <div className="small muted">{records.length} records found at this path in the captured response.</div>
        </div>
      </Card>

      <Card
        title={`Fields (${draft.fields.length} of ${detected.length} selected)`}
        subtitle="Untick what you don't need, rename columns, or change how values are converted."
        actions={
          <button className="btn small ghost" type="button" onClick={() => updateDraft((d) => ({ ...d, fields: defaultSelections(records) }))}>
            Reset
          </button>
        }
      >
        {detected.length === 0 ? <p className="muted small">No fields — choose a record collection first.</p> : <FieldTable detected={detected} selections={draft.fields} onChange={(fields) => updateDraft((d) => ({ ...d, fields }))} />}
      </Card>

      <Card title="Preview" subtitle="How the first records will look in your export.">
        <div className="stack">
          <RecordTable records={preview.records} />
          {preview.warnings.length > 0 && <div className="notice warn small">{preview.warnings.slice(0, 3).join(' ')}</div>}
        </div>
      </Card>

      <StepFooter
        back={{ label: 'Find data', onClick: () => go('source') }}
        next={{ label: 'Set up & run', onClick: () => go('run'), disabled: draft.fields.length === 0, hint: 'Select at least one field' }}
      />
    </>
  );
}
