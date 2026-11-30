import { installNetworkHook, type HookTarget } from '../../src/content/network-hook';
import { createRateLimiter, isHookMessage } from '../../src/content/capture-relay';
import { HOOK_MAX_BODY, HOOK_SOURCE, type HookEntry } from '../../src/capture/hook-protocol';
import { parseHookEntry, processHookEntry } from '../../src/capture/hook-entry';

const flush = () => new Promise((r) => setTimeout(r, 20));

function hookWith(fetchImpl: typeof fetch, XHR?: typeof XMLHttpRequest) {
  const posted: HookEntry[] = [];
  const target: HookTarget = { fetch: fetchImpl, XMLHttpRequest: XHR, location: { href: 'https://shop.example/catalog' } };
  installNetworkHook(target, (e) => posted.push(e));
  return { target, posted };
}

const jsonResponse = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'set-cookie': 'sid=1' }, ...init });

describe('in-page fetch hook', () => {
  it('reports requests and leaves the response untouched for the page', async () => {
    const original = jsonResponse({ results: [{ id: 1 }] });
    const { target, posted } = hookWith(async () => original);
    const res = await target.fetch!('/api/products?page=1', { headers: { Authorization: 'Bearer secret', Accept: 'application/json' } });
    expect(res).toBe(original);
    expect(await res.json()).toEqual({ results: [{ id: 1 }] }); // the page can still read its body
    await flush();
    expect(posted).toHaveLength(1);
    const entry = posted[0];
    expect(entry).toMatchObject({ url: 'https://shop.example/api/products?page=1', method: 'GET', resourceType: 'fetch', status: 200, mimeType: 'application/json', truncated: false });
    expect(JSON.parse(entry.body!)).toEqual({ results: [{ id: 1 }] });
    expect(entry.requestHeaders).toEqual([{ name: 'accept', value: 'application/json' }]);
    expect(JSON.stringify(entry)).not.toMatch(/secret|sid=1/);
  });

  it('captures POST bodies', async () => {
    const { target, posted } = hookWith(async () => jsonResponse({ data: {} }));
    await target.fetch!('https://shop.example/graphql', { method: 'post', body: '{"query":"{ a }"}', headers: { 'content-type': 'application/json' } });
    await flush();
    expect(posted[0]).toMatchObject({ method: 'POST', requestBody: { mimeType: 'application/json', text: '{"query":"{ a }"}' } });
  });

  it('passes errors through unchanged and reports nothing', async () => {
    const error = new TypeError('Failed to fetch');
    const { target, posted } = hookWith(async () => {
      throw error;
    });
    await expect(target.fetch!('/x')).rejects.toBe(error);
    await flush();
    expect(posted).toHaveLength(0);
  });

  it('does not read binary or streaming bodies', async () => {
    const { target, posted } = hookWith(async (input) =>
      String(input).includes('img') ? new Response('PNG', { headers: { 'content-type': 'image/png' } }) : new Response('data: 1\n\n', { headers: { 'content-type': 'text/event-stream' } }),
    );
    await target.fetch!('/img.png');
    await target.fetch!('/events');
    await flush();
    expect(posted.map((p) => p.body)).toEqual([null, null]);
  });

  it('truncates very large bodies', async () => {
    const big = 'x'.repeat(HOOK_MAX_BODY + 1000);
    const { target, posted } = hookWith(async () => new Response(big, { headers: { 'content-type': 'text/plain' } }));
    const res = await target.fetch!('/big');
    expect((await res.text()).length).toBe(big.length);
    await flush();
    await flush();
    expect(posted[0].truncated).toBe(true);
    expect(posted[0].body!.length).toBe(HOOK_MAX_BODY);
  });
});

describe('in-page XHR hook', () => {
  class FakeXHR {
    status = 0;
    statusText = '';
    responseType = '';
    responseText = '';
    response: unknown = null;
    responseURL = '';
    responseXML = null;
    sentBody: unknown;
    private listeners: Record<string, Array<() => void>> = {};
    open(_method: string, _url: string) {}
    setRequestHeader(_n: string, _v: string) {}
    send(body?: unknown) {
      this.sentBody = body;
      setTimeout(() => {
        this.status = 200;
        this.statusText = 'OK';
        this.responseText = '<items><item>1</item><item>2</item></items>';
        this.listeners.loadend?.forEach((f) => f());
      });
    }
    getAllResponseHeaders() {
      return 'Content-Type: application/xml\r\nSet-Cookie: s=1\r\n';
    }
    addEventListener(type: string, fn: () => void) {
      (this.listeners[type] ??= []).push(fn);
    }
  }

  it('reports XHR requests and still sends them', async () => {
    const { target, posted } = hookWith(async () => jsonResponse({}), FakeXHR as unknown as typeof XMLHttpRequest);
    const xhr = new target.XMLHttpRequest!() as unknown as FakeXHR;
    xhr.open('get', '/api/items.xml');
    xhr.setRequestHeader('Authorization', 'Bearer abc');
    xhr.setRequestHeader('Accept', 'application/xml');
    xhr.send('q=1');
    await flush();
    expect(xhr.sentBody).toBe('q=1');
    expect(posted[0]).toMatchObject({
      url: 'https://shop.example/api/items.xml',
      method: 'GET',
      resourceType: 'xhr',
      mimeType: 'application/xml',
      body: '<items><item>1</item><item>2</item></items>',
      requestHeaders: [{ name: 'accept', value: 'application/xml' }],
      responseHeaders: [{ name: 'content-type', value: 'application/xml' }],
    });
  });
});

describe('relay', () => {
  it('accepts only well-formed hook messages', () => {
    expect(isHookMessage({ source: HOOK_SOURCE, entry: { url: 'https://a.b/x', body: null } })).toBe(true);
    expect(isHookMessage({ source: 'other', entry: { url: 'x', body: null } })).toBe(false);
    expect(isHookMessage({ source: HOOK_SOURCE, entry: { url: 5, body: null } })).toBe(false);
    expect(isHookMessage({ source: HOOK_SOURCE, entry: { url: 'x', body: 'y'.repeat(HOOK_MAX_BODY + 1) } })).toBe(false);
    expect(isHookMessage('hello')).toBe(false);
  });

  it('limits the message rate', () => {
    let t = 0;
    const allow = createRateLimiter(3, () => t);
    expect([allow(), allow(), allow(), allow()]).toEqual([true, true, true, false]);
    t = 1000;
    expect(allow()).toBe(true);
  });
});

describe('hook entries → captured requests', () => {
  const entry = (o: Partial<HookEntry> = {}): HookEntry => ({
    url: 'https://shop.example/api/products?page=1&token=abc',
    method: 'GET',
    resourceType: 'fetch',
    requestHeaders: [],
    status: 200,
    statusText: 'OK',
    mimeType: 'application/json',
    responseHeaders: [],
    body: JSON.stringify({ results: [{ id: 1 }, { id: 2 }] }),
    truncated: false,
    startedDateTime: '2026-11-03T00:00:00.000Z',
    durationMs: 12,
    ...o,
  });

  it('runs the normal discovery pipeline (redaction, analysis)', () => {
    const captured = processHookEntry(entry(), 4, 100_000)!;
    expect(captured.tabId).toBe(4);
    expect(captured.url).toBe('https://shop.example/api/products?page=1&token=[REDACTED]');
    expect(captured.requestType).toBe('fetch');
    expect(captured.analysis.collections[0].path).toEqual(['results']);
  });

  it('analyses XML (DOMParser available in the offscreen document)', () => {
    const captured = processHookEntry(entry({ mimeType: 'application/xml', body: '<items><item><id>1</id></item><item><id>2</id></item></items>' }), 1, 100_000)!;
    expect(captured.responseFormat).toBe('xml');
    expect(captured.analysis.dataDetected).toBe(true);
  });

  it('skips static resources, failed requests and marks truncation', () => {
    expect(processHookEntry(entry({ url: 'https://shop.example/logo.png', mimeType: 'image/png', body: null }), 1, 1000)).toBeNull();
    expect(processHookEntry(entry({ status: 0 }), 1, 1000)).toBeNull();
    expect(processHookEntry(entry({ truncated: true }), 1, 100_000)!.responseTruncated).toBe(true);
  });

  it('rejects malformed or oversized entries from the page', () => {
    expect(parseHookEntry(entry())).not.toBeNull();
    expect(parseHookEntry({ ...entry(), url: 'javascript:alert(1)' })).toBeNull();
    expect(parseHookEntry({ ...entry(), status: 'ok' })).toBeNull();
    expect(parseHookEntry({ ...entry(), requestHeaders: Array.from({ length: 51 }, () => ({ name: 'a', value: 'b' })) })).toBeNull();
    expect(parseHookEntry(null)).toBeNull();
  });
});

describe('idle hook', () => {
  it('only forwards calls while the tab is not recording', async () => {
    let enabled = false;
    const posted: HookEntry[] = [];
    const response = jsonResponse({ a: 1 });
    const target: HookTarget = { fetch: async () => response, location: { href: 'https://shop.example/' } };
    installNetworkHook(target, (e) => posted.push(e), () => enabled);
    expect(await target.fetch!('/api/a')).toBe(response);
    await flush();
    expect(posted).toHaveLength(0);
    enabled = true;
    await target.fetch!('/api/b');
    await flush();
    expect(posted.map((p) => p.url)).toEqual(['https://shop.example/api/b']);
  });
});
