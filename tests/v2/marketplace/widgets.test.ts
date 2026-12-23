import type { Database } from 'bun:sqlite';
import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';

import app from '@/handler';

import { manifest } from '../../fixtures';
import { createEnv, seed, serveManifest, stubFetch } from '../../helpers';

const widget = (name: string, overrides = {}) => ({
  ...manifest.photo_packs.mountain,
  id: `id-${name}`,
  name,
  display_name: name,
  author: 'mue',
  type: 'widgets',
  search_text: name,
  created_at: '2024-06-01T00:00:00Z',
  ...overrides,
});

const withWidgets = {
  ...manifest,
  _id_index: {
    ...manifest._id_index,
    'id-crypto': 'widgets/crypto',
    'id-clock': 'widgets/clock',
  },
  collections: {
    'mue-picks': {
      ...manifest.collections['mue-picks'],
      items: [...manifest.collections['mue-picks'].items, 'widgets/crypto'],
      item_count: 3,
    },
    'only-widgets': {
      name: 'only-widgets',
      display_name: 'Only widgets',
      items: ['widgets/clock'],
      item_count: 1,
    },
  },
  curators: { mue: [...manifest.curators.mue, 'widgets/crypto'], maker: ['widgets/clock'] },
  widgets: {
    crypto: widget('crypto', { in_collections: ['mue-picks'] }),
    clock: widget('clock', { author: 'maker', in_collections: ['only-widgets'] }),
  },
};

// the published manifest counts the items of a collection
const plain = {
  ...manifest,
  collections: { 'mue-picks': { ...manifest.collections['mue-picks'], item_count: 2 } },
};

const published = {
  'search-index.json': {
    items: [{ id: 'id-coastal', display_name: 'Crypto coast', type: 'photo_packs' }],
    widgets: [{ id: 'id-crypto', display_name: 'Crypto price', type: 'widgets' }],
  },
  'stats.json': {
    recent_items: [manifest.photo_packs.coastal],
    recent_widgets: [withWidgets.widgets.crypto],
  },
};

type Listed = { id: string; name: string; type?: string };
// oxlint-disable-next-line typescript/no-explicit-any -- answers differ by path
type Body = { data: any; meta: { total: number } };

let env: ReturnType<typeof createEnv>['env'];
let sqlite: Database;

beforeEach(() => {
  ({ env, sqlite } = createEnv());
  serveManifest(env, withWidgets);

  stubFetch(
    mock((url: string) => {
      const file = url.split('/').pop() as keyof typeof published;
      return Promise.resolve({ ok: true, json: () => Promise.resolve(published[file] ?? {}) });
    }),
  );
});

afterEach(() => {
  mock.restore();
});

const get = async (path: string) => {
  const res = await app.request(path, {}, env);
  return { status: res.status, body: (await res.json()) as Body };
};

const ids = (items: Listed[]) => items.map((item) => item.id);

describe('answers for people who can’t add widgets', () => {
  it.each([
    '/v2/marketplace/items/all',
    '/v2/marketplace/items/all?author=mue&sort=name',
    '/v2/marketplace/items/photo_packs',
    '/v2/marketplace/item/id-coastal/related',
    '/v2/marketplace/item/preset_settings/dark/related',
    '/v2/marketplace/collections',
    '/v2/marketplace/collection/mue-picks',
    '/v2/marketplace/collection/only-widgets',
    '/v2/marketplace/curators',
    '/v2/marketplace/curator/mue',
    '/v2/marketplace/curator/maker',
    '/items/all',
    '/items/widgets',
    '/item/widgets/crypto',
    '/item/photo_packs/coastal',
    '/collections',
    '/collection/mue-picks',
    '/collection/only-widgets',
  ])('GET %s is what it was before widgets', async (path) => {
    const now = await get(path);
    serveManifest(env, plain);

    // v2 knows the category even when the manifest doesn't have it yet
    expect(now).toEqual(await get(path));
  });

  it('never picks a widget at random', async () => {
    const { body } = await get('/v2/marketplace/random?count=10');
    expect(ids(body.data).sort()).toEqual(['id-coastal', 'id-dark', 'id-haiku', 'id-mountain']);
  });

  it('leaves widgets out of search, recent and the global stats', async () => {
    expect(ids((await get('/v2/marketplace/search?q=crypto')).body.data)).toEqual(['id-coastal']);
    expect(ids((await get('/v2/marketplace/recent')).body.data)).toEqual(['id-coastal']);
    expect((await get('/v2/marketplace/stats/global')).body.data).toEqual({
      recent_items: published['stats.json'].recent_items,
    });
  });

  it('leaves widgets out of trending before counting to the limit', async () => {
    seed(sqlite, 'marketplace_analytics', [
      { item_id: 'crypto', category: 'widgets', views: 90, downloads: 90 },
      { item_id: 'coastal', category: 'photo_packs', views: 1, downloads: 1 },
    ]);

    expect(ids((await get('/v2/marketplace/trending?limit=1')).body.data)).toEqual(['id-coastal']);
  });

  it('counts a view of a widget on v2 but not on v1', async () => {
    const view = (path: string) => app.request(path, { method: 'POST' }, env);

    expect((await view('/v2/marketplace/item/id-crypto/view')).status).toBe(200);
    expect((await view('/item/widgets/crypto/view')).status).toBe(404);
  });
});

describe('answers with features=widgets', () => {
  it('lists widgets with everything else', async () => {
    const { body } = await get('/v2/marketplace/items/all?features=widgets');
    expect(ids(body.data)).toContain('id-crypto');
    expect(body.meta.total).toBe(6);
  });

  it('accepts other features beside it', async () => {
    const { body } = await get('/v2/marketplace/items/all?features=other,widgets');
    expect(body.meta.total).toBe(6);
  });

  it('is ignored on v1', async () => {
    const { body } = await get('/items/all?features=widgets');
    expect(ids(body.data)).not.toContain('id-crypto');
  });

  it('has widgets in search, recent and trending', async () => {
    seed(sqlite, 'marketplace_analytics', [
      { item_id: 'crypto', category: 'widgets', views: 90, downloads: 90 },
    ]);

    for (const path of ['search?q=crypto&', 'recent?', 'trending?']) {
      const { body } = await get(`/v2/marketplace/${path}features=widgets`);
      expect(ids(body.data)).toContain('id-crypto');
    }

    const { body } = await get('/v2/marketplace/recent?features=widgets');
    expect(ids(body.data)).toEqual(['id-crypto', 'id-coastal']);
  });

  it('has widgets in collections, curators and related items', async () => {
    const collections = await get('/v2/marketplace/collections?features=widgets');
    expect(collections.body.data).toHaveLength(2);
    expect(collections.body.data[0].item_count).toBe(3);

    const collection = await get('/v2/marketplace/collection/mue-picks?features=widgets');
    expect(ids(collection.body.data.items)).toContain('id-crypto');

    const curator = await get('/v2/marketplace/curator/maker?features=widgets');
    expect(ids(curator.body.data.items)).toEqual(['id-clock']);

    const related = await get('/v2/marketplace/item/id-coastal/related?features=widgets');
    expect(ids(related.body.data.related)).toContain('id-crypto');
  });
});

describe('asking for widgets by name', () => {
  it.each([
    '/v2/marketplace/items/widgets',
    '/v2/marketplace/random/widgets?count=10',
    '/v2/marketplace/recent?category=widgets',
  ])('GET %s needs no opt in', async (path) => {
    const { status, body } = await get(path);
    expect(status).toBe(200);
    expect(ids(body.data)).toContain('id-crypto');
  });

  it('opens a widget, with others like it', async () => {
    expect((await get('/v2/marketplace/item/id-crypto')).status).toBe(200);
    expect((await get('/v2/marketplace/item/widgets/crypto')).status).toBe(200);

    const { body } = await get('/v2/marketplace/item/id-crypto/related');
    expect(ids(body.data.related)).toContain('id-clock');
  });

  it('has stats for the category', async () => {
    const { body } = await get('/v2/marketplace/stats/category/widgets');
    expect(body.data).toMatchObject({ authors: 2, category: 'widgets' });
  });

  it('is empty, not missing, before the manifest has widgets', async () => {
    serveManifest(env, manifest);

    const { status, body } = await get('/v2/marketplace/items/widgets');
    expect(status).toBe(200);
    expect(body.data).toEqual([]);

    expect((await get('/v2/marketplace/random/widgets')).body.data).toBeNull();
    expect((await get('/v2/marketplace/stats/category/widgets')).status).toBe(200);
    expect((await get('/v2/marketplace/items/all?features=widgets')).body.data).toHaveLength(4);
  });
});

describe('share.muetab.com', () => {
  it.each(['https://share.muetab.com/', 'https://share.muetab.com/any/path?with=query'])(
    'sends %s to the share page',
    async (url) => {
      const res = await app.request(url, {}, env);
      expect(res.status).toBe(302);
      expect(res.headers.get('Location')).toBe('https://muetab.com/share');
    },
  );

  it('leaves the API’s own addresses alone', async () => {
    const res = await app.request('https://api.muetab.com/v2/marketplace/items/all', {}, env);
    expect(res.status).toBe(200);
  });
});
