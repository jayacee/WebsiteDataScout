/** Simple table for previewing records. */

import type { NormalisedRecord } from '../../types/record';
import { formatValue } from './ui';

interface Props {
  records: NormalisedRecord[];
  selectable?: boolean;
  selected?: Set<number>;
  onToggle?: (index: number) => void;
  indices?: number[];
}

export function RecordTable({ records, selectable, selected, onToggle, indices }: Props) {
  if (records.length === 0) return <p className="muted small">No records to show.</p>;
  const columns = Array.from(new Set(records.flatMap((r) => Object.keys(r)))).filter((c) => c !== '_raw' && c !== '_source');
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            {selectable && <th aria-label="Select" />}
            <th>#</th>
            {columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {records.map((record, i) => {
            const index = indices?.[i] ?? i;
            return (
              <tr key={index} className={selected?.has(index) ? 'selected' : ''}>
                {selectable && (
                  <td>
                    <input type="checkbox" checked={selected?.has(index) ?? false} onChange={() => onToggle?.(index)} aria-label={`Select record ${index + 1}`} />
                  </td>
                )}
                <td className="faint">{index + 1}</td>
                {columns.map((c) => {
                  const v = record[c];
                  return (
                    <td key={c} className={typeof v === 'number' ? 'num' : ''} title={formatValue(v, 500)}>
                      {v === null || v === undefined ? <span className="faint">null</span> : formatValue(v)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
