import {
  applyParam,
  classifyValue,
  clearParam,
  detectList,
  extractParams,
  isVariableSegment,
  parseValueList,
  pathParamName,
  setRawQueryParam,
} from '../../src/discovery/request-params';
import { buildCapturedRequest, type HarEntryLike } from '../../src/discovery/endpoint-detector';
import { displayTemplate, groupRequests } from '../../src/discovery/endpoint-grouper';
import { inferPagination } from '../../src/discovery/pagination-detector';
import { redactUrl, REDACTED } from '../../src/discovery/redactor';
import { buildPageRequest, initialCursorState } from '../../src/scraper/pagination-engine';
import { runApiJob, type EngineDeps } from '../../src/scraper/scraper-engine';
import { parseResponse } from '../../src/parsers/parse-response';
import { parseBackgroundRequest, validateConfig } from '../../src/data/validators';
import type { ApiPaginationConfig } from '../../src/types/scrape-job';
import type { StoredRecord } from '../../src/types/record';
import { makeJob } from '../fixtures/jobs';

describe('value classification', () => {
  it.each([
    ['123456', 'integer'],
    ['4.5', 'decimal'],
    ['3f2504e0-4f89-11d3-9a0c-0305e82c3301', 'uuid'],
    ['2026-11-03', 'date'],
    ['5f8d0d55b54764421b7156c3', 'hex'],
    ['B08N5WRWNW', 'identifier'],
    ['SKU-12345', 'identifier'],
    ['123-blue-widget', 'identifier'],
    ['red-running-shoes', 'slug'],
    ['products', 'text'],
  ])('%s → %s', (value, kind) => expect(classifyValue(value)).toBe(kind));
});

describe('path parameters', () => {
  it('recognises ID segments and leaves route words alone', () => {
    expect(isVariableSegment('123456')).toBe(true);
    expect(isVariableSegment('B08N5WRWNW')).toBe(true);
    expect(isVariableSegment('123,456')).toBe(true);
    expect(isVariableSegment('products')).toBe(false);
    expect(isVariableSegment('v2')).toBe(false);
    expect(isVariableSegment('red-shoes')).toBe(false);
  });

  it('names path parameters after the preceding segment', () => {
    const segs = '/api/v2/products/123456/reviews/9'.split('/');
    expect(pathParamName(segs, 4, 'integer', false)).toBe('productId');
    expect(pathParamName(segs, 6, 'integer', false)).toBe('reviewId');
    expect(pathParamName('/categories/1,2'.split('/'), 2, 'integer', true)).toBe('categoryIds');
    expect(pathParamName('/page/3'.split('/'), 2, 'integer', false)).toBe('page');
    expect(pathParamName('/123/456'.split('/'), 2, 'integer', false)).toBe('id');
    expect(pathParamName('/events/2026-11-03'.split('/'), 2, 'date', false)).toBe('eventDate');
  });

  it('extracts named, typed path parameters', () => {
    const params = extractParams('https://mywebsite.com/products/123456');
    expect(params).toEqual([{ ref: { location: 'path', name: '2' }, value: '123456', name: 'productId', kind: 'integer', list: undefined }]);
    expect(displayTemplate('https://mywebsite.com/products/123456')).toBe('/products/{productId}');
    expect(displayTemplate('https://x.com/users/42/orders/A1B2C3D4')).toBe('/users/{userId}/orders/{orderId}');
  });

  it('infers page numbers that live in the path', () => {
    const result = inferPagination([1, 2, 3].map((p) => ({ url: `https://x.com/catalog/page/${p}` })));
    expect(result[0]).toMatchObject({ kind: 'page', param: { location: 'path', name: '3' }, start: 1, increment: 1 });
  });
});

describe('delimited list values', () => {
  it('detects comma, pipe and semicolon lists', () => {
    expect(detectList('123,456,789')).toEqual({ delimiter: ',', items: ['123', '456', '789'], itemKind: 'integer' });
    expect(detectList('red|green')).toMatchObject({ delimiter: '|', itemKind: 'text' });
    expect(detectList('a1b2c3d4;e5f6g7h8')).toMatchObject({ delimiter: ';' });
    expect(detectList('123')).toBeUndefined();
    expect(detectList('hello, world')).toMatchObject({ items: ['hello', 'world'] });
    expect(detectList('a,,b')).toBeUndefined();
    expect(detectList('New York, NY')).toBeUndefined();
  });

  it('reports list parameters in the query, path and JSON body', () => {
    const [q] = extractParams('https://mywebsite.com/api?products=123,456,789');
    expect(q).toMatchObject({ name: 'products', kind: 'integer', list: { delimiter: ',', items: ['123', '456', '789'] } });
    const encoded = extractParams('https://x.com/api?ids=1%2C2%2C3')[0];
    expect(encoded.list?.items).toEqual(['1', '2', '3']);
    const [path] = extractParams('https://x.com/products/1,2,3');
    expect(path).toMatchObject({ name: 'productIds', list: { items: ['1', '2', '3'] } });
    const body = extractParams('https://x.com/graphql', '{"variables":{"ids":[1,2,3]}}');
    expect(body[0]).toMatchObject({ ref: { location: 'body', name: 'variables.ids' }, list: { delimiter: 'json', items: ['1', '2', '3'] } });
  });

  it('shows list parameters in templates', () => {
    expect(displayTemplate('https://mywebsite.com/api?products=123,456,789&page=1')).toBe('/api?page={page}&products={products[]}');
  });

  it('parses user-entered value lists', () => {
    expect(parseValueList('123\n456, 789|123\n\n  42 ')).toEqual(['123', '456', '789', '42']);
  });
});

describe('URL rewriting keeps list values intact', () => {
  it('writes lists with raw separators', () => {
    expect(applyParam('https://x.com/api?products=1,2&page=1', undefined, { location: 'query', name: 'products' }, ['7', '8', '9']).url).toBe(
      'https://x.com/api?products=7,8,9&page=1',
    );
    expect(applyParam('https://x.com/api?ids=1', undefined, { location: 'query', name: 'ids' }, ['a b', 'c'], '|').url).toBe('https://x.com/api?ids=a%20b|c');
    expect(applyParam('https://x.com/products/1', undefined, { location: 'path', name: '2' }, ['5', '6']).url).toBe('https://x.com/products/5,6');
  });

  it('does not re-encode other parameters when changing one', () => {
    const url = 'https://x.com/api?ids=1,2,3&page=1&q=a%20b';
    expect(applyParam(url, undefined, { location: 'query', name: 'page' }, 2).url).toBe('https://x.com/api?ids=1,2,3&page=2&q=a%20b');
    expect(clearParam(url, undefined, { location: 'query', name: 'page' }).url).toBe('https://x.com/api?ids=1,2,3&q=a%20b');
    expect(setRawQueryParam('https://x.com/api', 'new', 'v')).toBe('https://x.com/api?new=v');
  });

  it('writes JSON body arrays, keeping numbers as numbers', () => {
    const body = '{"variables":{"ids":[1,2],"names":"a,b"}}';
    expect(JSON.parse(applyParam('https://x.com/g', body, { location: 'body', name: 'variables.ids' }, ['3', '4'], 'json').body!).variables.ids).toEqual([3, 4]);
    expect(JSON.parse(applyParam('https://x.com/g', body, { location: 'body', name: 'variables.names' }, ['c', 'd'], ',').body!).variables.names).toBe('c,d');
  });

  it('redaction keeps commas in other parameters', () => {
    expect(redactUrl('https://x.com/api?ids=1,2,3&token=abc')).toBe(`https://x.com/api?ids=1,2,3&token=${REDACTED}`);
  });
});

const har = (url: string, at: number): HarEntryLike => ({
  startedDateTime: new Date(Date.UTC(2026, 10, 3, 0, 0, at)).toISOString(),
  time: 1,
  _resourceType: 'fetch',
  request: { method: 'GET', url, headers: [] },
  response: { status: 200, statusText: 'OK', headers: [], content: { size: 1, mimeType: 'application/json' } },
});
const captured = (url: string, body: unknown, at = 0) => buildCapturedRequest(har(url, at), 1, JSON.stringify(body), 100_000);

describe('grouping with path and list parameters', () => {
  it('groups detail requests by ID and suggests a list of values', () => {
    const groups = groupRequests([captured('https://x.com/api/products/101', { id: 101, name: 'A', price: 1 }, 1), captured('https://x.com/api/products/205', { id: 205, name: 'B', price: 2 }, 2)]);
    expect(groups).toHaveLength(1);
    expect(groups[0].template).toBe('/api/products/{productId}');
    expect(groups[0].params[0]).toMatchObject({ name: 'productId', kind: 'integer', varies: true, examples: ['101', '205'] });
    expect(groups[0].pagination.find((p) => p.kind === 'values')).toMatchObject({ param: { location: 'path', name: '3' }, values: ['101', '205'], batchSize: 1 });
  });

  it('finds slug path parameters by comparing requests with the same response structure', () => {
    const groups = groupRequests([
      captured('https://x.com/api/categories/books', { category: 'books', items: [{ id: 1 }, { id: 2 }] }, 1),
      captured('https://x.com/api/categories/garden-tools', { category: 'garden-tools', items: [{ id: 3 }, { id: 4 }] }, 2),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].template).toBe('/api/categories/{categorySlug}');
    expect(groups[0].pathParamIndices).toEqual([3]);
  });

  it('keeps different resources apart when their responses differ', () => {
    const groups = groupRequests([
      captured('https://x.com/api/products', { data: [{ id: 1, price: 2 }, { id: 2, price: 3 }] }, 1),
      captured('https://x.com/api/users', { data: [{ id: 1, email: 'x' }, { id: 2, email: 'y' }] }, 2),
    ]);
    expect(groups).toHaveLength(2);
  });

  it('summarises comma-separated query lists', () => {
    const groups = groupRequests([captured('https://x.com/api/batch?ids=1,2,3', { products: [{ id: 1 }, { id: 2 }] }, 1), captured('https://x.com/api/batch?ids=4,5', { products: [{ id: 4 }] }, 2)]);
    expect(groups).toHaveLength(1);
    const param = groups[0].params.find((p) => p.name === 'ids')!;
    expect(param.list).toEqual({ delimiter: ',', itemKind: 'integer', maxItems: 3, items: ['1', '2', '3', '4', '5'] });
    expect(groups[0].template).toBe('/api/batch?ids={ids[]}');
    expect(groups[0].pagination[0]).toMatchObject({ kind: 'values', batchSize: 3, delimiter: ',' });
  });
});

describe('list-of-values extraction', () => {
  const values = (o: Partial<ApiPaginationConfig>): ApiPaginationConfig => ({ type: 'values', start: 0, end: null, increment: 1, delimiter: ',', batchSize: 1, values: [], ...o });

  it('builds one request per batch', () => {
    const p = values({ param: { location: 'query', name: 'ids' }, values: ['1', '2', '3', '4', '5'], batchSize: 2 });
    const base = { url: 'https://x.com/api/batch?ids=9&page=1', method: 'GET' as const, headers: [] };
    const urls = [0, 1, 2].map((i) => buildPageRequest(base, p, { ...initialCursorState(p), nextValue: i }).url);
    expect(urls).toEqual(['https://x.com/api/batch?ids=1,2&page=1', 'https://x.com/api/batch?ids=3,4&page=1', 'https://x.com/api/batch?ids=5&page=1']);
  });

  function harness(respond: (url: string) => { status: number; body: unknown }) {
    const stored: StoredRecord[] = [];
    const urls: string[] = [];
    const deps: EngineDeps = {
      transport: async (req) => {
        urls.push(req.url);
        const r = respond(req.url);
        return { status: r.status, statusText: '', headers: { 'content-type': 'application/json' }, text: JSON.stringify(r.body) };
      },
      parse: async (f, t) => parseResponse(f, t),
      storeRecords: async (r) => void stored.push(...r),
      persist: async () => undefined,
      control: () => null,
      sleep: async () => undefined,
    };
    return { deps, stored, urls };
  }

  it('fetches each ID in the path and skips missing ones', async () => {
    const h = harness((url) => {
      const id = Number(url.split('/').pop());
      return id === 999 ? { status: 404, body: { error: 'nope' } } : { status: 200, body: { id, name: `P${id}` } };
    });
    const job = makeJob({
      url: 'https://x.com/api/products/101',
      recordPath: [],
      pagination: values({ param: { location: 'path', name: '3' }, values: ['101', '999', '103', '104'] }),
    });
    job.state = initialCursorState(job.config.api!.pagination);
    const result = await runApiJob(job, h.deps);
    expect(h.urls).toEqual(['https://x.com/api/products/101', 'https://x.com/api/products/999', 'https://x.com/api/products/103', 'https://x.com/api/products/104']);
    expect(result.status).toBe('completed');
    expect(result.recordsCollected).toBe(3);
    expect(result.requestsFailed).toBe(1);
    expect(result.stopReason).toBe('All 4 values were requested.');
    expect(result.log.some((l) => l.level === 'warn' && l.message.includes('value 999'))).toBe(true);
  });

  it('sends comma-separated batches and continues past empty results', async () => {
    const h = harness((url) => {
      const ids = new URL(url).searchParams.get('ids')!.split(',');
      return { status: 200, body: { products: ids.filter((i) => i !== '5' && i !== '6').map((id) => ({ id })) } };
    });
    const job = makeJob({
      url: 'https://x.com/api/batch?ids=1,2',
      recordPath: ['products'],
      pagination: values({ param: { location: 'query', name: 'ids' }, values: ['1', '2', '3', '4', '5', '6', '7'], batchSize: 2 }),
    });
    job.state = initialCursorState(job.config.api!.pagination);
    const result = await runApiJob(job, h.deps);
    expect(h.urls.map((u) => new URL(u).search)).toEqual(['?ids=1,2', '?ids=3,4', '?ids=5,6', '?ids=7']);
    expect(result.recordsCollected).toBe(5);
  });

  it('validates list-of-values configs', () => {
    const job = makeJob({ pagination: values({ param: { location: 'query', name: 'ids' }, values: [] }), fields: [{ path: 'id', outputName: 'id', type: 'auto' }] });
    expect(validateConfig(job.config)).toContain('Enter at least one value to request.');
    job.config.api!.pagination.values = ['1'];
    expect(validateConfig(job.config)).toEqual([]);
    expect(parseBackgroundRequest({ type: 'job:start', config: job.config, isTest: false })).not.toBeNull();
    job.config.api!.pagination.delimiter = 'json';
    expect(validateConfig(job.config)).toContain('JSON arrays can only be sent in a JSON request body.');
  });
});
