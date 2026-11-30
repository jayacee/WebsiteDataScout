/** Lists detected fields with type information; lets the user select, rename and convert them. */

import type { FieldInfo, FieldSelection, OutputType } from '../../types/record';
import { standardiseName } from '../../data/normaliser';
import { formatValue } from './ui';

interface Props {
  detected: FieldInfo[];
  selections: FieldSelection[];
  onChange: (selections: FieldSelection[]) => void;
}

const TYPE_LABEL: Record<string, string> = {
  identifier: 'identifier (kept as text)',
  currency: 'currency',
  percentage: 'percentage',
  quantity: 'quantity',
};

export function FieldTable({ detected, selections, onChange }: Props) {
  const byPath = new Map(selections.map((s) => [s.path, s]));
  const toggle = (field: FieldInfo) => {
    if (byPath.has(field.path)) onChange(selections.filter((s) => s.path !== field.path));
    else {
      // Keep detection order.
      const next = [...selections, { path: field.path, outputName: standardiseName(field.path), type: 'auto' as OutputType }];
      const order = new Map(detected.map((f, i) => [f.path, i]));
      onChange(next.sort((a, b) => (order.get(a.path) ?? 999) - (order.get(b.path) ?? 999)));
    }
  };
  const update = (path: string, patch: Partial<FieldSelection>) => onChange(selections.map((s) => (s.path === path ? { ...s, ...patch } : s)));

  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th>
              <input
                type="checkbox"
                aria-label="Select all fields"
                checked={selections.length === detected.length && detected.length > 0}
                onChange={(e) =>
                  onChange(e.target.checked ? detected.map((f) => byPath.get(f.path) ?? { path: f.path, outputName: standardiseName(f.path), type: 'auto' }) : [])
                }
              />
            </th>
            <th>Field</th>
            <th>Detected</th>
            <th>Example</th>
            <th>Export as</th>
            <th>Convert</th>
          </tr>
        </thead>
        <tbody>
          {detected.map((field) => {
            const sel = byPath.get(field.path);
            return (
              <tr key={field.path} className={sel ? 'selected' : ''}>
                <td>
                  <input type="checkbox" checked={!!sel} onChange={() => toggle(field)} aria-label={`Include ${field.path}`} />
                </td>
                <td className="mono" title={field.path}>
                  {field.path}
                  {field.coverage < 1 && <div className="faint small">in {Math.round(field.coverage * 100)}%</div>}
                </td>
                <td>
                  <span className={`badge ${field.numeric ? 'accent' : ''}`}>{TYPE_LABEL[field.type] ?? field.type}</span>
                  {(field.currency || field.unit) && <div className="faint small">{field.currency ?? field.unit}</div>}
                </td>
                <td className="mono" title={formatValue(field.examples[0], 300)}>
                  {formatValue(field.examples[0], 40)}
                </td>
                <td style={{ minWidth: 110 }}>
                  {sel && <input className="input" value={sel.outputName} onChange={(e) => update(field.path, { outputName: e.target.value })} aria-label={`Output name for ${field.path}`} />}
                </td>
                <td>
                  {sel && (
                    <select className="input" value={sel.type} onChange={(e) => update(field.path, { type: e.target.value as OutputType })} aria-label={`Conversion for ${field.path}`}>
                      <option value="auto">Auto</option>
                      <option value="string">Text</option>
                      <option value="number">Number</option>
                      <option value="boolean">Yes/No</option>
                      <option value="raw">Keep as is</option>
                    </select>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
