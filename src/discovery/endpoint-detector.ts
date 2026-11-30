/**
 * Turns raw HAR entries from the DevTools Network API into sanitised CapturedRequests,
 * and decides which requests are worth keeping.
 */

import type { CapturedRequest, HeaderPair, RequestType } from '../types/endpoint';
import { hashString } from '../shared/paths';
import { normaliseMime } from '../parsers/format-detector';
import { redactBody, redactUrl, sanitizeHeaders } from './redactor';
import { computeGroupKey } from './endpoint-grouper';
import { analyseResponse } from './response-inspector';

/** Minimal subset of a HAR entry used by the detector (matches chrome.devtools.network.Request). */
export interface HarEntryLike {
  startedDateTime: string;
  time: number;
  _resourceType?: string;
  request: {
    method: string;
    url: string;
    headers: HeaderPair[];
    postData?: { mimeType?: string; text?: string };
  };
  response: {
    status: number;
    statusText: string;
    headers: HeaderPair[];
    content: { size: number; mimeType: string };
    bodySize?: number;
  };
}

const STATIC_EXTENSIONS = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|woff2?|ttf|otf|eot|css|map|mp4|webm|mp3|wav|ogg|m4a|pdf|zip|wasm)(\?|#|$)/i;
const SCRIPT_EXTENSIONS = /\.(m?js|ts)(\?|#|$)/i;
const TRACKING_HOSTS =
  /(google-analytics\.com|googletagmanager\.com|doubleclick\.net|analytics\.|segment\.(io|com)|mixpanel\.com|hotjar\.com|facebook\.com\/tr|connect\.facebook\.net|sentry\.io|newrelic\.com|nr-data\.net|datadoghq|bugsnag|amplitude\.com|clarity\.ms|fullstory\.com|intercom|optimizely|hubspot|scorecardresearch|quantserve|adsrvr|adnxs|criteo|taboola|outbrain|stats\.|pixel\.|beacon\.|telemetry\.)/i;
const TRACKING_PATHS = /\/(collect|track|tracking|beacon|pixel|log|logs|events?|analytics|metrics|telemetry|rum|ping|heartbeat|g\/collect|j\/collect)(\/|\?|$)/i;
const STATIC_RESOURCE_TYPES = new Set(['image', 'font', 'stylesheet', 'media', 'script', 'manifest', 'texttrack', 'websocket', 'ping', 'cspviolationreport', 'preflight', 'signedexchange', 'eventsource']);

export function isStaticResource(entry: Pick<HarEntryLike, '_resourceType' | 'request' | 'response'>): boolean {
  const type = (entry._resourceType ?? '').toLowerCase();
  if (STATIC_RESOURCE_TYPES.has(type)) return true;
  const mime = normaliseMime(entry.response.content.mimeType);
  if (/^(image|font|audio|video)\//.test(mime) || mime === 'text/css' || mime.includes('javascript')) return true;
  const path = safePath(entry.request.url);
  return STATIC_EXTENSIONS.test(path) || (SCRIPT_EXTENSIONS.test(path) && type !== 'fetch' && type !== 'xhr');
}

export function isTracking(url: string): boolean {
  try {
    const u = new URL(url);
    return TRACKING_HOSTS.test(u.hostname + u.pathname) || TRACKING_PATHS.test(u.pathname);
  } catch {
    return false;
  }
}

function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

export function isGraphqlRequest(url: string, body?: string): boolean {
  if (/graphql/i.test(safePath(url))) return true;
  if (!body) return false;
  try {
    const parsed = JSON.parse(body);
    const ops = Array.isArray(parsed) ? parsed : [parsed];
    return ops.some((op) => op && typeof op === 'object' && ('query' in op || ('extensions' in op && 'operationName' in op)));
  } catch {
    return false;
  }
}

export function classifyRequestType(entry: Pick<HarEntryLike, '_resourceType' | 'request'>): RequestType {
  if (isGraphqlRequest(entry.request.url, entry.request.postData?.text)) return 'graphql';
  const type = (entry._resourceType ?? '').toLowerCase();
  if (type === 'fetch') return 'fetch';
  if (type === 'xhr') return 'xhr';
  if (type === 'document') return 'document';
  return 'other';
}

/** Whether a finished request should be captured at all. */
export function shouldCapture(entry: HarEntryLike, includeDocuments = true): boolean {
  if (!/^https?:/i.test(entry.request.url)) return false;
  if (entry.request.method === 'OPTIONS') return false;
  if (isStaticResource(entry)) return false;
  const type = (entry._resourceType ?? '').toLowerCase();
  if (type === 'document' && !includeDocuments) return false;
  return true;
}

const KEPT_RESPONSE_HEADERS = new Set(['retry-after', 'link', 'x-total-count', 'x-total', 'x-next-page', 'x-page', 'x-per-page', 'x-ratelimit-remaining', 'content-type']);

export function buildCapturedRequest(entry: HarEntryLike, tabId: number, body: string | null, maxBodyChars: number): CapturedRequest {
  const url = redactUrl(entry.request.url);
  const postText = entry.request.postData?.text;
  const postMime = entry.request.postData?.mimeType ?? '';
  const requestBody = postText ? { mimeType: postMime, text: redactBody(postText, postMime) } : undefined;
  const requestType = classifyRequestType(entry);
  const fullBody = body ?? '';
  const truncated = fullBody.length > maxBodyChars;
  const responseBody = truncated ? fullBody.slice(0, maxBodyChars) : fullBody;
  const analysis = analyseResponse({
    mimeType: entry.response.content.mimeType,
    body: fullBody,
    graphqlRequest: requestType === 'graphql',
    tracking: isTracking(entry.request.url),
  });

  return {
    id: `req-${hashString(`${entry.startedDateTime}|${entry.request.method}|${entry.request.url}|${entry.time}`)}`,
    tabId,
    url,
    method: entry.request.method.toUpperCase(),
    status: entry.response.status,
    statusText: entry.response.statusText,
    requestType,
    mimeType: normaliseMime(entry.response.content.mimeType),
    requestHeaders: sanitizeHeaders(entry.request.headers),
    requestBody,
    responseSize: Math.max(entry.response.content.size ?? 0, entry.response.bodySize ?? 0, fullBody.length),
    responseBody,
    responseTruncated: truncated,
    responseFormat: analysis.format,
    responseHeaders: entry.response.headers
      .filter((h) => KEPT_RESPONSE_HEADERS.has(h.name.toLowerCase()))
      .map((h) => ({ name: h.name.toLowerCase(), value: h.value })),
    timestamp: new Date(entry.startedDateTime).toISOString(),
    durationMs: Math.round(entry.time ?? 0),
    groupKey: computeGroupKey(entry.request.method, url, requestBody?.text),
    analysis,
  };
}
