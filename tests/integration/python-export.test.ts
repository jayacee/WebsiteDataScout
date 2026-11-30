/**
 * Runs generated Python scripts against the local test website and checks their output.
 * Skipped when Python isn't installed; page-scraping cases need beautifulsoup4.
 */

import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { generatePythonScript } from '../../src/export/python-generator';
import type { ApiPaginationConfig, ExtractionConfig } from '../../src/types/scrape-job';
import { makeJob } from '../fixtures/jobs';
// @ts-expect-error — plain JS fixture server
import { startServer } from '../fixtures/site/server.mjs';

const PYTHON = process.env.PYTHON ?? 'python';
const hasPython = spawnSync(PYTHON, ['--version']).status === 0;
const hasBs4 = hasPython && spawnSync(PYTHON, ['-c', 'import bs4']).status === 0;
// Async on purpose: the test site runs in this process, so a blocking child call would deadlock it.
// Scripts run from a fresh temp folder, so isolated mode (-I) isn't needed; it would also hide user-installed packages.
const execFileAsync = promisify(execFile);

let server: Server;
let base: string;
let dir: string;

beforeAll(async () => {
  server = await startServer(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  dir = mkdtempSync(join(tmpdir(), 'wds-py-'));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  return new Promise<void>((resolve) => server.close(() => resolve()));
});

function apiConfig(path: string, pagination: ApiPaginationConfig, recordPath: string[], extra: Partial<ExtractionConfig> = {}, format: 'json' | 'xml' = 'json'): ExtractionConfig {
  const job = makeJob({ url: `${base}${path}`, pagination, recordPath, format });
  return { ...job.config, sourceOrigin: base, limits: { ...job.config.limits, delayMs: 0 }, ...extra };
}

let counter = 0;
function writeScript(config: ExtractionConfig): string {
  const { code, filename } = generatePythonScript(config);
  const script = join(dir, `${++counter}_${filename}`);
  writeFileSync(script, code, 'utf8');
  return script;
}

async function run(config: ExtractionConfig): Promise<{ envelope: { records: Record<string, unknown>[]; configuration: { stopReason: string } }; stderr: string }> {
  const script = writeScript(config);
  const out = join(dir, `out-${counter}.json`);
  const { stderr } = await execFileAsync(PYTHON, [script, '-o', out, '--delay', '0'], { encoding: 'utf8', timeout: 60_000 });
  return { envelope: JSON.parse(readFileSync(out, 'utf8')), stderr };
}

const page = (name = 'page'): ApiPaginationConfig => ({ type: 'page', param: { location: 'query', name }, start: 1, end: null, increment: 1 });

describe.skipIf(!hasPython)('generated Python scripts', () => {
  it('are valid Python and contain no credentials', async () => {
    const config = apiConfig('/api/products?page=1&token=SECRET', page(), ['results']);
    config.api!.request.headers = [{ name: 'accept', value: 'application/json' }];
    const script = writeScript(config);
    await execFileAsync(PYTHON, ['-m', 'py_compile', script]);
    const code = readFileSync(script, 'utf8');
    expect(code).toContain('CONFIG = {');
    expect(code).toContain('HEADERS = {\n    "accept": "application/json",\n}');
    expect(code).not.toContain('SECRET');
  });

  it('page pagination with normalisation, transforms and filters', async () => {
    const config = apiConfig('/api/products?page=1&limit=10', page(), ['results'], {
      fields: [
        { path: 'id', outputName: 'id', type: 'auto' },
        { path: 'sku', outputName: 'sku', type: 'auto' },
        { path: 'priceText', outputName: 'price', type: 'auto' },
        { path: 'name', outputName: 'name', type: 'auto' },
      ],
      transforms: [{ field: 'name', op: 'uppercase' }],
      filters: [{ field: 'price', op: 'gt', value: '1100' }],
    });
    const { envelope } = await run(config);
    expect(envelope.configuration.stopReason).toMatch(/last page \(5\)/);
    expect(envelope.records[0]).toEqual({ id: '109', sku: '00009', price: 1112.5, name: 'PRODUCT I' });
    expect(envelope.records).toHaveLength(37);
  });

  it('offset pagination stops at the reported total', async () => {
    const { envelope } = await run(apiConfig('/api/items?offset=0&limit=20', { type: 'offset', param: { location: 'query', name: 'offset' }, start: 0, end: null, increment: 20 }, ['items']));
    expect(envelope.records).toHaveLength(45);
  });

  it('cursor pagination reads cursors from responses', async () => {
    const { envelope } = await run(apiConfig('/api/feed', { type: 'cursor', param: { location: 'query', name: 'cursor' }, start: 0, end: null, increment: 1, cursorResponsePath: ['next_cursor'] }, ['data']));
    expect(envelope.records).toHaveLength(45);
  });

  it('list of IDs in the path, skipping missing ones', async () => {
    const { envelope, stderr } = await run(
      apiConfig('/api/products/101', { type: 'values', param: { location: 'path', name: '3' }, start: 0, end: null, increment: 1, values: ['101', '999', '110'], batchSize: 1, delimiter: ',' }, []),
    );
    expect(envelope.records.map((r) => r.id)).toEqual(['101', '110']);
    expect(stderr).toMatch(/Skipped .*999/);
  });

  it('comma-separated batches keep raw commas', async () => {
    const ids = Array.from({ length: 25 }, (_, i) => String(101 + i));
    const { envelope } = await run(apiConfig('/api/products/batch?ids=101,102', { type: 'values', param: { location: 'query', name: 'ids' }, start: 0, end: null, increment: 1, values: ids, batchSize: 10, delimiter: ',' }, ['products']));
    expect(envelope.records).toHaveLength(25);
  });

  it('XML endpoints', async () => {
    const { envelope } = await run(apiConfig('/api/products.xml?page=1', page(), ['products', 'product'], {}, 'xml'));
    expect(envelope.records).toHaveLength(45);
    expect(envelope.records[0]).toMatchObject({ sku: '00001', id: '101' });
  });

  it('GraphQL POST with a cursor variable', async () => {
    const body = JSON.stringify({ operationName: 'Products', query: 'query Products($first: Int, $after: String) { products(first: $first, after: $after) { edges { node { id } } pageInfo { hasNextPage endCursor } } }', variables: { first: 10, after: null } });
    const config = apiConfig('/api/graphql', { type: 'cursor', param: { location: 'body', name: 'variables.after' }, start: 0, end: null, increment: 1, cursorResponsePath: ['data', 'products', 'pageInfo', 'endCursor'] }, ['data', 'products', 'edges']);
    config.api!.request = { url: `${base}/api/graphql`, method: 'POST', headers: [{ name: 'content-type', value: 'application/json' }], body, bodyMimeType: 'application/json' };
    const { envelope } = await run(config);
    expect(envelope.records).toHaveLength(45);
  });

  it('CSV output', async () => {
    const config = apiConfig('/api/products?page=1&limit=10', { type: 'none', start: 1, end: null, increment: 1 }, ['results'], { fields: [{ path: 'id', outputName: 'id', type: 'auto' }, { path: 'name', outputName: 'name', type: 'auto' }] });
    const script = writeScript(config);
    const out = join(dir, 'out.csv');
    await execFileAsync(PYTHON, [script, '-o', out, '--format', 'csv', '--delay', '0']);
    const lines = readFileSync(out, 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/);
    expect(lines[0]).toBe('id,name');
    expect(lines).toHaveLength(11);
  });

  it.skipIf(!hasBs4)('page scraping with a followed next link', async () => {
    const job = makeJob();
    const config: ExtractionConfig = {
      ...job.config,
      mode: 'dom',
      api: undefined,
      sourceOrigin: base,
      limits: { ...job.config.limits, delayMs: 0 },
      fields: [],
      dom: {
        pageUrl: `${base}/cards.html`,
        itemSelector: 'div.grid > article.product-card',
        fields: [
          { name: 'name', selector: ':scope > h3.product-title' },
          { name: 'url', selector: 'a@href' },
          { name: 'price', selector: '.product-price' },
        ],
        pagination: { type: 'next-click', nextSelector: 'a[rel~="next"]', start: 1, increment: 1, maxPages: 10, waitMs: 0 },
      },
    };
    const { envelope } = await run(config);
    expect(envelope.records).toHaveLength(45);
    expect(envelope.records[0]).toMatchObject({ name: 'Product A', url: `${base}/products/101`, price: 1012.5 });
  });
});
