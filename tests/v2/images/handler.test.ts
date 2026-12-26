import type { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';

import app from '@/handler';

import { createEnv, seed, stubFetch } from '../../helpers';

let mockEnv: ReturnType<typeof createEnv>['env'];
let sqlite: Database;

beforeEach(() => {
  ({ env: mockEnv, sqlite } = createEnv());
});

afterEach(() => {
  mock.restore();
});

describe('GET /v2/images/random: validation', () => {
  it('returns 400 for an invalid quality value', async () => {
    const res = await app.request('/v2/images/random?quality=invalid', {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });
});

describe('GET /v2/images/random: location parsing', () => {
  const baseRow = {
    blur_hash: 'abc123',
    camera: 'Canon EOS R5',
    category: 'nature',
    colour: '#123456',
    id: 'test-id',
    version: 1,
    photographer: 'Test Photographer',
    pun: 1,
  };

  it('parses JSON locationData into numeric latitude and longitude', async () => {
    mockEnv.cache.get.mockResolvedValueOnce([{ name: 'nature', count: 5 }]);
    seed(sqlite, 'images', [
      {
        ...baseRow,
        location_data: '{"latitude":53.739569,"longitude":-0.331025}',
        location_name: 'Hull, UK',
      },
    ]);

    const res = await app.request('/v2/images/random', {}, mockEnv);
    expect(res.status).toBe(200);

    const body = await res.json<{ location: Record<string, unknown> }>();
    expect(body.location.latitude).toBe(53.739569);
    expect(body.location.longitude).toBe(-0.331025);
    expect(body.location.name).toBe('Hull, UK');
  });

  it('parses "lat,lng" locationData into numeric latitude and longitude', async () => {
    mockEnv.cache.get.mockResolvedValueOnce([{ name: 'nature', count: 5 }]);
    seed(sqlite, 'images', [
      {
        ...baseRow,
        location_data: '53.739569,-0.331025',
        location_name: 'Hull, UK',
      },
    ]);

    const res = await app.request('/v2/images/random', {}, mockEnv);
    expect(res.status).toBe(200);

    const body = await res.json<{ location: Record<string, unknown> }>();
    expect(body.location.latitude).toBe(53.739569);
    expect(body.location.longitude).toBe(-0.331025);
    expect(body.location.name).toBe('Hull, UK');
  });

  it('returns null coordinates when locationData is null', async () => {
    mockEnv.cache.get.mockResolvedValueOnce([{ name: 'nature', count: 5 }]);
    seed(sqlite, 'images', [{ ...baseRow, location_data: null, location_name: null }]);

    const res = await app.request('/v2/images/random', {}, mockEnv);
    expect(res.status).toBe(200);

    const body = await res.json<{ location: Record<string, unknown> }>();
    expect(body.location.latitude).toBeNull();
    expect(body.location.longitude).toBeNull();
  });
});

describe('GET /v2/images/unsplash: validation', () => {
  it('returns 400 for an invalid orientation value', async () => {
    const res = await app.request('/v2/images/unsplash?orientation=invalid', {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });

  it('returns 400 for an invalid quality value', async () => {
    const res = await app.request('/v2/images/unsplash?quality=invalid', {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });
});

describe('GET /v2/images/unsplash: exclude handling', () => {
  function makeUnsplashPhoto(id: string, overrides = {}) {
    return {
      id,
      blur_hash: 'abc123',
      exif: { model: 'Canon EOS R5' },
      color: '#123456',
      description: `Photo ${id}`,
      downloads: 10,
      likes: 5,
      views: 100,
      urls: { raw: `https://images.unsplash.com/${id}` },
      location: { position: { latitude: 51.5, longitude: -0.12 }, name: 'London' },
      links: { html: `https://unsplash.com/photos/${id}` },
      user: { name: 'Alice', links: { html: 'https://unsplash.com/@alice' } },
      ...overrides,
    };
  }

  it('skips excluded IDs when Unsplash returns multiple photos', async () => {
    const fetchSpy = mock().mockResolvedValue({
      ok: true,
      json: mock().mockResolvedValue([makeUnsplashPhoto('photo-a'), makeUnsplashPhoto('photo-b')]),
    });
    stubFetch(fetchSpy);

    const res = await app.request('/v2/images/unsplash?exclude=photo-a', {}, mockEnv);
    expect(res.status).toBe(200);

    const body = await res.json<{ id: string }>();
    expect(body.id).toBe('photo-b');

    const requestedUrl = fetchSpy.mock.calls[0]?.[0];
    expect(requestedUrl).toContain('/photos/random?');
    expect(requestedUrl).toContain('count=');
    expect(requestedUrl).not.toContain('exclude=');
  });

  it('falls back to first photo when all returned IDs are excluded', async () => {
    stubFetch(
      mock().mockResolvedValue({
        ok: true,
        json: mock().mockResolvedValue([makeUnsplashPhoto('photo-a')]),
      }),
    );

    const res = await app.request('/v2/images/unsplash?exclude=photo-a', {}, mockEnv);
    expect(res.status).toBe(200);
    const body = await res.json<{ id: string }>();
    expect(body.id).toBe('photo-a');
  });
});

describe('GET /v2/images/categories', () => {
  it('returns cached data from KV without hitting the DB', async () => {
    const cached = [
      { count: 10, name: 'nature' },
      { count: 5, name: 'architecture' },
    ];
    mockEnv.cache.get.mockResolvedValueOnce(cached);

    const res = await app.request('/v2/images/categories', {}, mockEnv);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(cached);
  });

  it('checks KV with the correct key', async () => {
    const cached = [{ count: 3, name: 'urban' }];
    mockEnv.cache.get.mockResolvedValueOnce(cached);

    await app.request('/v2/images/categories', {}, mockEnv);
    expect(mockEnv.cache.get).toHaveBeenCalledWith('v2_image_categories', { type: 'json' });
  });
});

describe('GET /v2/images/photographers', () => {
  it('returns cached data from KV without hitting the DB', async () => {
    const cached = [
      { count: 8, name: 'Alex' },
      { count: 2, name: 'Jordan' },
    ];
    mockEnv.cache.get.mockResolvedValueOnce(cached);

    const res = await app.request('/v2/images/photographers', {}, mockEnv);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(cached);
  });

  it('checks KV with the correct key', async () => {
    const cached = [{ count: 1, name: 'Sam' }];
    mockEnv.cache.get.mockResolvedValueOnce(cached);

    await app.request('/v2/images/photographers', {}, mockEnv);
    expect(mockEnv.cache.get).toHaveBeenCalledWith('v2_image_photographers', { type: 'json' });
  });
});

describe('GET /v2/images/unsplash/topics', () => {
  it('uses the standard s-maxage directive', async () => {
    stubFetch(mock().mockResolvedValue({ ok: true, json: mock().mockResolvedValue([]) }));
    const res = await app.request('/v2/images/unsplash/topics', {}, mockEnv);

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('s-maxage=604800');
    expect(res.headers.get('Cache-Control')).not.toContain('s-max-age');
  });
});
