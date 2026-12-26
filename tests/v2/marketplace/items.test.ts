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

describe('GET /v2/marketplace/item/:category/:item', () => {
  it('returns the full item with its collections and v2 naming', async () => {
    const fetchSpy = stubFetchJson({ name: 'Coastal', updated_at: '2024-05-01' });
    const res = await app.request('/v2/marketplace/item/photo_packs/coastal', {}, env);
    const body = await res.json<{ data: Record<string, unknown>; updated: string }>();

    expect(fetchSpy.mock.calls[0][0]).toBe(
      'https://marketplace-data.muetab.com/photo_packs/coastal.json',
    );
    expect(body.updated).toBe('2024-05-01');
    expect(body.data).toMatchObject({
      name: 'coastal',
      display_name: 'Coastal',
      in_collections: [{ name: 'mue-picks', display_name: 'Mue Picks' }],
    });
  });

  it('keeps the v1 shape on the v1 route', async () => {
    stubFetchJson({ name: 'Coastal' });
    const res = await app.request('/item/photo_packs/coastal', {}, env);
    const body = await res.json<{ data: Record<string, unknown> }>();
    expect(body.data.name).toBe('Coastal');
    expect(body.data).not.toHaveProperty('display_name');
  });

  it('returns 404 for an unknown item', async () => {
    const res = await app.request('/v2/marketplace/item/photo_packs/missing', {}, env);
    expect(res.status).toBe(404);
  });
});

describe('GET /v2/marketplace/items/:category', () => {
  type ItemsResponse = { data: Record<string, unknown>[]; meta: Record<string, unknown> };

  it('lists every category for `all`', async () => {
    const res = await app.request('/v2/marketplace/items/all', {}, env);
    const body = await res.json<ItemsResponse>();

    expect(body.data.map((item) => item.name)).toEqual(['coastal', 'haiku', 'dark', 'mountain']);
    expect(body.meta).toMatchObject({ total: 4, page: 1, per_page: 20, total_pages: 1 });
  });

  it('applies filters and sorting', async () => {
    const res = await app.request(
      '/v2/marketplace/items/all?author=mue&sort=name&order=asc',
      {},
      env,
    );

    const body = await res.json<ItemsResponse>();
    expect(body.data.map((item) => item.name)).toEqual(['haiku', 'dark', 'coastal']);
  });

  it('attaches analytics when include_analytics=true', async () => {
    seed(sqlite, 'marketplace_analytics', [
      { item_id: 'coastal', category: 'photo_packs', views: 4, downloads: 2 },
    ]);
    const res = await app.request(
      '/v2/marketplace/items/photo_packs?include_analytics=true',
      {},
      env,
    );
    const body = await res.json<ItemsResponse>();
    expect(body.data).toEqual([
      expect.objectContaining({ name: 'coastal', views: 4, downloads: 2 }),
      expect.objectContaining({ name: 'mountain', views: 0, downloads: 0 }),
    ]);
  });
});

describe('collections and curators', () => {
  it('lists collections without their item lists', async () => {
    const res = await app.request('/v2/marketplace/collections', {}, env);
    expect(await res.json()).toEqual({ data: [{ name: 'mue-picks', display_name: 'Mue Picks' }] });
  });

  it('renames display_name to name on the v1 collection route', async () => {
    const res = await app.request('/collection/mue-picks', {}, env);
    const body = await res.json<{ data: Record<string, unknown> }>();
    expect(body.data.name).toBe('Mue Picks');
    expect(body.data).not.toHaveProperty('display_name');
  });

  it('lists curators and resolves a curator’s items', async () => {
    const list = await app.request('/v2/marketplace/curators', {}, env);
    expect(await list.json()).toEqual({ data: ['mue'] });

    const res = await app.request('/v2/marketplace/curator/mue', {}, env);
    const body = await res.json<{ data: { items: { name: string; type: string }[] } }>();
    expect(body.data.items.map((item) => `${item.type}/${item.name}`)).toEqual(
      manifest.curators.mue,
    );
  });

  it('returns 404 for an unknown curator', async () => {
    const res = await app.request('/v2/marketplace/curator/nobody', {}, env);
    expect(res.status).toBe(404);
  });

  it('proxies the featured list', async () => {
    stubFetchJson({ items: ['photo_packs/coastal'] });

    const res = await app.request('/v2/marketplace/featured', {}, env);
    expect(await res.json()).toEqual({ data: { items: ['photo_packs/coastal'] } });
  });
});

describe('GET /v2/marketplace/random', () => {
  it('returns up to `count` distinct items from a category', async () => {
    const res = await app.request('/v2/marketplace/random/photo_packs?count=5', {}, env);
    const body = await res.json<{ data: { name: string }[] }>();

    expect(body.data.map((item) => item.name).sort()).toEqual(['coastal', 'mountain']);
  });

  it('returns 404 for an unknown category', async () => {
    const res = await app.request('/v2/marketplace/random/nope', {}, env);
    expect(res.status).toBe(404);
  });
});

describe('include_analytics with many items', () => {
  it('attaches analytics for categories larger than D1’s parameter limit', async () => {
    const names = Array.from({ length: 150 }, (_, i) => `pack-${i}`);
    serveManifest(env, {
      ...manifest,
      photo_packs: Object.fromEntries(
        names.map((name) => [name, { ...manifest.photo_packs.coastal, id: `id-${name}`, name }]),
      ),
    });
    seed(sqlite, 'marketplace_analytics', [
      { item_id: 'pack-149', category: 'photo_packs', views: 9, downloads: 1 },
    ]);

    const res = await app.request(
      '/v2/marketplace/items/photo_packs?include_analytics=true&per_page=100',
      {},
      env,
    );

    const body = await res.json<{ data: Record<string, unknown>[] }>();
    expect(body.data.find((item) => item.name === 'pack-149')).toMatchObject({ views: 9 });
    expect(body.data.find((item) => item.name === 'pack-0')).toMatchObject({ views: 0 });
  });
});
