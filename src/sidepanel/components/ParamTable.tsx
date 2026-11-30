/** Every parameter of an endpoint: where it is, what it looks like, and whether it's a list. */

import type { ParamSummary, ValueKind } from '../../types/endpoint';
import { formatValue } from './ui';

const KIND_LABEL: Record<ValueKind, string> = {
  integer: 'number',
  decimal: 'decimal',
  uuid: 'UUID',
  hex: 'hex ID',
  date: 'date',
  identifier: 'ID',
  slug: 'slug',
  boolean: 'yes/no',
  text: 'text',
};

const LOCATION_LABEL = { path: 'path', query: 'query', body: 'body' } as const;

export function delimiterLabel(d: string): string {
  return d === 'json' ? 'JSON array' : d === ',' ? 'comma-separated' : d === '|' ? 'pipe-separated' : 'semicolon-separated';
}

export function ParamTable({ params }: { params: ParamSummary[] }) {
  if (params.length === 0) return <p className="small muted">This endpoint has no parameters.</p>;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th>Name</th>
            <th>In</th>
            <th>Type</th>
            <th>Values seen</th>
          </tr>
        </thead>
        <tbody>
          {params.map((p) => (
            <tr key={`${p.ref.location}:${p.ref.name}`}>
              <td className="mono">{p.ref.location === 'path' ? `{${p.name}}` : p.name}</td>
              <td>
                <span className="badge">{LOCATION_LABEL[p.ref.location]}</span>
              </td>
              <td>
                {p.list ? (
                  <span className="badge accent" title={`Up to ${p.list.maxItems} values per request seen`}>
                    list of {KIND_LABEL[p.list.itemKind]} · {delimiterLabel(p.list.delimiter)}
                  </span>
                ) : (
                  <span className="badge">{KIND_LABEL[p.kind]}</span>
                )}
                {p.varies && <span className="badge warn" style={{ marginLeft: 4 }}>varies</span>}
              </td>
              <td className="mono" title={p.examples.join('\n')}>
                {formatValue(p.list ? p.list.items.join(p.list.delimiter === 'json' ? ', ' : p.list.delimiter) : p.examples.join(' · '), 60)}
                {p.distinct > 1 && <span className="faint"> ({p.distinct} distinct)</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
