/**
 * List-of-values settings: which IDs to request, how many per request and how they are
 * separated. Values can be typed, taken from what was observed, or taken from a field of
 * an earlier extraction (e.g. IDs from a listing endpoint, then fetch each product's details).
 */

import { useEffect, useMemo, useState } from 'react';
import type { ListDelimiter, ParamSummary } from '../types/endpoint';
import type { ApiPaginationConfig } from '../types/scrape-job';
import type { StoredRecord } from '../types/record';
import { useScout } from './context';
import { Field, NumberInput } from './components/ui';
import { delimiterLabel } from './components/ParamTable';
import { parseValueList } from '../discovery/request-params';
import { batchCount } from '../scraper/pagination-engine';
import { getRecords } from '../storage/database';
import { flattenRecord } from '../data/field-detector';

interface Props {
  pagination: ApiPaginationConfig;
  observed?: ParamSummary;
  maxRequests: number;
  onChange: (patch: Partial<ApiPaginationConfig>) => void;
  onRaiseLimit: (requests: number) => void;
}

export function ValuesEditor({ pagination, observed, maxRequests, onChange, onRaiseLimit }: Props) {
  const values = pagination.values ?? [];
  const [text, setText] = useState(values.join('\n'));
  // Re-sync when values are replaced from outside (observed / previous extraction / suggestion).
  useEffect(() => {
    if (parseValueList(text).join('\n') !== values.join('\n')) setText(values.join('\n'));
  }, [values.join('\n')]);

  const requests = batchCount(pagination);
  const batch = pagination.batchSize ?? 1;
  const inBody = pagination.param?.location === 'body';
  const observedValues = observed ? (observed.list ? observed.list.items : observed.examples) : [];

  return (
    <div className="stack">
      <Field label={`Values to request (${values.length})`} hint="One per line, or separated by commas. Duplicates are removed.">
        <textarea
          className="input"
          rows={5}
          value={text}
          placeholder={'123456\n123457\n123458'}
          onChange={(e) => {
            setText(e.target.value);
            onChange({ values: parseValueList(e.target.value) });
          }}
        />
      </Field>
      <div className="row">
        <button className="btn small" type="button" disabled={observedValues.length === 0} onClick={() => onChange({ values: observedValues })}>
          Use observed values ({observedValues.length})
        </button>
        <span className="spacer" />
        <button className="btn small ghost" type="button" disabled={values.length === 0} onClick={() => onChange({ values: [] })}>
          Clear
        </button>
      </div>
      <ValuesFromJob onPick={(v) => onChange({ values: v })} />

      <div className="grid-2">
        <Field label="Values per request" hint={pagination.param?.location === 'path' ? 'Usually 1 for an ID in the URL path' : observed?.list ? `Up to ${observed.list.maxItems} seen together` : undefined}>
          <NumberInput value={batch} min={1} onChange={(v) => onChange({ batchSize: Math.min(1000, Math.max(1, v ?? 1)) })} />
        </Field>
        {(batch > 1 || observed?.list) && (
          <Field label="Separator">
            <select className="input" value={pagination.delimiter ?? ','} onChange={(e) => onChange({ delimiter: e.target.value as ListDelimiter })}>
              <option value=",">{delimiterLabel(',')} (a,b,c)</option>
              <option value="|">{delimiterLabel('|')} (a|b|c)</option>
              <option value=";">{delimiterLabel(';')} (a;b;c)</option>
              {inBody && <option value="json">{delimiterLabel('json')} ["a","b"]</option>}
            </select>
          </Field>
        )}
      </div>

      {values.length > 0 && (
        <div className={`notice ${requests > maxRequests ? 'warn' : ''}`}>
          {values.length} values · {batch} per request → {requests} request{requests === 1 ? '' : 's'}.
          {requests > maxRequests && (
            <>
              {' '}Only the first {maxRequests} will run with the current request limit.{' '}
              <button className="btn small" type="button" onClick={() => onRaiseLimit(requests)}>
                Raise limit to {Math.min(10000, requests)}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Picks values from a field of an earlier extraction. */
function ValuesFromJob({ onPick }: { onPick: (values: string[]) => void }) {
  const { jobs } = useScout();
  const candidates = jobs.filter((j) => j.recordsCollected > 0);
  const [jobId, setJobId] = useState('');
  const [records, setRecords] = useState<StoredRecord[]>([]);
  const [field, setField] = useState('');

  useEffect(() => {
    setRecords([]);
    setField('');
    if (jobId) void getRecords(jobId).then(setRecords);
  }, [jobId]);

  const fields = useMemo(() => {
    const keys = new Set<string>();
    for (const r of records.slice(0, 50)) Object.keys(flattenRecord(r.raw)).forEach((k) => keys.add(k));
    return Array.from(keys);
  }, [records]);

  const values = useMemo(() => {
    if (!field) return [];
    const seen = new Set<string>();
    for (const r of records) {
      const v = flattenRecord(r.raw)[field];
      if (v !== null && v !== undefined && v !== '' && typeof v !== 'object') seen.add(String(v).trim());
    }
    return Array.from(seen);
  }, [records, field]);

  if (candidates.length === 0) return null;
  return (
    <details>
      <summary className="small">Use values from a previous extraction</summary>
      <div className="stack" style={{ marginTop: 8 }}>
        <select className="input" value={jobId} onChange={(e) => setJobId(e.target.value)} aria-label="Previous extraction">
          <option value="">Choose an extraction…</option>
          {candidates.map((j) => (
            <option key={j.jobId} value={j.jobId}>
              {j.source.replace(/^https?:\/\//, '')} · {j.endpointId} · {j.recordsCollected} records · {new Date(j.createdAt).toLocaleString()}
            </option>
          ))}
        </select>
        {jobId && (
          <div className="row">
            <select className="input" style={{ flex: 1 }} value={field} onChange={(e) => setField(e.target.value)} aria-label="Field">
              <option value="">Choose the field holding the values…</option>
              {fields.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <button className="btn small" type="button" disabled={values.length === 0} onClick={() => onPick(values)}>
              Use {values.length} values
            </button>
          </div>
        )}
      </div>
    </details>
  );
}
