import { runApiJob, type EngineDeps } from '../../src/scraper/scraper-engine';
import type { HttpResponse } from '../../src/scraper/api-client';
import { parseResponse } from '../../src/parsers/parse-response';
import type { StoredRecord } from '../../src/types/record';
import type { ScrapeJob } from '../../src/types/scrape-job';
import { makeJob } from '../fixtures/jobs';

const ok = (body: unknown, headers: Record<string, string> = {}): HttpResponse => ({ status: 200, statusText: 'OK', headers: { 'content-type': 'application/json', ...headers }, text: JSON.stringify(body) });
const status = (code: number, headers: Record<string, string> = {}): HttpResponse => ({ status: code, statusText: '', headers, text: '{}' });

function harness(respond: (url: string, body?: string) => HttpResponse) {
  const stored: StoredRecord[] = [];
  const urls: string[] = [];
  const sleeps: number[] = [];
  let signal: 'pause' | 'stop' | null = null;
  const deps: EngineDeps = {
    transport: async (req) => {
      urls.push(req.url);
      return respond(req.url, req.body);
    },
    parse: async (format, text) => parseResponse(format, text),
    storeRecords: async (r) => void stored.push(...r),
    persist: async () => undefined,
    control: () => signal,
    sleep: async (ms) => void sleeps.push(ms),
  };
  return { deps, stored, urls, sleeps, setSignal: (s: typeof signal) => (signal = s) };
}

const pageOf = (url: string) => Number(new URL(url).searchParams.get('page'));
const products = (page: number, size = 10, total = 35) =>
  Array.from({ length: Math.max(0, Math.min(size, total - (page - 1) * size)) }, (_, i) => ({ id: (page - 1) * size + i + 1 }));

describe('API extraction engine', () => {
  it('retrieves pages until the data runs out', async () => {
    const h = harness((url) => ok({ results: products(pageOf(url)) }));
    const job = await runApiJob(makeJob(), h.deps);
    expect(job.status).toBe('completed');
    expect(h.urls.map(pageOf)).toEqual([1, 2, 3, 4, 5]);
    expect(job.recordsCollected).toBe(35);
    expect(job.stopReason).toMatch(/No more records/);
  });

  it('enforces the maximum request count', async () => {
    const h = harness((url) => ok({ results: products(pageOf(url), 10, 1000) }));
    const job = await runApiJob(makeJob({ maxRequests: 3 }), h.deps);
    expect(h.urls).toHaveLength(3);
    expect(job.requestsCompleted).toBe(3);
    expect(job.stopReason).toMatch(/maximum of 3 requests/);
  });

  it('enforces the maximum record count', async () => {
    const h = harness((url) => ok({ results: products(pageOf(url), 10, 1000) }));
    const job = await runApiJob(makeJob({ maxRecords: 25 }), h.deps);
    expect(h.stored).toHaveLength(25);
    expect(job.recordsCollected).toBe(25);
  });

  it('respects the configured end value and increment', async () => {
    const h = harness(() => ok({ items: [{ a: Math.random() }] }));
    await runApiJob(
      makeJob({
        url: 'https://example.com/api/items?offset=0&limit=20',
        recordPath: ['items'],
        pagination: { type: 'offset', param: { location: 'query', name: 'offset' }, start: 0, end: 60, increment: 20 },
      }),
      h.deps,
    );
    expect(h.urls.map((u) => new URL(u).searchParams.get('offset'))).toEqual(['0', '20', '40', '60']);
  });

  it('follows cursors read from responses and stops on a repeated cursor', async () => {
    const h = harness((url) => {
      const c = new URL(url).searchParams.get('cursor');
      if (!c) return ok({ data: [{ id: 1 }], next: 'A' });
      if (c === 'A') return ok({ data: [{ id: 2 }], next: 'B' });
      return ok({ data: [{ id: 3 }], next: 'A' });
    });
    const job = await runApiJob(
      makeJob({
        url: 'https://example.com/api/feed?cursor=OLD',
        recordPath: ['data'],
        pagination: { type: 'cursor', param: { location: 'query', name: 'cursor' }, start: 0, end: null, increment: 1, cursorResponsePath: ['next'] },
      }),
      h.deps,
    );
    expect(h.urls.map((u) => new URL(u).searchParams.get('cursor'))).toEqual([null, 'A', 'B']);
    expect(job.stopReason).toMatch(/same cursor/);
    expect(job.recordsCollected).toBe(3);
  });

  it('stops when the server says there is no more data', async () => {
    const h = harness((url) => ok({ results: products(pageOf(url), 10, 1000), has_more: pageOf(url) < 2 }));
    const job = await runApiJob(makeJob(), h.deps);
    expect(h.urls).toHaveLength(2);
    expect(job.stopReason).toMatch(/no more results/);
  });

  it('detects a repeated page and stops instead of looping', async () => {
    const h = harness(() => ok({ results: [{ id: 1 }, { id: 2 }] }));
    const job = await runApiJob(makeJob({ dedupe: { mode: 'none', keys: [] } }), h.deps);
    expect(h.urls).toHaveLength(2);
    expect(job.stopReason).toMatch(/same page/);
  });

  it('skips duplicate records', async () => {
    const h = harness((url) => ok({ results: pageOf(url) === 1 ? [{ id: 1 }, { id: 2 }] : pageOf(url) === 2 ? [{ id: 2 }, { id: 3 }] : [] }));
    const job = await runApiJob(makeJob({ dedupe: { mode: 'keys', keys: ['id'] } }), h.deps);
    expect(job.recordsCollected).toBe(3);
    expect(job.duplicates).toBe(1);
  });

  it('backs off on HTTP 429 using Retry-After', async () => {
    let calls = 0;
    const h = harness((url) => (++calls === 1 ? status(429, { 'retry-after': '3' }) : ok({ results: products(pageOf(url), 10, 10) })));
    const job = await runApiJob(makeJob(), h.deps);
    expect(job.requestsFailed).toBe(1);
    expect(h.sleeps.slice(0, 6).reduce((a, b) => a + b, 0)).toBe(3000);
    expect(job.recordsCollected).toBe(10);
  });

  it('pauses with an explanation on 401 and 403', async () => {
    const unauthorised = await runApiJob(makeJob(), harness(() => status(401)).deps);
    expect(unauthorised.status).toBe('paused');
    expect(unauthorised.stopReason).toMatch(/authentication is required/);
    const forbidden = await runApiJob(makeJob(), harness(() => status(403)).deps);
    expect(forbidden.stopReason).toMatch(/access was denied/);
  });

  it('retries server errors a limited number of times', async () => {
    const h = harness(() => status(500));
    const job = await runApiJob(makeJob(), h.deps);
    expect(h.urls).toHaveLength(3); // 1 + maxRetries(2)
    expect(job.status).toBe('failed');
  });

  it('reports invalid JSON with a raw preview', async () => {
    const h = harness(() => ({ status: 200, statusText: 'OK', headers: {}, text: '{"results": [' }));
    const job = await runApiJob(makeJob(), h.deps);
    expect(job.status).toBe('failed');
    expect(job.stopReason).toMatch(/Could not parse the JSON response.*Response starts with/);
  });

  it('reports an empty response', async () => {
    const job = await runApiJob(makeJob(), harness(() => ({ status: 200, statusText: 'OK', headers: {}, text: '' })).deps);
    expect(job.stopReason).toMatch(/no data found/);
  });

  it('can be paused and resumed from persisted state', async () => {
    let persisted: ScrapeJob | null = null;
    const h = harness((url) => ok({ results: products(pageOf(url), 10, 50) }));
    h.deps.persist = async (j) => void (persisted = structuredClone(j));
    let requests = 0;
    const transport = h.deps.transport;
    h.deps.transport = async (req, t) => {
      if (++requests === 2) h.setSignal('pause');
      return transport(req, t);
    };
    const paused = await runApiJob(makeJob(), h.deps);
    expect(paused.status).toBe('paused');
    expect(paused.recordsCollected).toBe(20);
    expect(persisted).not.toBeNull();

    h.setSignal(null);
    const resumed = await runApiJob(paused, { ...h.deps, existingKeys: h.stored.map((r) => r.dedupeKey) });
    expect(resumed.status).toBe('completed');
    expect(resumed.recordsCollected).toBe(50);
    expect(new Set(h.stored.map((r) => (r.raw as { id: number }).id)).size).toBe(50);
    expect(h.urls.map(pageOf)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('stops when the user presses Stop', async () => {
    const h = harness((url) => ok({ results: products(pageOf(url), 10, 1000) }));
    h.setSignal('stop');
    const job = await runApiJob(makeJob(), h.deps);
    expect(job.status).toBe('cancelled');
    expect(h.urls).toHaveLength(0);
  });

  it('parses XML responses', async () => {
    const xml = (page: number) =>
      `<products>${products(page, 10, 15)
        .map((p) => `<product><id>${p.id}</id></product>`)
        .join('')}</products>`;
    const h = harness((url) => ({ status: 200, statusText: 'OK', headers: { 'content-type': 'application/xml' }, text: xml(pageOf(url)) }));
    const job = await runApiJob(makeJob({ format: 'xml', recordPath: ['products'] }), h.deps);
    expect(job.recordsCollected).toBe(15);
  });
});
