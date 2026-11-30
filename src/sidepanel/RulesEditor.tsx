/** Transformations and filters, applied to output fields at export. */

import type { FilterRule, TransformRule } from '../types/record';
import { useScout } from './context';
import { Card } from './components/ui';
import { domFieldSelections } from './draft';

const TRANSFORMS: Array<{ op: TransformRule['op']; label: string; arg?: string; arg2?: string }> = [
  { op: 'regex', label: 'Extract with regex', arg: 'pattern, e.g. (\\d+)', arg2: 'group (default 1)' },
  { op: 'replace', label: 'Find and replace', arg: 'find (text or regex)', arg2: 'replace with' },
  { op: 'split', label: 'Split into a list', arg: 'separator (default ,)' },
  { op: 'number', label: 'Convert to number' },
  { op: 'round', label: 'Round', arg: 'decimals' },
  { op: 'lowercase', label: 'Lowercase' },
  { op: 'uppercase', label: 'Uppercase' },
  { op: 'prefix', label: 'Add prefix', arg: 'text' },
  { op: 'suffix', label: 'Add suffix', arg: 'text' },
  { op: 'default', label: 'Default when empty', arg: 'value' },
];

const FILTERS: Array<{ op: FilterRule['op']; label: string; needsValue: boolean }> = [
  { op: 'contains', label: 'contains', needsValue: true },
  { op: 'notContains', label: 'does not contain', needsValue: true },
  { op: 'equals', label: 'equals', needsValue: true },
  { op: 'notEquals', label: 'does not equal', needsValue: true },
  { op: 'gt', label: 'is greater than', needsValue: true },
  { op: 'lt', label: 'is less than', needsValue: true },
  { op: 'regex', label: 'matches regex', needsValue: true },
  { op: 'notEmpty', label: 'is not empty', needsValue: false },
  { op: 'empty', label: 'is empty', needsValue: false },
];

export function RulesEditor() {
  const { draft, updateDraft } = useScout();
  const outputs = (draft.mode === 'api' ? draft.fields : domFieldSelections(draft)).map((f) => f.outputName);
  const transforms = draft.transforms ?? [];
  const filters = draft.filters ?? [];
  const setTransforms = (t: TransformRule[]) => updateDraft((d) => ({ ...d, transforms: t }));
  const setFilters = (f: FilterRule[]) => updateDraft((d) => ({ ...d, filters: f }));

  return (
    <Card
      title="Transform and filter"
      subtitle="Clean up values and keep only the records you want."
    >
      {outputs.length === 0 ? (
          <p className="small muted">Select fields first.</p>
        ) : (
          <div className="stack">
            <div className="small muted">Applied in order to the output fields when exporting.</div>
            {transforms.map((rule, i) => {
              const meta = TRANSFORMS.find((t) => t.op === rule.op)!;
              const set = (patch: Partial<TransformRule>) => setTransforms(transforms.map((r, j) => (j === i ? { ...r, ...patch } : r)));
              return (
                <div key={i} className="row">
                  <select className="input" style={{ width: 110 }} value={rule.field} onChange={(e) => set({ field: e.target.value })} aria-label="Field">
                    {outputs.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                  <select className="input" style={{ width: 150 }} value={rule.op} onChange={(e) => set({ op: e.target.value as TransformRule['op'], arg: '', arg2: '' })} aria-label="Transformation">
                    {TRANSFORMS.map((t) => (
                      <option key={t.op} value={t.op}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  {meta.arg && <input className="input mono" style={{ flex: 1, minWidth: 80 }} placeholder={meta.arg} value={rule.arg ?? ''} onChange={(e) => set({ arg: e.target.value })} />}
                  {meta.arg2 && <input className="input mono" style={{ width: 90 }} placeholder={meta.arg2} value={rule.arg2 ?? ''} onChange={(e) => set({ arg2: e.target.value })} />}
                  <button className="btn small ghost" type="button" aria-label="Remove transformation" onClick={() => setTransforms(transforms.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                </div>
              );
            })}
            <div className="row">
              <button className="btn small" type="button" onClick={() => setTransforms([...transforms, { field: outputs[0], op: 'regex', arg: '' }])}>
                Add transformation
              </button>
            </div>

            <div className="small muted" style={{ marginTop: 6 }}>
              Keep only records where…
            </div>
            {filters.map((rule, i) => {
              const meta = FILTERS.find((f) => f.op === rule.op)!;
              const set = (patch: Partial<FilterRule>) => setFilters(filters.map((r, j) => (j === i ? { ...r, ...patch } : r)));
              return (
                <div key={i} className="row">
                  <select className="input" style={{ width: 110 }} value={rule.field} onChange={(e) => set({ field: e.target.value })} aria-label="Field">
                    {outputs.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                  <select className="input" style={{ width: 150 }} value={rule.op} onChange={(e) => set({ op: e.target.value as FilterRule['op'] })} aria-label="Condition">
                    {FILTERS.map((f) => (
                      <option key={f.op} value={f.op}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  {meta.needsValue && <input className="input mono" style={{ flex: 1, minWidth: 80 }} placeholder="value" value={rule.value ?? ''} onChange={(e) => set({ value: e.target.value })} />}
                  <button className="btn small ghost" type="button" aria-label="Remove filter" onClick={() => setFilters(filters.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                </div>
              );
            })}
            <div className="row">
              <button className="btn small" type="button" onClick={() => setFilters([...filters, { field: outputs[0], op: 'contains', value: '' }])}>
                Add filter
              </button>
            </div>
          </div>
        )}
    </Card>
  );
}
