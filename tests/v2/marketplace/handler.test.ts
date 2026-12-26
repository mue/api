import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';

import app from '@/handler';

import { createEnv, stubFetch } from '../../helpers';

let mockEnv: ReturnType<typeof createEnv>['env'];

beforeEach(() => {
  ({ env: mockEnv } = createEnv());
});

afterEach(() => {
  mock.restore();
});

const validManifest = {
  _id_index: {},
  collections: {},
  preset_settings: {},
  photo_packs: {},
  quote_packs: {},
};

describe('GET /v2/marketplace/items/:category', () => {
  it('returns 404 for an unknown category', async () => {
    stubFetch(
      mock().mockResolvedValue({ ok: true, json: mock().mockResolvedValue(validManifest) }),
    );

    const res = await app.request('/v2/marketplace/items/unknown_category', {}, mockEnv);
    expect(res.status).toBe(404);
    expect(await res.json()).toHaveProperty('error');
  });

  it('returns 200 for photo_packs category', async () => {
    stubFetch(
      mock().mockResolvedValue({ ok: true, json: mock().mockResolvedValue(validManifest) }),
    );
    const res = await app.request('/v2/marketplace/items/photo_packs', {}, mockEnv);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body).toHaveProperty('data');
    expect(body).toHaveProperty('meta');
  });

  it('per_page is clamped to 100 in meta', async () => {
    stubFetch(
      mock().mockResolvedValue({ ok: true, json: mock().mockResolvedValue(validManifest) }),
    );

    const res = await app.request('/v2/marketplace/items/photo_packs?per_page=9999', {}, mockEnv);
    const body = await res.json<{ meta: { per_page: number } }>();
    expect(body.meta.per_page).toBe(100);
  });
});

describe('GET /v2/marketplace/search', () => {
  it('per_page is clamped to 100 in meta', async () => {
    const validSearchIndex = { items: [] };
    stubFetch(
      mock().mockResolvedValue({ ok: true, json: mock().mockResolvedValue(validSearchIndex) }),
    );

    const res = await app.request('/v2/marketplace/search?q=test&per_page=9999', {}, mockEnv);
    const body = await res.json<{ meta: { per_page: number } }>();
    expect(body.meta.per_page).toBe(100);
  });
});

const collectionManifest = {
  _id_index: { 'id-1': 'photo_packs/coastal' },
  collections: {
    'mue-picks': {
      display_name: 'Mue Picks',
      items: ['photo_packs/coastal'],
      in_collections: [],
    },
  },
  photo_packs: {
    coastal: {
      id: 'id-1',
      name: 'coastal',
      display_name: 'Coastal',
      in_collections: ['mue-picks'],
      author: 'mue',
    },
  },
  preset_settings: {},
  quote_packs: {},
  curators: {},
};

describe('GET /v2/marketplace/collection/:collection', () => {
  it('resolves collection items in the response', async () => {
    mockEnv.cache.get.mockImplementation((key) =>
      Promise.resolve(key === 'v2_manifest' ? collectionManifest : null),
    );

    const res = await app.request('/v2/marketplace/collection/mue-picks', {}, mockEnv);
    expect(res.status).toBe(200);

    const body = await res.json<{ data: { items: unknown[] } }>();
    expect(body.data.items[0]).toMatchObject({ name: 'coastal' });
  });

  it('does not mutate the cached manifest object', async () => {
    mockEnv.cache.get.mockImplementation((key) =>
      Promise.resolve(key === 'v2_manifest' ? collectionManifest : null),
    );

    await app.request('/v2/marketplace/collection/mue-picks', {}, mockEnv);
    expect(collectionManifest.collections['mue-picks'].items).toEqual(['photo_packs/coastal']);
  });

  it('returns 404 for unknown collection', async () => {
    mockEnv.cache.get.mockImplementation((key) =>
      Promise.resolve(key === 'v2_manifest' ? collectionManifest : null),
    );

    const res = await app.request('/v2/marketplace/collection/no-such-collection', {}, mockEnv);
    expect(res.status).toBe(404);
  });
});

const relatedManifest = {
  _id_index: {
    'id-coastal': 'photo_packs/coastal',
    'id-mountain': 'photo_packs/mountain',
    'id-haiku': 'quote_packs/haiku',
    'id-dark': 'preset_settings/dark',
  },
  collections: {},
  photo_packs: {
    coastal: {
      id: 'id-coastal',
      name: 'coastal',
      display_name: 'Coastal',
      author: 'mue',
      in_collections: [],
    },
    mountain: {
      id: 'id-mountain',
      name: 'mountain',
      display_name: 'Mountain',
      author: 'other',
      in_collections: [],
    },
  },
  quote_packs: {
    haiku: {
      id: 'id-haiku',
      name: 'haiku',
      display_name: 'Haiku',
      author: 'mue',
      in_collections: [],
    },
  },
  preset_settings: {
    dark: { id: 'id-dark', name: 'dark', display_name: 'Dark', author: 'mue', in_collections: [] },
  },
  curators: {},
};

type RelatedResponse = { data: { related: { id: string; relevance_score: number }[] } };

describe('GET /v2/marketplace/item/:category/:item/related', () => {
  it('finds related items by same author across all categories', async () => {
    mockEnv.cache.get.mockImplementation((key) =>
      Promise.resolve(key === 'v2_manifest' ? relatedManifest : null),
    );

    const res = await app.request('/v2/marketplace/item/photo_packs/coastal/related', {}, mockEnv);
    expect(res.status).toBe(200);
    const body = await res.json<RelatedResponse>();
    const relatedIds = body.data.related.map((r) => r.id);

    expect(relatedIds).toContain('id-haiku');
    expect(relatedIds).toContain('id-dark');

    const haiku = body.data.related.find((r) => r.id === 'id-haiku');
    const mountain = body.data.related.find((r) => r.id === 'id-mountain');
    expect(haiku!.relevance_score).toBeGreaterThan(mountain!.relevance_score);
  });

  it('excludes the requested item itself from related', async () => {
    mockEnv.cache.get.mockImplementation((key) =>
      Promise.resolve(key === 'v2_manifest' ? relatedManifest : null),
    );

    const res = await app.request('/v2/marketplace/item/photo_packs/coastal/related', {}, mockEnv);
    const body = await res.json<RelatedResponse>();

    const relatedIds = body.data.related.map((r) => r.id);
    expect(relatedIds).not.toContain('id-coastal');
  });

  it('returns 404 for unknown item', async () => {
    mockEnv.cache.get.mockImplementation((key) =>
      Promise.resolve(key === 'v2_manifest' ? relatedManifest : null),
    );
    const res = await app.request('/v2/marketplace/item/photo_packs/unknown/related', {}, mockEnv);
    expect(res.status).toBe(404);
  });
});

describe('random marketplace endpoints are not cached', () => {
  it.each(['/v2/marketplace/random', '/v2/marketplace/random/photo_packs'])(
    'GET %s sends Cache-Control: no-store',
    async (path) => {
      mockEnv.cache.get.mockImplementation((key: string) =>
        Promise.resolve(key === 'v2_manifest' ? relatedManifest : null),
      );

      const res = await app.request(path, {}, mockEnv);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    },
  );
});
