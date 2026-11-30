/** Small helpers for addressing values inside parsed JSON structures. */

export type PathKey = string;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function getAtPath(value: unknown, path: readonly PathKey[]): unknown {
  let current: unknown = value;
  for (const key of path) {
    if (Array.isArray(current)) {
      const index = Number(key);
      if (!Number.isInteger(index)) return undefined;
      current = current[index];
    } else if (isPlainObject(current)) {
      current = current[key];
    } else {
      return undefined;
    }
  }
  return current;
}

/** Returns a copy of `value` with `newValue` written at `path`, creating objects as needed. */
export function setAtPath<T>(value: T, path: readonly PathKey[], newValue: unknown): T {
  if (path.length === 0) return newValue as T;
  const [head, ...rest] = path;
  if (Array.isArray(value)) {
    const copy = value.slice();
    copy[Number(head)] = setAtPath(copy[Number(head)], rest, newValue);
    return copy as T;
  }
  const base: Record<string, unknown> = isPlainObject(value) ? value : {};
  return { ...base, [head]: setAtPath(base[head], rest, newValue) } as T;
}

export function formatPath(path: readonly PathKey[]): string {
  return path.length === 0 ? '(root)' : path.join('.');
}

export function parsePath(text: string): PathKey[] {
  const trimmed = text.trim();
  if (!trimmed || trimmed === '(root)') return [];
  return trimmed.split('.').filter(Boolean);
}

/** Deterministic JSON serialisation with sorted object keys, for hashing and deduplication. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Fast non-cryptographic 53-bit string hash (cyrb53). */
export function hashString(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function createId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${random}`;
}
