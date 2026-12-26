import type { Database } from 'bun:sqlite';
import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';

import app from '@/handler';

import { manifest } from '../../fixtures';
import { createEnv, seed, serveManifest, stubFetchJson } from '../../helpers';

let env: ReturnType<typeof createEnv>['env'];
let sqlite: Database;

beforeEach(() => {
  ({ env, sqlite } = createEnv());
  serveManifest(env, manifest);
});

afterEach(() => {
  mock.restore();
});

const post = (path: string) => app.request(path, { method: 'POST' }, env);
const rows = () =>
  sqlite.query('SELECT item_id, category, views, downloads FROM marketplace_analytics').all();

describe.each([
  ['view', 'views'],
  ['download', 'downloads'],
])('POST /v2/marketplace/item/.../%s', (action, column) => {
  it('increments the count by category and name', async () => {
    await post(`/v2/marketplace/item/photo_packs/coastal/${action}`);
    const res = await post(`/v2/marketplace/item/photo_packs/coastal/${action}`);

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ [column]: 2 });
    expect(rows()).toEqual([
      expect.objectContaining({ item_id: 'coastal', category: 'photo_packs', [column]: 2 }),
    ]);
  });

  it('resolves an item by ID to its canonical key', async () => {
    const res = await post(`/v2/marketplace/item/id-haiku/${action}`);
    expect(res.status).toBe(200);
    expect(rows()).toEqual([
      expect.objectContaining({ item_id: 'haiku', category: 'quote_packs' }),

    ]);
  });

  it('returns 404 for an unknown item and records nothing', async () => {
    const res = await post(`/v2/marketplace/item/photo_packs/missing/${action}`);

    expect(res.status).toBe(404);
    expect(rows()).toHaveLength(0);
  });

  it('returns 404 when the ID belongs to another category', async () => {
    const res = await post(`/v2/marketplace/item/quote_packs/id-coastal/${action}`);
    expect(res.status).toBe(404);
  });
});

describe('POST /item/:category/:item/view (v1)', () => {
  it('records a view', async () => {
    const res = await post('/item/photo_packs/coastal/view');
    expect(res.status).toBe(200);
    expect(rows()).toHaveLength(1);
  });
});

describe('GET /v2/marketplace/trending', () => {
  beforeEach(() => {
    seed(sqlite, 'marketplace_analytics', [
      { item_id: 'coastal', category: 'photo_packs', views: 10, downloads: 0 }, // 3
      { item_id: 'haiku', category: 'quote_packs', views: 0, downloads: 10 }, // 7
      { item_id: 'mountain', category: 'photo_packs', views: 0, downloads: 5 }, // 3.5
      { item_id: 'removed', category: 'photo_packs', views: 0, downloads: 99 },
    ]);
  });

  it('orders items by weighted score and drops items missing from the manifest', async () => {
    const res = await app.request('/v2/marketplace/trending', {}, env);
    const body = await res.json<{ data: { name: string; downloads: number }[]; meta: unknown }>();

    expect(body.data.map((item) => item.name)).toEqual(['haiku', 'mountain', 'coastal']);
    expect(body.data[0].downloads).toBe(10);
    expect(body.meta).toEqual({ total: 3 });
  });

  it('filters by category', async () => {
    const res = await app.request('/v2/marketplace/trending?category=photo_packs', {}, env);
    const body = await res.json<{ data: { name: string }[] }>();

    expect(body.data.map((item) => item.name)).toEqual(['mountain', 'coastal']);
  });

  it('rejects a non-positive limit', async () => {
    const res = await app.request('/v2/marketplace/trending?limit=0', {}, env);
    expect(res.status).toBe(400);
  });
});

describe('GET /v2/marketplace/recent', () => {
  const recent = [
    { name: 'coastal', type: 'photo_packs' },
    { name: 'haiku', type: 'quote_packs' },
    { name: 'mountain', type: 'photo_packs' },
  ];

  it('returns recent items, filtered by category and limited', async () => {
    stubFetchJson({ recent_items: recent });

    const res = await app.request('/v2/marketplace/recent?category=photo_packs&limit=1', {}, env);
    expect(await res.json()).toEqual({ data: [recent[0]], meta: { total: 2 } });
  });
});

describe('GET /v2/marketplace/stats', () => {
  it('returns the published global stats', async () => {
    stubFetchJson({ total_items: 4, recent_items: [] });

    const res = await app.request('/v2/marketplace/stats/global', {}, env);
    expect(await res.json()).toEqual({ data: { total_items: 4, recent_items: [] } });
  });

  it('summarises a category', async () => {
    const res = await app.request('/v2/marketplace/stats/category/photo_packs', {}, env);
    const body = await res.json<{ data: Record<string, unknown> }>();

    expect(body.data).toMatchObject({ authors: 2, category: 'photo_packs', languages: ['en'] });
    expect((body.data.recent_items as { name: string }[]).map((item) => item.name)).toEqual([
      'coastal',
      'mountain',
    ]);
  });

  it('returns 404 for an invalid category', async () => {
    const res = await app.request('/v2/marketplace/stats/category/collections', {}, env);

    expect(res.status).toBe(404);
  });
});
