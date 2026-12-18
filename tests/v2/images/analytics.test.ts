import type { Database } from 'bun:sqlite';
import { describe, it, expect, beforeEach } from 'bun:test';

import app from '@/handler';

import { createEnv, seed } from '../../helpers';

let env: ReturnType<typeof createEnv>['env'];
let sqlite: Database;

const image = (id: string, pun: number) => ({ id, pun, category: 'nature', version: 1 });
const today = () => new Date().toISOString().slice(0, 10);

beforeEach(() => {
  ({ env, sqlite } = createEnv());
  seed(sqlite, 'images', [image('img-a', 1), image('img-b', 2), image('img-c', 3)]);
});

const post = (path: string) => app.request(path, { method: 'POST' }, env);

describe.each([
  ['view', 'views'],
  ['download', 'downloads'],
  ['heart', 'hearts'],
])('POST /v2/images/:id/%s', (action, column) => {
  it('returns 404 for an unknown image', async () => {
    const res = await post(`/v2/images/missing/${action}`);
    expect(res.status).toBe(404);
    expect(sqlite.query('SELECT * FROM image_analytics').all()).toHaveLength(0);
  });

  it('increments the total and the daily bucket on each call', async () => {
    await post(`/v2/images/img-a/${action}`);
    const res = await post(`/v2/images/img-a/${action}`);

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ [column]: 2 });

    const total = sqlite.query(`SELECT ${column} AS n FROM image_analytics`).get() as { n: number };
    expect(total.n).toBe(2);

    const daily = sqlite
      .query(`SELECT date, ${column} AS n FROM image_analytics_daily WHERE image_id = 'img-a'`)
      .all();
    expect(daily).toEqual([{ date: today(), n: 2 }]);
  });
});

describe('GET /v2/images/:id/stats', () => {
  it('returns zeros for an image with no analytics', async () => {
    const res = await app.request('/v2/images/img-a/stats', {}, env);
    expect(await res.json()).toEqual({ downloads: 0, hearts: 0, views: 0 });
  });

  it('returns the stored totals', async () => {
    seed(sqlite, 'image_analytics', [{ image_id: 'img-a', views: 7, downloads: 3, hearts: 1 }]);

    const res = await app.request('/v2/images/img-a/stats', {}, env);
    expect(await res.json()).toEqual({ downloads: 3, hearts: 1, views: 7 });
  });
});

describe('GET /v2/images/:id/daily-stats', () => {
  it('returns only the last 30 days, oldest first', async () => {
    seed(sqlite, 'image_analytics_daily', [
      { image_id: 'img-a', date: today(), views: 2 },
      { image_id: 'img-a', date: '2000-01-01', views: 9 },
      { image_id: 'img-b', date: today(), views: 5 },
    ]);

    const res = await app.request('/v2/images/img-a/daily-stats', {}, env);
    expect(await res.json()).toEqual([{ date: today(), downloads: 0, hearts: 0, views: 2 }]);
  });
});

describe('GET /v2/images/trending', () => {
  it('returns an empty list when there is no analytics data', async () => {
    const res = await app.request('/v2/images/trending', {}, env);
    expect(await res.json()).toEqual({ data: [], meta: { total: 0 } });
  });

  it('orders images by weighted score (downloads count most) and respects limit', async () => {
    seed(sqlite, 'image_analytics', [
      { image_id: 'img-a', views: 10, downloads: 0, hearts: 0 }, // 3
      { image_id: 'img-b', views: 0, downloads: 10, hearts: 0 }, // 5
      { image_id: 'img-c', views: 0, downloads: 0, hearts: 10 }, // 2
    ]);

    const res = await app.request('/v2/images/trending?limit=2', {}, env);
    const body = await res.json<{ data: { id: string; downloads: number }[] }>();

    expect(body.data.map((img) => img.id)).toEqual(['img-b', 'img-a']);
    expect(body.data[0].downloads).toBe(10);
  });

  it('skips analytics rows whose image no longer exists', async () => {
    seed(sqlite, 'image_analytics', [{ image_id: 'deleted', views: 100 }]);
    const res = await app.request('/v2/images/trending', {}, env);
    expect(await res.json()).toEqual({ data: [], meta: { total: 0 } });
  });
});

describe('GET /v2/images/random', () => {
  it('filters by requested categories and excluded puns', async () => {
    seed(sqlite, 'images', [{ id: 'img-city', pun: 4, category: 'city', version: 1 }]);
    env.cache.get.mockResolvedValue([
      { name: 'nature', count: 3 },
      { name: 'city', count: 1 },
    ]);

    const res = await app.request('/v2/images/random?categories=nature&exclude=1,2', {}, env);
    const body = await res.json<{ id: string; file: string }>();

    expect(body.id).toBe('img-c');
    expect(body.file).toBe('https://cdn.muetab.com/img/fhd/img-c.webp?v=1');
  });

  it('serves avif at the requested quality when the client accepts it', async () => {
    const res = await app.request(
      '/v2/images/random?quality=high&exclude=2,3',
      { headers: { accept: 'image/avif,image/webp' } },
      env,
    );
    const body = await res.json<{ file: string }>();
    expect(body.file).toBe('https://cdn.muetab.com/img/qhd/img-a.avif?v=1');
  });

  it('returns 404 when every image is excluded', async () => {
    const res = await app.request('/v2/images/random?exclude=1,2,3', {}, env);
    expect(res.status).toBe(404);
  });
});

describe('GET /images/random (v1)', () => {
  it('returns an image from a random category', async () => {
    env.cache.get.mockResolvedValue([{ name: 'nature', count: 3 }]);

    const res = await app.request('/images/random?exclude=2,3', {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toMatchObject({
      category: 'nature',
      file: 'https://cdn.muetab.com/img/fhd/img-a.webp?v=1',
    });
  });

  it('loads categories from the database when KV is empty', async () => {
    const res = await app.request('/images/categories', {}, env);
    expect(await res.json()).toEqual(['nature']);
  });
});

describe('GET /v2/images/random with a long exclude list', () => {
  it('handles more excluded puns than D1’s parameter limit', async () => {
    const exclude = [1, 2, ...Array.from({ length: 150 }, (_, i) => 100 + i)].join(',');
    const res = await app.request(`/v2/images/random?exclude=${exclude}`, {}, env);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: 'img-c' });
  });

  it('handles it on the v1 route too', async () => {
    env.cache.get.mockResolvedValue([{ name: 'nature', count: 3 }]);
    const exclude = [1, 2, ...Array.from({ length: 150 }, (_, i) => 100 + i)].join(',');
    const res = await app.request(`/images/random?exclude=${exclude}`, {}, env);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ file: expect.stringContaining('img-c') });
  });
});
