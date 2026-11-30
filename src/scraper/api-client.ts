/**
 * Builds replayable requests from captured ones and sends them, either from the
 * website's own tab (its normal access mechanisms) or from the extension.
 */

import type { CapturedRequest } from '../types/endpoint';
import type { ReplayableRequest } from '../types/scrape-job';
import { REDACTED } from '../discovery/redactor';
import { setRawQueryParam } from '../discovery/request-params';

export interface HttpResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  text: string;
}

export type Transport = (request: ReplayableRequest, timeoutMs: number) => Promise<HttpResponse>;

export class TransportError extends Error {
  constructor(
    message: string,
    readonly kind: 'network' | 'timeout' | 'permission' | 'tab',
  ) {
    super(message);
  }
}

/** Creates a replayable request from a captured one, dropping redacted values. */
export function prepareReplayRequest(captured: CapturedRequest): { request: ReplayableRequest; warnings: string[] } {
  const warnings: string[] = [];
  let url = captured.url;
  for (const [key, value] of Array.from(new URL(url).searchParams.entries())) {
    if (value === REDACTED) {
      url = setRawQueryParam(url, key, null);
      warnings.push(`Query parameter "${key}" held a credential and was removed; the website may reject requests without it.`);
    }
  }
  let body = captured.requestBody?.text;
  if (body?.includes(REDACTED)) warnings.push('Some request body values held credentials and were removed.');
  if (body) body = body.replace(/"\[REDACTED\]"/g, 'null').replace(/=\[REDACTED\]/g, '=');
  const method = captured.method === 'POST' ? 'POST' : 'GET';
  return {
    request: {
      url,
      method,
      headers: captured.requestHeaders,
      body: method === 'POST' ? body : undefined,
      bodyMimeType: captured.requestBody?.mimeType,
    },
    warnings,
  };
}

function headersInit(request: ReplayableRequest): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const h of request.headers) headers[h.name] = h.value;
  if (request.body && request.bodyMimeType && !headers['content-type']) headers['content-type'] = request.bodyMimeType;
  return headers;
}

/** Sends requests from the extension's service worker (requires host permission). */
export const extensionTransport: Transport = async (request, timeoutMs) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(request.url, {
      method: request.method,
      headers: headersInit(request),
      body: request.method === 'POST' ? request.body : undefined,
      credentials: 'include',
      signal: controller.signal,
      cache: 'no-store',
    });
    const text = await res.text();
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
    return { status: res.status, statusText: res.statusText, headers, text };
  } catch (err) {
    if (controller.signal.aborted) throw new TransportError(`Request timed out after ${timeoutMs / 1000}s`, 'timeout');
    throw new TransportError(err instanceof Error ? err.message : String(err), 'network');
  } finally {
    clearTimeout(timer);
  }
};

type PageFetchResult = HttpResponse | { error: string; timeout?: boolean };

/** Runs inside the website tab (isolated world), so requests carry the page's own origin and cookies. */
async function pageFetch(url: string, method: string, headers: Record<string, string>, body: string | null, timeoutMs: number): Promise<PageFetchResult> {
  const attempt = async (credentials: RequestCredentials) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { method, headers, body: body ?? undefined, credentials, signal: controller.signal, cache: 'no-store' });
      const text = await res.text();
      const out: Record<string, string> = {};
      res.headers.forEach((v, k) => (out[k.toLowerCase()] = v));
      return { status: res.status, statusText: res.statusText, headers: out, text };
    } finally {
      clearTimeout(timer);
    }
  };
  const sameOrigin = new URL(url, location.href).origin === location.origin;
  try {
    return await attempt(sameOrigin ? 'same-origin' : 'include');
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return { error: `Request timed out after ${timeoutMs / 1000}s`, timeout: true };
    if (!sameOrigin) {
      try {
        return await attempt('omit');
      } catch {
        // fall through to the original error
      }
    }
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export function pageTransport(tabId: number): Transport {
  return async (request, timeoutMs) => {
    let results: chrome.scripting.InjectionResult<Awaited<PageFetchResult>>[];
    try {
      results = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'ISOLATED',
        func: pageFetch,
        args: [request.url, request.method, headersInit(request), request.method === 'POST' ? request.body ?? null : null, timeoutMs],
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/No tab with id/i.test(message)) throw new TransportError('The website tab was closed.', 'tab');
      throw new TransportError(`Cannot run requests in the website tab: ${message}`, 'permission');
    }
    const result = results[0]?.result;
    if (!result) throw new TransportError('The website tab did not return a response.', 'network');
    if ('error' in result) throw new TransportError(result.error, result.timeout ? 'timeout' : 'network');
    return result;
  };
}
