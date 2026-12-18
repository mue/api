import type { Database } from 'bun:sqlite';
import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';

import app from '@/handler';

import { createEnv, seed, stubFetch, stubFetchJson } from '../helpers';

let env: ReturnType<typeof createEnv>['env'];
let sqlite: Database;

beforeEach(() => {
  ({ env, sqlite } = createEnv());
});

afterEach(() => {
  mock.restore();
});

describe('GET /v2/sponsors', () => {
  const html = `
    <a class="d-inline-block" href="/alice"><img alt="@alice"></a>
    <a class="d-inline-block" href="/bob"><img alt="@bob"></a>
    <span class="d-inline-block">no link</span>`;

  it('scrapes sponsors from GitHub and caches them in KV', async () => {
    const fetchSpy = stubFetch(mock().mockResolvedValue({ ok: true, text: () => html }));
    const res = await app.request('/v2/sponsors', {}, env);

    expect(fetchSpy.mock.calls[0][0]).toBe(
      'https://github.com/sponsors/mue/sponsors_partial?page=1',
    );
    expect(await res.json()).toEqual({
      sponsors: [
        { img: 'alice', name: '@alice' },
        { img: 'bob', name: '@bob' },
      ],
    });
  });

  it('serves sponsors from KV without calling GitHub', async () => {
    env.cache.get.mockResolvedValue([{ img: 'carol', name: '@carol' }]);
    const fetchSpy = stubFetch(mock());
    const res = await app.request('/v2/sponsors', {}, env);
    expect(await res.json()).toEqual({ sponsors: [{ img: 'carol', name: '@carol' }] });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns 503 when GitHub fails', async () => {
    stubFetch(mock().mockResolvedValue({ ok: false, status: 500 }));
    const res = await app.request('/v2/sponsors', {}, env);
    expect(res.status).toBe(503);
  });
});

describe('GET /v2/map', () => {
  it('proxies the Mapbox image with long-lived caching', async () => {
    const fetchSpy = stubFetch(mock().mockResolvedValue({ ok: true, body: 'png-bytes' }));
    const res = await app.request('/v2/map?latitude=51.5&longitude=-0.12', {}, env);

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('Cache-Control')).toContain('immutable');
    expect(await res.text()).toBe('png-bytes');
    expect(fetchSpy.mock.calls[0][0]).toContain('pin-s+555555(-0.12,51.5)');
  });

  it('returns 503 when Mapbox fails', async () => {
    stubFetch(mock().mockResolvedValue({ ok: false, status: 500 }));
    const res = await app.request('/v2/map?latitude=51.5&longitude=-0.12', {}, env);
    expect(res.status).toBe(503);
  });
});

describe('/v2/quotes', () => {
  beforeEach(() => {
    seed(sqlite, 'quotes', [
      { id: 'q1', quote: 'Hello', author: 'A', language: 'en' },
      { id: 'q2', quote: 'Bonjour', author: 'B', language: 'fr' },
      { id: 'q3', quote: 'Salut', author: 'C', language: 'fr' },
    ]);
  });

  it('lists languages by quote count', async () => {
    const res = await app.request('/v2/quotes/languages', {}, env);
    expect(await res.json()).toEqual([
      { count: 2, name: 'fr' },
      { count: 1, name: 'en' },
    ]);
  });

  it('returns a random quote in the requested language, defaulting to English', async () => {
    const fr = await app.request('/v2/quotes/random?language=fr', {}, env);
    expect(await fr.json()).toMatchObject({ language: 'fr' });
    expect(fr.headers.get('Cache-Control')).toBe('no-store');

    const en = await app.request('/v2/quotes/random', {}, env);
    expect(await en.json()).toMatchObject({ id: 'q1' });
  });
});

describe('GET /quotes (v1)', () => {
  it('maps French to its stored name and lists languages', async () => {
    seed(sqlite, 'old_quotes', [{ id: 'o1', quote: 'Salut', author: 'C', language: 'Français' }]);
    const res = await app.request('/quotes/random?language=French', {}, env);
    expect(await res.json()).toMatchObject({ id: 'o1' });

    const langs = await app.request('/quotes/languages', {}, env);
    expect(await langs.json()).toEqual(['Français']);
  });
});

describe('weather', () => {
  it('GET /v2/weather by coordinates uses the mapped language', async () => {
    const fetchSpy = stubFetchJson({ cod: 200, name: 'London' });
    const res = await app.request('/v2/weather?lat=51.5&lon=-0.12&language=en_GB', {}, env);
    expect(await res.json()).toEqual({ cod: 200, name: 'London' });
    expect(fetchSpy.mock.calls[0][0]).toContain('lat=51.5&lon=-0.12');
    expect(fetchSpy.mock.calls[0][0]).toContain('lang=en');
  });

  it('GET /v2/weather by city returns 404 when OpenWeather has no data', async () => {
    const fetchSpy = stubFetchJson({ cod: '404' });
    const res = await app.request('/v2/weather?city=Nowhere%20Town', {}, env);
    expect(res.status).toBe(404);
    expect(fetchSpy.mock.calls[0][0]).toContain('q=Nowhere%20Town');
  });

  it('rejects an unsupported language', async () => {
    const res = await app.request('/v2/weather?city=London&language=xx', {}, env);
    expect(res.status).toBe(400);
  });

  it('GET /v2/geocode shapes the results', async () => {
    stubFetchJson([{ name: 'Paris', state: 'Île-de-France', country: 'FR', lat: 48.8, lon: 2.3 }]);
    const res = await app.request('/v2/geocode?q=Paris', {}, env);
    expect(await res.json()).toEqual([
      {
        country: 'FR',
        displayName: 'Paris, Île-de-France, FR',
        lat: 48.8,
        lon: 2.3,
        name: 'Paris',
        state: 'Île-de-France',
      },
    ]);
  });

  it('GET /v2/gps proxies reverse geocoding', async () => {
    const fetchSpy = stubFetchJson([{ name: 'London' }]);
    const res = await app.request('/v2/gps?latitude=51.5&longitude=-0.12', {}, env);
    expect(await res.json()).toEqual([{ name: 'London' }]);
    expect(fetchSpy.mock.calls[0][0]).toContain('/geo/1.0/reverse?lat=51.5&lon=-0.12');
  });
});

describe('error handling', () => {
  it('returns a generic 500 for unexpected errors', async () => {
    env.cache.get.mockRejectedValue(new Error('KV exploded'));
    const res = await app.request('/v2/sponsors', {}, env);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal Server Error' });
  });

  it('serves the v1 root and news', async () => {
    expect(await (await app.request('/', {}, env)).text()).toContain('Hello World');
    expect(await (await app.request('/news', {}, env)).json()).toHaveProperty('news.title');
  });
});
