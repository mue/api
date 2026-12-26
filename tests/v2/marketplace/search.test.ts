import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';

import app from '@/handler';

import { manifest } from '../../fixtures';
import { createEnv, serveManifest, stubFetch, stubFetchJson } from '../../helpers';

let env: ReturnType<typeof createEnv>['env'];

beforeEach(() => {
  ({ env } = createEnv());
});

afterEach(() => {
  mock.restore();
});

describe('GET /v2/marketplace/search', () => {
  const index = {
    items: [
      { name: 'text-only', search_text: 'a calm ocean' },
      { name: 'by-author', author: 'Ocean Lover' },
      { name: 'by-title', display_name: 'Ocean Waves' },
      { name: 'by-keyword', keywords: ['Ocean'] },
      { name: 'by-tag', category_tags: ['ocean'] },
      { name: 'unrelated', display_name: 'Mountains' },
    ],
  };

  it('returns 400 without a query', async () => {
    const res = await app.request('/v2/marketplace/search', {}, env);
    expect(res.status).toBe(400);
  });

  it('ranks matches by field weight and drops non-matches', async () => {
    stubFetchJson(index);
    const res = await app.request('/v2/marketplace/search?q=ocean', {}, env);
    const body = await res.json<{ data: { name: string; score: number }[]; meta: unknown }>();

    expect(body.data.map((item) => item.name)).toEqual([
      'by-title',
      'by-keyword',
      'by-tag',
      'by-author',
      'text-only',
    ]);
    expect(body.meta).toMatchObject({ query: 'ocean', total: 5, has_more: false });
  });

  it('accepts `query` as an alias and adds up scores across terms', async () => {
    stubFetchJson(index);
    const res = await app.request('/v2/marketplace/search?query=ocean%20waves', {}, env);
    const body = await res.json<{ data: { name: string; score: number }[] }>();

    expect(body.data[0]).toMatchObject({ name: 'by-title', score: 20 });
  });

  it('paginates results', async () => {
    stubFetchJson(index);
    const res = await app.request('/v2/marketplace/search?q=ocean&per_page=2&page=2', {}, env);
    const body = await res.json<{ data: { name: string }[]; meta: unknown }>();

    expect(body.data.map((item) => item.name)).toEqual(['by-tag', 'by-author']);
    expect(body.meta).toMatchObject({ page: 2, per_page: 2, total_pages: 3, has_more: true });
  });
});

describe('POST /v2/marketplace/batch', () => {
  const batch = (body: unknown) =>
    app.request(
      '/v2/marketplace/batch',
      {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
      },
      env,
    );

  it('returns 400 without ids', async () => {
    expect((await batch({})).status).toBe(400);
    expect((await batch({ ids: [] })).status).toBe(400);
  });

  it('returns 400 for more than 100 ids', async () => {
    const res = await batch({ ids: Array.from({ length: 101 }, (_, i) => `id-${i}`) });
    expect(res.status).toBe(400);
  });

  it('fetches known items, attaches their collections and reports unknown ones', async () => {
    serveManifest(env, manifest);
    const fetchSpy = stubFetch(
      mock((url: string) =>
        Promise.resolve({ json: () => Promise.resolve({ name: url.split('/').pop() }) }),
      ),
    );

    const res = await batch({ ids: ['id-coastal', 'nope'] });
    const body = await res.json<{ data: Record<string, unknown>[]; meta: unknown }>();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(body.data).toEqual([
      {
        id: 'id-coastal',
        data: {
          name: 'coastal.json',
          in_collections: [{ name: 'mue-picks', display_name: 'Mue Picks' }],
        },
      },
      { id: 'nope', error: 'Not found' },
    ]);
    expect(body.meta).toEqual({ errors: 1, found: 1, requested: 2 });
  });

  it('reports items whose data cannot be fetched', async () => {
    serveManifest(env, manifest);
    stubFetch(mock().mockRejectedValue(new Error('down')));

    const res = await batch({ ids: ['id-coastal'] });
    const body = await res.json<{ data: unknown[] }>();
    expect(body.data).toEqual([{ id: 'id-coastal', error: 'Failed to fetch' }]);
  });
});
