/**
 * End-to-end checks of the discovery → extraction → export pipeline against the local
 * test website, using real HTTP requests (Node's fetch stands in for the browser).
 */

import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { buildCapturedRequest, type HarEntryLike } from '../../src/discovery/endpoint-detector';
import { groupRequests } from '../../src/discovery/endpoint-grouper';
import { runApiJob, type EngineDeps } from '../../src/scraper/scraper-engine';
import { prepareReplayRequest, type Transport } from '../../src/scraper/api-client';
import { parseResponse } from '../../src/parsers/parse-response';
import { paginationFromInference } from '../../src/sidepanel/actions';
import { initialCursorState } from '../../src/scraper/pagination-engine';
import { defaultSelections } from '../../src/data/normaliser';
import { buildExport, DEFAULT_EXPORT_OPTIONS } from '../../src/export/json-exporter';
import type { StoredRecord } from '../../src/types/record';
import type { CapturedRequest } from '../../src/types/endpoint';
import { makeJob } from '../fixtures/jobs';
// @ts-expect-error — plain JS fixture server
import { startServer } from '../fixtures/site/server.mjs';

let server: Server;
let base: string;

beforeAll(async () => {
  server = await startServer(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const nodeTransport: Transport = async (req) => {
  const res = await fetch(req.url, { method: req.method, headers: Object.fromEntries(req.headers.map((h) => [h.name, h.value])), body: req.body });
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => (headers[k] = v));
  return { status: res.status, statusText: res.statusText, headers, text: await res.text() };
};

/** Simulates DevTools observing a request the website made. */
async function observe(path: string, init: RequestInit = {}, at = 0): Promise<CapturedRequest> {
  const url = `${base}${path}`;
  const res = await fetch(url, init);
  const body = await res.text();
  const entry: HarEntryLike = {
    startedDateTime: new Date(Date.UTC(2026, 10, 3, 0, 0, at)).toISOString(),
    time: 5,
    _resourceType: 'fetch',
    request: {
      method: init.method ?? 'GET',
      url,
      headers: [
        { name: 'accept', value: 'application/json' },
        { name: 'authorization', value: 'Bearer super-secret-token' },
        { name: 'cookie', value: 'session=abc' },
      ],
      postData: init.body ? { mimeType: 'application/json', text: String(init.body) } : undefined,
    },
    response: { status: res.status, statusText: res.statusText, headers: [], content: { size: body.length, mimeType: res.headers.get('content-type') ?? '' } },
  };
  return buildCapturedRequest(entry, 1, body, 1_000_000);
}

function deps(stored: StoredRecord[]): EngineDeps {
  return {
    transport: nodeTransport,
    parse: async (f, t) => parseResponse(f, t),
    storeRecords: async (r) => void stored.push(...r),
    persist: async () => undefined,
    control: () => null,
    sleep: async () => undefined,
  };
}

function jobFrom(request: CapturedRequest, pagination = groupRequests([request])[0].pagination[0]) {
  const job = makeJob();
  const { request: replay } = prepareReplayRequest(request);
  job.config.api = {
    ...job.config.api!,
    request: replay,
    responseFormat: request.responseFormat,
    recordPath: request.analysis.collections[0]?.path ?? [],
    pagination: paginationFromInference(pagination),
  };
  job.state = initialCursorState(job.config.api.pagination);
  return job;
}

describe('test website pipeline', () => {
  it('discovers page pagination and extracts every product', async () => {
    const observed = [await observe('/api/products?page=1&limit=10', {}, 1), await observe('/api/products?page=2&limit=10', {}, 2), await observe('/api/products?page=3&limit=10', {}, 3)];
    const [group] = groupRequests(observed);
    expect(group.template).toBe('/api/products?limit={limit}&page={page}');
    expect(group.pagination[0]).toMatchObject({ kind: 'page', start: 1, increment: 1, confidence: 'high' });

    const stored: StoredRecord[] = [];
    const job = await runApiJob(jobFrom(observed[0], group.pagination[0]), deps(stored));
    expect(job.status).toBe('completed');
    expect(job.recordsCollected).toBe(45);
    expect(job.stopReason).toMatch(/last page \(5\)/);

    const raw = stored.map((r) => r.raw);
    const fields = defaultSelections(raw);
    job.config.fields = fields;
    const exported = JSON.parse(buildExport(job, stored, DEFAULT_EXPORT_OPTIONS).json);
    expect(exported.records).toHaveLength(45);
    expect(exported.records[0]).toMatchObject({ id: '101', sku: '00001', priceText: 1012.5, stock: 7, discount: 5 });
    expect(JSON.stringify(exported)).not.toMatch(/super-secret-token|session=abc/);
  });

  it('extracts offset pagination using the observed page size', async () => {
    const observed = await observe('/api/items?offset=0&limit=20');
    const [group] = groupRequests([observed]);
    expect(group.pagination[0]).toMatchObject({ kind: 'offset', increment: 20, confidence: 'low' });
    const stored: StoredRecord[] = [];
    const job = await runApiJob(jobFrom(observed, group.pagination[0]), deps(stored));
    expect(job.recordsCollected).toBe(45);
    expect(job.requestsCompleted).toBe(3);
  });

  it('follows cursor pagination demonstrated by two observed requests', async () => {
    const first = await observe('/api/feed', {}, 1);
    const cursor = JSON.parse(first.responseBody!).next_cursor;
    const second = await observe(`/api/feed?cursor=${cursor}`, {}, 2);
    const [group] = groupRequests([first, second]).filter((g) => g.template.includes('cursor'));
    const groups = groupRequests([first, second]);
    // The first request has no cursor parameter, so it forms its own group.
    expect(groups).toHaveLength(2);
    expect(group).toBeDefined();
    const stored: StoredRecord[] = [];
    const job = await runApiJob(
      jobFrom(second, { kind: 'cursor', param: { location: 'query', name: 'cursor' }, type: 'opaque', observations: 1, confidence: 'medium', cursorResponsePath: ['next_cursor'], explanation: '' }),
      deps(stored),
    );
    expect(job.recordsCollected).toBe(45);
    expect(job.stopReason).toMatch(/no more results|No next cursor/);
  });

  it('parses the XML endpoint into records', async () => {
    const observed = await observe('/api/products.xml?page=1');
    expect(observed.responseFormat).toBe('xml');
    expect(observed.analysis.collections[0].path).toEqual(['products', 'product']);
    const stored: StoredRecord[] = [];
    const job = await runApiJob(jobFrom(observed), deps(stored));
    expect(job.recordsCollected).toBe(45);
    expect(stored[0].raw).toMatchObject({ '@sku': '00001', id: '101' });
  });

  it('extracts nested GraphQL records with pageInfo cursors', async () => {
    const body = JSON.stringify({ operationName: 'Products', query: 'query Products($first: Int, $after: String) { products(first: $first, after: $after) { edges { node { id } } pageInfo { hasNextPage endCursor } } }', variables: { first: 10, after: null } });
    const observed = await observe('/api/graphql', { method: 'POST', body, headers: { 'content-type': 'application/json' } });
    expect(observed.requestType).toBe('graphql');
    expect(observed.analysis.collections[0].path).toEqual(['data', 'products', 'edges']);
    const job = jobFrom(observed, {
      kind: 'cursor',
      param: { location: 'body', name: 'variables.after' },
      type: 'opaque',
      observations: 1,
      confidence: 'medium',
      cursorResponsePath: ['data', 'products', 'pageInfo', 'endCursor'],
      explanation: '',
    });
    const stored: StoredRecord[] = [];
    const result = await runApiJob(job, deps(stored));
    expect(result.recordsCollected).toBe(45);
    expect(result.stopReason).toMatch(/no more results/);
  });

  it('recovers from rate limiting', async () => {
    const observed = await observe('/api/limited?page=1');
    const job = jobFrom(observed, { kind: 'page', param: { location: 'query', name: 'page' }, type: 'numeric', start: 1, increment: 1, observations: 1, confidence: 'low', explanation: '' });
    job.config.limits.maxRetries = 3;
    // The observed request itself was rate limited, so the record path is set manually.
    job.config.api!.recordPath = ['results'];
    const stored: StoredRecord[] = [];
    const result = await runApiJob(job, deps(stored));
    expect(result.recordsCollected).toBe(45);
    expect(result.requestsFailed).toBeGreaterThan(0);
  });

  it('reports error responses clearly', async () => {
    for (const [path, pattern] of [
      ['/api/private', /401/],
      ['/api/forbidden', /403/],
      ['/api/invalid-json', /Could not parse/],
      ['/api/empty', /no records/],
    ] as const) {
      const job = makeJob({ url: `${base}${path}`, pagination: { type: 'none', start: 1, end: null, increment: 1 } });
      const result = await runApiJob(job, deps([]));
      expect(result.stopReason).toMatch(pattern);
    }
  });

  it('fetches product details for a list of IDs in the URL path', async () => {
    const first = await observe('/api/products/101', {}, 1);
    const second = await observe('/api/products/102', {}, 2);
    const [group] = groupRequests([first, second]);
    expect(group.template).toBe('/api/products/{productId}');
    const suggestion = group.pagination.find((p) => p.kind === 'values')!;
    const job = jobFrom(second, { ...suggestion, values: ['101', '105', '999', '110'] });
    job.config.api!.recordPath = [];
    const stored: StoredRecord[] = [];
    const result = await runApiJob(job, deps(stored));
    expect(result.status).toBe('completed');
    expect(stored.map((r) => (r.raw as { id: number }).id)).toEqual([101, 105, 110]);
    expect(result.requestsFailed).toBe(1);
  });

  it('requests comma-separated IDs in batches', async () => {
    const observed = await observe('/api/products/batch?ids=101,102,103');
    const [group] = groupRequests([observed]);
    expect(group.template).toBe('/api/products/batch?ids={ids[]}');
    const suggestion = group.pagination.find((p) => p.kind === 'values')!;
    expect(suggestion).toMatchObject({ delimiter: ',', batchSize: 3 });
    const ids = Array.from({ length: 25 }, (_, i) => String(101 + i));
    const job = jobFrom(observed, { ...suggestion, values: ids, batchSize: 10 });
    const stored: StoredRecord[] = [];
    const result = await runApiJob(job, deps(stored));
    expect(result.requestsCompleted).toBe(3);
    expect(stored).toHaveLength(25);
  });

  it('identifies slug path parameters across requests', async () => {
    const groups = groupRequests([await observe('/api/categories/books', {}, 1), await observe('/api/categories/garden', {}, 2)]);
    expect(groups).toHaveLength(1);
    expect(groups[0].template).toBe('/api/categories/{categorySlug}');
    expect(groups[0].params[0]).toMatchObject({ kind: 'text', examples: ['books', 'garden'] });
  });
});
