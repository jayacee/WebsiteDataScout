import { buildCapturedRequest, shouldCapture, classifyRequestType, type HarEntryLike } from '../../src/discovery/endpoint-detector';
import { computeGroupKey, groupRequests, displayTemplate } from '../../src/discovery/endpoint-grouper';
import { inferPagination } from '../../src/discovery/pagination-detector';
import { redactBody, redactUrl, sanitizeHeaders, REDACTED } from '../../src/discovery/redactor';
import { applyParam, extractParams } from '../../src/discovery/request-params';

function entry(url: string, opts: Partial<{ method: string; type: string; mime: string; status: number; body: string; time: string; headers: { name: string; value: string }[] }> = {}): HarEntryLike {
  return {
    startedDateTime: opts.time ?? new Date().toISOString(),
    time: 12,
    _resourceType: opts.type ?? 'fetch',
    request: { method: opts.method ?? 'GET', url, headers: opts.headers ?? [], postData: opts.body ? { mimeType: 'application/json', text: opts.body } : undefined },
    response: { status: opts.status ?? 200, statusText: 'OK', headers: [], content: { size: 100, mimeType: opts.mime ?? 'application/json' } },
  };
}

describe('endpoint detection', () => {
  it('identifies fetch, XHR and GraphQL requests', () => {
    expect(classifyRequestType(entry('https://x.com/api'))).toBe('fetch');
    expect(classifyRequestType(entry('https://x.com/api', { type: 'xhr' }))).toBe('xhr');
    expect(classifyRequestType(entry('https://x.com/graphql', { method: 'POST', body: '{"query":"{ a }"}' }))).toBe('graphql');
  });

  it('filters static resources', () => {
    expect(shouldCapture(entry('https://x.com/logo.png', { type: 'image', mime: 'image/png' }))).toBe(false);
    expect(shouldCapture(entry('https://x.com/app.css', { type: 'stylesheet', mime: 'text/css' }))).toBe(false);
    expect(shouldCapture(entry('https://x.com/font.woff2', { type: 'font', mime: 'font/woff2' }))).toBe(false);
    expect(shouldCapture(entry('https://x.com/api/products'))).toBe(true);
  });

  it('marks analytics requests as tracking', () => {
    const captured = buildCapturedRequest(entry('https://www.google-analytics.com/g/collect?v=2'), 1, '', 1000);
    expect(captured.analysis.isStaticOrTracking).toBe(true);
  });

  it('detects the method and content type, and analyses the body', () => {
    const body = JSON.stringify({ results: [{ id: 1 }, { id: 2 }, { id: 3 }] });
    const captured = buildCapturedRequest(entry('https://x.com/api/products?page=1'), 7, body, 10_000);
    expect(captured.method).toBe('GET');
    expect(captured.mimeType).toBe('application/json');
    expect(captured.responseFormat).toBe('json');
    expect(captured.analysis.confidence).toBe('high');
    expect(captured.analysis.collections[0].path).toEqual(['results']);
  });
});

describe('redaction', () => {
  it('removes credentials from URLs, headers and bodies', () => {
    expect(redactUrl('https://u:p@x.com/api?page=2&api_key=SECRET&token=abc')).toBe(`https://x.com/api?page=2&api_key=${REDACTED}&token=${REDACTED}`);
    expect(redactUrl('https://x.com/api?cursor=abc&pageToken=xyz')).toBe('https://x.com/api?cursor=abc&pageToken=xyz');
    expect(redactUrl('https://x.com/maps?key=AIzaXYZ&q=a')).toBe(`https://x.com/maps?key=${REDACTED}&q=a`);
    const headers = sanitizeHeaders([
      { name: 'Authorization', value: 'Bearer abc' },
      { name: 'Cookie', value: 'sid=1' },
      { name: 'X-CSRF-Token', value: 'x' },
      { name: 'Accept', value: 'application/json' },
    ]);
    expect(headers).toEqual([{ name: 'accept', value: 'application/json' }]);
    expect(JSON.parse(redactBody('{"query":"q","variables":{"page":2,"sessionId":"s","auth":{"password":"p"}}}', 'application/json'))).toEqual({
      query: 'q',
      variables: { page: 2, sessionId: REDACTED, auth: { password: REDACTED } },
    });
    expect(redactBody('user=a&password=b', 'application/x-www-form-urlencoded')).toBe(`user=a&password=${REDACTED}`);
  });

  it('never stores sensitive headers on captured requests', () => {
    const captured = buildCapturedRequest(
      entry('https://x.com/api?page=1', { headers: [{ name: 'authorization', value: 'Bearer secret' }, { name: 'cookie', value: 'a=b' }] }),
      1,
      '[]',
      1000,
    );
    expect(JSON.stringify(captured)).not.toContain('secret');
    expect(JSON.stringify(captured)).not.toContain('a=b');
  });
});

describe('endpoint grouping', () => {
  it('groups requests that differ only in parameter values', () => {
    const urls = [1, 2, 3, 4].map((p) => `https://x.com/api/products?page=${p}`);
    const keys = new Set(urls.map((u) => computeGroupKey('GET', u)));
    expect(keys.size).toBe(1);
    expect(displayTemplate(urls[0])).toBe('/api/products?page={page}');
    expect(displayTemplate('https://x.com/api/products?offset=0&limit=20')).toBe('/api/products?limit={limit}&offset={offset}');
    expect(displayTemplate('https://x.com/api/products/123/reviews')).toBe('/api/products/{productId}/reviews');
  });

  it('keeps different methods and body shapes apart', () => {
    expect(computeGroupKey('GET', 'https://x.com/api')).not.toBe(computeGroupKey('POST', 'https://x.com/api'));
    const a = computeGroupKey('POST', 'https://x.com/graphql', '{"operationName":"Products","variables":{"page":1}}');
    const b = computeGroupKey('POST', 'https://x.com/graphql', '{"operationName":"Products","variables":{"page":2}}');
    const c = computeGroupKey('POST', 'https://x.com/graphql', '{"operationName":"AddToCart","variables":{"id":1}}');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('builds groups with inferred pagination', () => {
    const requests = [0, 20, 40, 60].map((offset, i) =>
      buildCapturedRequest(
        entry(`https://x.com/api/items?offset=${offset}&limit=20`, { time: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString() }),
        1,
        JSON.stringify({ items: [{ id: offset + 1 }, { id: offset + 2 }] }),
        10_000,
      ),
    );
    const groups = groupRequests(requests);
    expect(groups).toHaveLength(1);
    expect(groups[0].pagination[0]).toMatchObject({ kind: 'offset', start: 0, increment: 20, end: 60, confidence: 'high' });
    expect(groups[0].variableParams).toEqual(['offset']);
  });
});

describe('pagination inference', () => {
  it('detects page increments', () => {
    const result = inferPagination([1, 2, 3, 4].map((p) => ({ url: `https://x.com/api?page=${p}` })));
    expect(result[0]).toMatchObject({ kind: 'page', type: 'numeric', start: 1, increment: 1, end: 4, confidence: 'high' });
  });

  it('detects offset increments', () => {
    const result = inferPagination([0, 20, 40, 60].map((o) => ({ url: `https://x.com/api?offset=${o}&limit=20` })));
    expect(result[0]).toMatchObject({ kind: 'offset', start: 0, increment: 20, end: 60 });
  });

  it('suggests a low-confidence page parameter from a single request', () => {
    const result = inferPagination([{ url: 'https://x.com/api?page=1&limit=10' }]);
    expect(result[0]).toMatchObject({ kind: 'page', confidence: 'low', increment: 1 });
  });

  it('does not infer a sequence from inconsistent values', () => {
    expect(inferPagination([1, 2, 5].map((p) => ({ url: `https://x.com/api?n=${p}` })))).toEqual([]);
    expect(inferPagination([1699999, 1700050, 1700123].map((t) => ({ url: `https://x.com/api?_=${t}` })))).toEqual([]);
  });

  it('treats cursors as opaque and finds where they come from', () => {
    const result = inferPagination([
      { url: 'https://x.com/api?limit=2', response: { items: [], next_cursor: 'eyJpZCI6Mn0' } },
      { url: 'https://x.com/api?limit=2&cursor=eyJpZCI6Mn0', response: { items: [], next_cursor: 'eyJpZCI6NH0' } },
      { url: 'https://x.com/api?limit=2&cursor=eyJpZCI6NH0', response: { items: [], next_cursor: null } },
    ]);
    const cursor = result.find((r) => r.kind === 'cursor');
    expect(cursor).toMatchObject({ type: 'opaque', cursorResponsePath: ['next_cursor'], confidence: 'high' });
    expect(cursor?.start).toBeUndefined();
  });

  it('never converts numeric-looking cursors into a numeric sequence', () => {
    const result = inferPagination([
      { url: 'https://x.com/api?cursor=100' },
      { url: 'https://x.com/api?cursor=200' },
      { url: 'https://x.com/api?cursor=300' },
    ]);
    expect(result.every((r) => r.type === 'opaque')).toBe(true);
  });
});

describe('request parameters', () => {
  it('reads and rewrites query, JSON body and path values', () => {
    const params = extractParams('https://x.com/api/v1/list/3?page=2', '{"variables":{"offset":40}}');
    expect(params.map((p) => `${p.ref.location}:${p.ref.name}=${p.value}`)).toEqual(['path:4=3', 'query:page=2', 'body:variables.offset=40']);
    expect(applyParam('https://x.com/api?page=2', undefined, { location: 'query', name: 'page' }, 3).url).toBe('https://x.com/api?page=3');
    expect(applyParam('https://x.com/api', '{"variables":{"offset":40}}', { location: 'body', name: 'variables.offset' }, 60).body).toBe('{"variables":{"offset":60}}');
    expect(applyParam('https://x.com/api/list/3', undefined, { location: 'path', name: '3' }, 4).url).toBe('https://x.com/api/list/4');
  });
});

describe('cursor suggestions from a single response', () => {
  it('suggests a query cursor parameter when the response holds a next cursor', () => {
    const [s] = inferPagination([{ url: 'https://x.com/api/feed', hints: [{ kind: 'cursor', path: ['next_cursor'], value: 'abc' }] }]);
    expect(s).toMatchObject({ kind: 'cursor', confidence: 'low', param: { location: 'query', name: 'cursor' }, cursorResponsePath: ['next_cursor'] });
  });

  it('uses a GraphQL variable when the body already has one', () => {
    const [s] = inferPagination([
      { url: 'https://x.com/graphql', body: '{"query":"query { a }","variables":{"first":10,"after":null}}', hints: [{ kind: 'cursor', path: ['data', 'a', 'pageInfo', 'endCursor'], value: 'Mg' }] },
    ]);
    expect(s.param).toEqual({ location: 'body', name: 'variables.after' });
  });
});
