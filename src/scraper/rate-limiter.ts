/** Delays, back-off and Retry-After handling. Requests are always sequential. */

export const MAX_RETRY_AFTER_MS = 120_000;

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Parses a Retry-After header (seconds or HTTP date) into milliseconds, capped. */
export function parseRetryAfter(value: string | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.min(Number(trimmed) * 1000, MAX_RETRY_AFTER_MS);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.min(Math.max(date - now, 0), MAX_RETRY_AFTER_MS);
}

/** Exponential back-off: base × 2^attempt, capped. */
export function backoffDelay(attempt: number, baseMs = 1000, capMs = 60_000): number {
  return Math.min(baseMs * 2 ** attempt, capMs);
}
