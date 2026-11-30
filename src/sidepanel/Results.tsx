/** Results and Export: live job progress, controls, searchable records, changes and export. */

import { useEffect, useMemo, useState } from 'react';
import type { StoredRecord } from '../types/record';
import type { ScrapeJob } from '../types/scrape-job';
import { useScout } from './context';
import { Card, Empty, PageHeader, Stat, StatusBadge, timeAgo } from './components/ui';
import { RecordTable } from './components/RecordTable';
import { getRecords } from '../storage/database';
import { sendBackground, errorMessage, ensureHostPermission } from './api';
import { defaultSelections, normaliseRecords } from '../data/normaliser';
import { buildExport, DEFAULT_EXPORT_OPTIONS, downloadFile, FORMAT_FILE, type ExportFormat, type ExportOptions } from '../export/json-exporter';
import { matchKey, describeChanges } from '../scheduling/diff';
import { PythonExport } from './PythonExport';
import { DetailWizard } from './DetailWizard';

const TABLE_LIMIT = 200;
const PREVIEW_RECORDS = 50;

export function Results() {
  const { tab, jobs, draft, updateDraft, go } = useScout();
  const siteJobs = jobs.filter((j) => j.source === tab.origin);
  const job = siteJobs.find((j) => j.jobId === draft.activeJobId) ?? siteJobs[0];
  const header = <PageHeader eyebrow="Step 4" icon="results" title="Results" subtitle="Follow progress, check the records and download them." />;

  if (!job) {
    return (
      <>
        {header}
        <Card>
          <Empty title="No extractions yet">
            Set up an extraction and press Run.
            <div style={{ marginTop: 12 }}>
              <button className="btn primary" type="button" onClick={() => go('run')}>
                Go to step 3
              </button>
            </div>
          </Empty>
        </Card>
      </>
    );
  }

  return (
    <>
      {header}
      {siteJobs.length > 1 && (
        <select
          className="input"
          value={job.jobId}
          onChange={(e) => updateDraft((d) => ({ ...d, activeJobId: e.target.value }))}
          aria-label="Extraction"
        >
          {siteJobs.map((j) => (
            <option key={j.jobId} value={j.jobId}>
              {new Date(j.createdAt).toLocaleString()} · {j.mode === 'api' ? 'API' : 'Page'}
              {j.isTest ? ' test' : ''} · {j.status} · {j.recordsCollected} records
            </option>
          ))}
        </select>
      )}
      <Progress job={job} />
      <Data job={job} />
    </>
  );
}

function Progress({ job }: { job: ScrapeJob }) {
  const { updateDraft, tab } = useScout();
  const [error, setError] = useState<string | null>(null);
  const { limits } = job.config;
  const fraction = Math.max(job.requestsCompleted / limits.maxRequests, job.recordsCollected / limits.maxRecords);
  const percent = job.status === 'completed' ? 100 : Math.min(100, Math.round(fraction * 100));

  const command = async (type: 'job:pause' | 'job:resume' | 'job:stop' | 'job:delete') => {
    setError(null);
    if (type === 'job:delete' && !confirm('Delete this extraction and its records?')) return;
    if (type === 'job:resume') {
      const apiOrigin = job.config.api ? new URL(job.config.api.request.url).origin : tab.origin;
      if (!(await ensureHostPermission(job.source, apiOrigin).catch(() => false))) {
        setError('Permission to access the website is needed to resume.');
        return;
      }
    }
    const res = await sendBackground({ type, jobId: job.jobId });
    if (!res.ok) setError(errorMessage(res.error));
    if (type === 'job:delete') updateDraft((d) => ({ ...d, activeJobId: undefined }));
  };

  const running = job.status === 'running' || job.status === 'pending';
  return (
    <Card
      title={
        <span className="row">
          {job.isTest ? 'Test extraction' : 'Extraction'} <StatusBadge status={job.status} />
        </span>
      }
      actions={
        <>
          {running && (
            <button className="btn small" type="button" onClick={() => void command('job:pause')}>
              Pause
            </button>
          )}
          {(job.status === 'paused' || job.status === 'failed') && (
            <button className="btn small primary" type="button" onClick={() => void command('job:resume')}>
              Resume
            </button>
          )}
          {(running || job.status === 'paused') && (
            <button className="btn small danger" type="button" onClick={() => void command('job:stop')}>
              Stop
            </button>
          )}
          {!running && (
            <button className="btn small ghost" type="button" onClick={() => void command('job:delete')}>
              Delete
            </button>
          )}
        </>
      }
    >
      <div className="stack">
        <div className="small muted">
          {job.mode === 'api' ? <code>{job.config.api?.endpointTemplate}</code> : <code>{job.config.dom?.itemSelector}</code>} · started {timeAgo(job.createdAt)}
        </div>
        <div className="progress" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <div style={{ width: `${percent}%` }} />
        </div>
        <div className="stats">
          <Stat label="Records" value={job.recordsCollected} />
          <Stat label="Successful requests" value={job.requestsCompleted} />
          <Stat label="Failed requests" value={job.requestsFailed} />
          <Stat label="Duplicates skipped" value={job.duplicates} />
        </div>
        {job.stopReason && <div className={`notice ${job.status === 'failed' ? 'danger' : job.status === 'paused' ? 'warn' : ''}`}>{job.stopReason}</div>}
        {job.warnings.map((w) => (
          <div key={w} className="notice small">
            {w}
          </div>
        ))}
        {job.comparison && (
          <div className={`notice ${job.comparison.added + job.comparison.changed + job.comparison.removed > 0 ? 'info' : ''}`}>
            <strong>Scheduled run:</strong> {describeChanges(job.comparison)}
          </div>
        )}
        {error && <div className="notice danger">{error}</div>}
        <details>
          <summary>Activity log ({job.log.length})</summary>
          <div className="log" style={{ marginTop: 6 }}>
            {[...job.log].reverse().map((entry, i) => (
              <div key={i} className={entry.level}>
                {new Date(entry.at).toLocaleTimeString()} {entry.message}
              </div>
            ))}
          </div>
        </details>
      </div>
    </Card>
  );
}

type Subset = 'all' | 'filtered' | 'selected' | 'changes';

function Data({ job }: { job: ScrapeJob }) {
  const [stored, setStored] = useState<StoredRecord[]>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [options, setOptions] = useState<ExportOptions>(DEFAULT_EXPORT_OPTIONS);
  const [subset, setSubset] = useState<Subset>('all');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exported, setExported] = useState<string | null>(null);

  // Reload records as the job collects them.
  // While a job runs, reload at most every ~1s instead of after every page.
  const running = job.status === 'running';
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => void getRecords(job.jobId).then((r) => !cancelled && setStored(r)), running ? 1000 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [job.jobId, job.recordsCollected, running]);
  useEffect(() => setSelected(new Set()), [job.jobId]);

  const selections = useMemo(() => {
    const raw = stored.map((r) => r.raw);
    return options.fields === 'all' || job.config.fields.length === 0 ? defaultSelections(raw) : job.config.fields;
  }, [stored, options.fields, job.config.fields]);
  const normalised = useMemo(() => normaliseRecords(stored.map((r) => r.raw), selections), [stored, selections]);

  const filteredIndices = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = normalised.records.map((_, i) => i);
    if (!q) return all;
    return all.filter((i) => JSON.stringify(normalised.records[i]).toLowerCase().includes(q));
  }, [normalised, search]);

  const subsetRecords = useMemo(() => {
    if (subset === 'selected') return stored.filter((_, i) => selected.has(i));
    if (subset === 'filtered') return filteredIndices.map((i) => stored[i]);
    if (subset === 'changes' && job.comparison) {
      const keys = new Set([...job.comparison.addedKeys, ...job.comparison.changedKeys]);
      return stored.filter((r) => keys.has(matchKey(r.raw, job.comparison!.matchKeys)));
    }
    return stored;
  }, [subset, stored, selected, filteredIndices, job.comparison]);

  // The preview only needs the first records; the full file is built when Export is clicked.
  const exportResult = useMemo(() => {
    try {
      return { ok: true as const, value: buildExport(job, subsetRecords.slice(0, PREVIEW_RECORDS), options) };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [job, subsetRecords, options]);

  const toggle = (i: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  const setOpt = (patch: Partial<ExportOptions>) => setOptions((o) => ({ ...o, ...patch }));
  const shown = filteredIndices.slice(0, TABLE_LIMIT);

  const doExport = () => {
    setExportError(null);
    let full: ReturnType<typeof buildExport>;
    try {
      full = buildExport(job, subsetRecords, options);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
      return;
    }
    const { file } = full;
    downloadFile(file.data, file.filename, file.mime);
    setExported(`Downloaded ${file.filename} (${full.recordCount} records).`);
  };

  return (
    <>
      <Card title={`Records (${normalised.records.length})`} subtitle="Search, check and select records. Selected rows can be exported on their own.">
        <div className="stack">
          <div className="row">
            <input className="input" style={{ flex: 1 }} type="search" placeholder="Search records…" value={search} onChange={(e) => setSearch(e.target.value)} />
            {selected.size > 0 && (
              <button className="btn small ghost" type="button" onClick={() => setSelected(new Set())}>
                Clear selection ({selected.size})
              </button>
            )}
          </div>
          <RecordTable records={shown.map((i) => normalised.records[i])} indices={shown} selectable selected={selected} onToggle={toggle} />
          {filteredIndices.length > TABLE_LIMIT && (
            <div className="small faint">
              Showing the first {TABLE_LIMIT} of {filteredIndices.length} matching records. All are included in the export.
            </div>
          )}
          {normalised.warnings.length > 0 && (
            <details>
              <summary>Validation warnings ({normalised.warnings.length})</summary>
              <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {normalised.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </Card>

      <Card title="Download" subtitle="Choose a format and which records to include.">
        <div className="stack">
          <div className="grid-2">
            <label className="field">
              <span>Format</span>
              <select className="input" value={options.format} onChange={(e) => setOpt({ format: e.target.value as ExportFormat })}>
                {(Object.keys(FORMAT_FILE) as ExportFormat[]).map((f) => (
                  <option key={f} value={f}>
                    {FORMAT_FILE[f].label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Structure</span>
              <select className="input" value={options.structure} disabled={options.format !== 'json'} onChange={(e) => setOpt({ structure: e.target.value as ExportOptions['structure'] })}>
                <option value="standard">Standard (metadata + records)</option>
                <option value="records">Records only (array)</option>
              </select>
            </label>
            <label className="field">
              <span>Fields</span>
              <select className="input" value={options.fields} onChange={(e) => setOpt({ fields: e.target.value as ExportOptions['fields'] })}>
                <option value="selected">Selected fields</option>
                <option value="all">All detected fields</option>
              </select>
            </label>
            <label className="field">
              <span>Records</span>
              <select className="input" value={subset} onChange={(e) => setSubset(e.target.value as Subset)}>
                <option value="all">All records ({stored.length})</option>
                <option value="filtered">Search results ({filteredIndices.length})</option>
                <option value="selected">Selected rows ({selected.size})</option>
                {job.comparison?.previousJobId && <option value="changes">New and changed since last run ({job.comparison.added + job.comparison.changed})</option>}
              </select>
            </label>
          </div>
          <div className="row small">
            <label className="check">
              <input type="checkbox" checked={options.pretty} onChange={(e) => setOpt({ pretty: e.target.checked })} /> Pretty-print
            </label>
            <label className="check">
              <input type="checkbox" checked={options.removeDuplicates} onChange={(e) => setOpt({ removeDuplicates: e.target.checked })} /> Remove duplicates
            </label>
            <label className="check">
              <input type="checkbox" checked={options.preserveRaw} onChange={(e) => setOpt({ preserveRaw: e.target.checked })} /> Keep original values
            </label>
            <label className="check">
              <input type="checkbox" checked={options.includeSource} onChange={(e) => setOpt({ includeSource: e.target.checked })} /> Include source URL
            </label>
          </div>
          {exportResult.ok ? (
            <>
              <pre className="code">
                {typeof exportResult.value.file.data === 'string' ? exportResult.value.file.data.slice(0, 4000) : exportResult.value.json.slice(0, 4000)}
                {exportResult.value.json.length > 4000 || subsetRecords.length > PREVIEW_RECORDS ? '\n…' : ''}
              </pre>
              <div className="row">
                <span className="small muted">
                  {exportResult.value.file.filename} · {subsetRecords.length} record{subsetRecords.length === 1 ? '' : 's'}
                </span>
                <span className="spacer" />
                <PythonExport config={job.config} />
                <button className="btn primary" type="button" onClick={doExport} disabled={job.status === 'running'} title={job.status === 'running' ? 'Pause or wait for the job to finish' : ''}>
                  Export {FORMAT_FILE[options.format].label.split(' ')[0]}
                </button>
              </div>
            </>
          ) : (
            <div className="notice danger">{exportResult.error}</div>
          )}
          {exportError && <div className="notice danger">{exportError}</div>}
          {exported && <div className="notice ok">{exported}</div>}
        </div>
      </Card>

      {stored.length > 0 && <DetailWizard stored={stored} />}
    </>
  );
}
