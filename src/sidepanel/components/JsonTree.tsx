/** Expandable tree for parsed JSON/XML. Arrays of objects can be chosen as the record collection. */

import { useState } from 'react';
import { isPlainObject } from '../../shared/paths';
import { formatValue } from './ui';

const MAX_CHILDREN = 50;

interface TreeProps {
  value: unknown;
  selectedPath: string[];
  onSelectCollection: (path: string[]) => void;
}

export function JsonTree({ value, selectedPath, onSelectCollection }: TreeProps) {
  return (
    <div className="tree" role="tree">
      <ul>
        <TreeNode name="(root)" value={value} path={[]} depth={0} selectedPath={selectedPath} onSelectCollection={onSelectCollection} />
      </ul>
    </div>
  );
}

function isOnSelectedPath(path: string[], selected: string[]): boolean {
  return path.length <= selected.length && path.every((p, i) => p === selected[i]);
}

function TreeNode({ name, value, path, depth, selectedPath, onSelectCollection }: TreeProps & { name: string; path: string[]; depth: number }) {
  const container = Array.isArray(value) || isPlainObject(value);
  const [open, setOpen] = useState(depth < 1 || isOnSelectedPath(path, selectedPath));
  const isSelected = path.join('.') === selectedPath.join('.') && path.length === selectedPath.length;
  const isCollection = Array.isArray(value) && value.some(isPlainObject);

  if (!container) {
    const cls = typeof value === 'string' ? 'str' : typeof value === 'number' ? 'num' : 'meta';
    return (
      <li role="treeitem">
        <span className="node">
          <span className="key">{name}</span>: <span className={cls}>{typeof value === 'string' ? `"${formatValue(value, 120)}"` : String(value)}</span>
        </span>
      </li>
    );
  }

  const entries: Array<[string, unknown]> = Array.isArray(value) ? value.map((v, i) => [String(i), v]) : Object.entries(value as Record<string, unknown>);
  const summary = Array.isArray(value) ? `[${value.length}]` : `{${entries.length}}`;

  return (
    <li role="treeitem" aria-expanded={open}>
      <span className="row" style={{ display: 'inline-flex', gap: 4 }}>
        <button type="button" className={`node ${isSelected ? 'collection' : ''}`} onClick={() => setOpen(!open)}>
          <span className="meta">{open ? '▾' : '▸'}</span>
          <span className="key">{name}</span>
          <span className="meta">{summary}</span>
        </button>
        {isCollection && (
          <button type="button" className="btn small ghost" onClick={() => onSelectCollection(path)} title="Extract the items of this array as records">
            {isSelected ? '✓ records' : 'use as records'}
          </button>
        )}
      </span>
      {open && (
        <ul>
          {entries.slice(0, MAX_CHILDREN).map(([k, v]) => (
            <TreeNode key={k} name={k} value={v} path={[...path, k]} depth={depth + 1} selectedPath={selectedPath} onSelectCollection={onSelectCollection} />
          ))}
          {entries.length > MAX_CHILDREN && <li className="meta">… {entries.length - MAX_CHILDREN} more</li>}
        </ul>
      )}
    </li>
  );
}
