/**
 * Network hook that runs in the website's own JavaScript context (MAIN world), so API
 * discovery works without DevTools. It wraps `fetch` and `XMLHttpRequest`, copies each
 * response, and posts a summary to the extension's relay script.
 *
 * The wrappers must behave exactly like the originals: same return values, same errors,
 * same timing. All observation work happens after the page gets its result, and any
 * failure inside the hook is swallowed so it can never break the site.
 */

import type { HeaderPair } from '../types/endpoint';
import { HOOK_MAX_BODY, HOOK_REQUEST_HEADERS, HOOK_RESPONSE_HEADERS, type HookEntry } from '../capture/hook-protocol';

/** Content types whose bodies are read. Everything else is reported without a body. */
const TEXT_TYPES = /json|xml|text\/(plain|html|csv|xml)|javascript|graphql|x-www-form-urlencoded|csv/i;
const STREAMING_TYPES = /text\/event-stream|application\/x-ndjson-stream|multipart\/x-mixed-replace/i;

export interface HookTarget {
  fetch?: typeof fetch;
  XMLHttpRequest?: typeof XMLHttpRequest;
  location: { href: string };
}

function keepHeaders(pairs: Iterable<[string, string]>, allowed: string[]): HeaderPair[] {
  const out: HeaderPair[] = [];
  for (const [name, value] of pairs) {
    const lower = name.toLowerCase();
    if (allowed.includes(lower)) out.push({ name: lower, value: String(value).slice(0, 4000) });
  }
  return out;
}

function absoluteUrl(url: string, base: string): string {
  try {
    return new URL(url, base).href;
  } catch {
    return url;
  }
}

function bodyText(body: unknown): string | undefined {
  if (typeof body === 'string') return body.slice(0, 1_000_000);
  if (body instanceof URLSearchParams) return body.toString().slice(0, 1_000_000);
  return undefined; // FormData, Blob, streams, buffers: not read
}

/** Reads at most `max` characters of a response stream, then cancels the rest. */
async function readCapped(response: Response, max: number): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) return { text: await response.text(), truncated: false };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > max) {
      void reader.cancel().catch(() => undefined);
      return { text: text.slice(0, max), truncated: true };
    }
  }
  return { text: text + decoder.decode(), truncated: false };
}

function parseRawHeaders(raw: string): [string, string][] {
  return raw
    .trim()
    .split(/[\r\n]+/)
    .filter(Boolean)
    .map((line) => {
      const i = line.indexOf(':');
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()] as [string, string];
    });
}

/**
 * `isEnabled` gates all the work: while it returns false (the tab isn't recording) the
 * wrappers only forward the call, so pages with the hook installed run at full speed.
 */
export function installNetworkHook(target: HookTarget, post: (entry: HookEntry) => void, isEnabled: () => boolean = () => true): void {
  const report = (entry: HookEntry) => {
    try {
      post(entry);
    } catch {
      // Never let reporting affect the page.
    }
  };

  // ---------------- fetch ----------------
  const originalFetch = target.fetch;
  if (typeof originalFetch === 'function') {
    const wrapped = function (this: unknown, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      if (!isEnabled()) return Reflect.apply(originalFetch, this, arguments) as Promise<Response>;
      const started = Date.now();
      const startedDateTime = new Date(started).toISOString();
      let url = '';
      let method = 'GET';
      let headers: HeaderPair[] = [];
      let requestBody: HookEntry['requestBody'];
      try {
        const isRequest = typeof Request !== 'undefined' && input instanceof Request;
        url = absoluteUrl(isRequest ? (input as Request).url : String(input), target.location.href);
        method = String(init?.method ?? (isRequest ? (input as Request).method : 'GET')).toUpperCase();
        const h = new Headers(init?.headers ?? (isRequest ? (input as Request).headers : undefined));
        headers = keepHeaders(h.entries(), HOOK_REQUEST_HEADERS);
        const text = bodyText(init?.body);
        if (text !== undefined) requestBody = { mimeType: h.get('content-type') ?? '', text };
      } catch {
        // Fall through with whatever was collected.
      }

      const result = Reflect.apply(originalFetch, this, arguments) as Promise<Response>;
      void result.then(
        async (response) => {
          try {
            const mimeType = response.headers.get('content-type') ?? '';
            let body: string | null = null;
            let truncated = false;
            if (response.type !== 'opaque' && TEXT_TYPES.test(mimeType) && !STREAMING_TYPES.test(mimeType)) {
              const read = await readCapped(response.clone(), HOOK_MAX_BODY);
              body = read.text;
              truncated = read.truncated;
            }
            report({
              url: response.url || url,
              method,
              resourceType: 'fetch',
              requestHeaders: headers,
              requestBody,
              status: response.status,
              statusText: response.statusText,
              mimeType,
              responseHeaders: keepHeaders(response.headers.entries(), HOOK_RESPONSE_HEADERS),
              body,
              truncated,
              startedDateTime,
              durationMs: Date.now() - started,
            });
          } catch {
            // Body could not be read (e.g. already consumed or aborted): ignore.
          }
        },
        () => undefined,
      );
      return result;
    };
    target.fetch = wrapped as typeof fetch;
  }

  // ---------------- XMLHttpRequest ----------------
  const XHR = target.XMLHttpRequest;
  if (typeof XHR === 'function') {
    const proto = XHR.prototype;
    const originalOpen = proto.open;
    const originalSend = proto.send;
    const originalSetHeader = proto.setRequestHeader;
    const meta = new WeakMap<XMLHttpRequest, { method: string; url: string; headers: [string, string][]; started: number; body?: string }>();

    proto.open = function (this: XMLHttpRequest, method: string, url: string | URL) {
      if (!isEnabled()) return Reflect.apply(originalOpen, this, arguments);
      try {
        meta.set(this, { method: String(method).toUpperCase(), url: absoluteUrl(String(url), target.location.href), headers: [], started: 0 });
      } catch {
        // ignore
      }
      return Reflect.apply(originalOpen, this, arguments);
    } as typeof proto.open;

    proto.setRequestHeader = function (this: XMLHttpRequest, name: string, value: string) {
      meta.get(this)?.headers.push([name, value]);
      return originalSetHeader.call(this, name, value);
    };

    proto.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
      const m = meta.get(this);
      if (m) {
        m.started = Date.now();
        m.body = bodyText(body);
        const xhr = this;
        xhr.addEventListener('loadend', () => {
          try {
            if (!xhr.status) return;
            const responseHeaders = parseRawHeaders(xhr.getAllResponseHeaders());
            const mimeType = responseHeaders.find(([n]) => n.toLowerCase() === 'content-type')?.[1] ?? '';
            let text: string | null = null;
            if (xhr.responseType === '' || xhr.responseType === 'text') text = xhr.responseText;
            else if (xhr.responseType === 'json' && xhr.response !== null) text = JSON.stringify(xhr.response);
            else if (xhr.responseType === 'document' && xhr.responseXML?.documentElement) text = xhr.responseXML.documentElement.outerHTML;
            if (text !== null && (!TEXT_TYPES.test(mimeType) && mimeType !== '')) text = null;
            const truncated = text !== null && text.length > HOOK_MAX_BODY;
            const requestHeaders = keepHeaders(m.headers, HOOK_REQUEST_HEADERS);
            report({
              url: xhr.responseURL || m.url,
              method: m.method,
              resourceType: 'xhr',
              requestHeaders,
              requestBody: m.body !== undefined ? { mimeType: requestHeaders.find((h) => h.name === 'content-type')?.value ?? '', text: m.body } : undefined,
              status: xhr.status,
              statusText: xhr.statusText,
              mimeType,
              responseHeaders: keepHeaders(responseHeaders, HOOK_RESPONSE_HEADERS),
              body: text === null ? null : text.slice(0, HOOK_MAX_BODY),
              truncated,
              startedDateTime: new Date(m.started).toISOString(),
              durationMs: Date.now() - m.started,
            });
          } catch {
            // ignore
          }
        });
      }
      return originalSend.call(this, body);
    };
  }
}
