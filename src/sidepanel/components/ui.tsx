/** Small presentational building blocks shared by every view. */

import type { ReactNode } from 'react';
import type { Confidence } from '../../types/endpoint';
import type { JobStatus } from '../../types/scrape-job';

export function Card({ title, subtitle, actions, children }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {(title || actions) && (
        <div className="card-head">
          <div className="titles">
            {title ? <h2>{title}</h2> : null}
            {subtitle ? <p className="subtitle">{subtitle}</p> : null}
          </div>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export type IconName = 'api' | 'visual' | 'home' | 'fields' | 'run' | 'results' | 'check' | 'scout' | 'table' | 'search' | 'clock';

const ICON_PATHS: Record<IconName, ReactNode> = {
  api: (
    <>
      <path d="M8 6 3 12l5 6" />
      <path d="m16 6 5 6-5 6" />
      <path d="m13.5 4-3 16" />
    </>
  ),
  visual: (
    <>
      <path d="M4 4h6M4 4v6M20 4h-6M20 4v6M4 20h6M4 20v-6" />
      <path d="m12 12 8 3-3.5 1.5L15 20z" />
    </>
  ),
  home: <path d="m3 11 9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  fields: (
    <>
      <path d="M4 6h16M4 12h16M4 18h10" />
    </>
  ),
  run: <path d="M7 4v16l13-8z" />,
  results: (
    <>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </>
  ),
  check: <path d="m5 12 5 5L20 7" />,
  scout: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="m20 20-4.5-4.5M8 11h6" />
    </>
  ),
  table: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 10h18M9 10v10" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
};

export function Icon({ name, title }: { name: IconName; title?: string }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      {ICON_PATHS[name]}
    </svg>
  );
}

/** Big title at the top of each screen, so it's always clear where you are and what the screen is for. */
export function PageHeader({ eyebrow, title, subtitle, icon, actions }: { eyebrow?: ReactNode; title: ReactNode; subtitle?: ReactNode; icon?: IconName; actions?: ReactNode }) {
  return (
    <header className="page-header">
      {icon && (
        <span className="badge-icon">
          <Icon name={icon} />
        </span>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </header>
  );
}

/** Back / next buttons at the bottom of a step. */
export function StepFooter({ back, next }: { back?: { label: string; onClick: () => void }; next?: { label: string; onClick: () => void; disabled?: boolean; hint?: string } }) {
  return (
    <div className="step-footer">
      {back && (
        <button className="btn" type="button" onClick={back.onClick}>
          ← {back.label}
        </button>
      )}
      <span className="spacer" />
      {next?.hint && next.disabled && <span className="small faint">{next.hint}</span>}
      {next && (
        <button className="btn primary big" type="button" onClick={next.onClick} disabled={next.disabled}>
          {next.label} →
        </button>
      )}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="faint">{hint}</small>}
    </label>
  );
}

export function NumberInput({ value, onChange, min, step, placeholder }: { value: number | null; onChange: (v: number | null) => void; min?: number; step?: number; placeholder?: string }) {
  return (
    <input
      className="input"
      type="number"
      value={value ?? ''}
      min={min}
      step={step}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
    />
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="group">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="stat">
      <div className="value">{value}</div>
      <div className="label">{label}</div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children}
    </div>
  );
}

const CONFIDENCE_CLASS: Record<Confidence, string> = { high: 'ok', medium: 'warn', low: '' };

export function ConfidenceBadge({ value }: { value: Confidence }) {
  return <span className={`badge ${CONFIDENCE_CLASS[value]}`}>{value} confidence</span>;
}

const STATUS_CLASS: Record<JobStatus, string> = {
  pending: '',
  discovering: 'accent',
  ready: 'accent',
  running: 'accent',
  paused: 'warn',
  completed: 'ok',
  failed: 'danger',
  cancelled: '',
};

export function StatusBadge({ status }: { status: JobStatus }) {
  return <span className={`badge ${STATUS_CLASS[status]}`}>{status}</span>;
}

export function HttpStatus({ status }: { status: number }) {
  const cls = status >= 200 && status < 300 ? 'ok' : status >= 400 ? 'danger' : 'warn';
  return <span className={`badge ${cls}`}>{status || '—'}</span>;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatValue(value: unknown, max = 80): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function timeAgo(iso: string): string {
  const seconds = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}
