import { buildCapturedRequest } from '../../src/discovery/endpoint-detector';
import { groupRequests } from '../../src/discovery/endpoint-grouper';
import { applyEndpoint } from '../../src/sidepanel/actions';
import { buildConfig, defaultDraft } from '../../src/sidepanel/draft';
import { parseBackgroundRequest } from '../../src/data/validators';

const capture = (url: string, method = 'GET', body?: string) =>
  buildCapturedRequest(
    {
      startedDateTime: '2026-11-03T00:00:00.000Z',
      time: 1,
      _resourceType: 'fetch',
      request: { method, url, headers: [{ name: 'cookie', value: 'sid=1' }], postData: body ? { mimeType: 'application/json', text: body } : undefined },
      response: { status: 200, statusText: 'OK', headers: [], content: { size: 0, mimeType: 'application/json' } },
    },
    3,
    JSON.stringify({ page: 1, results: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] }),
    100_000,
  );

describe('draft → extraction config', () => {
  it('produces a config the service worker accepts once pagination is confirmed', () => {
    const request = capture('https://shop.example/api/products?page=1&key=[REDACTED]');
    const [group] = groupRequests([request]);
    let draft = applyEndpoint(defaultDraft(), group, request);
    expect(draft.api.pagination).toMatchObject({ type: 'page', start: 1, increment: 1 });

    const unconfirmed = buildConfig(draft, 3, 'https://shop.example', request);
    expect(unconfirmed.config).toBeNull();
    expect(unconfirmed.errors[0]).toMatch(/confirm the pagination/);

    draft = { ...draft, api: { ...draft.api, paginationConfirmed: true } };
    const built = buildConfig(draft, 3, 'https://shop.example', request);
    expect(built.errors).toEqual([]);
    expect(built.warnings[0]).toMatch(/held a credential and was removed/);
    expect(built.config!.api!.request.url).toBe('https://shop.example/api/products?page=1');
    expect(parseBackgroundRequest({ type: 'job:start', config: built.config, isTest: true })).not.toBeNull();
  });

  it('refuses to build a config for a non-GraphQL POST', () => {
    const request = capture('https://shop.example/api/cart', 'POST', '{"item":1}');
    const [group] = groupRequests([request]);
    const draft = applyEndpoint(defaultDraft(), group, request);
    const built = buildConfig(draft, 3, 'https://shop.example', request);
    expect(built.config).toBeNull();
    expect(built.errors.join(' ')).toMatch(/only replayed when they are recognised read-only GraphQL/);
  });
});
