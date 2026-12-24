import type { Database } from 'bun:sqlite';
import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';

import app from '@/handler';
import type { ForecastDay } from '@/v2/weather/forecast';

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

describe('GET /v2/forecast', () => {
  const HOUR = 3600;
  const timezone = 9 * HOUR;
  const start = Math.ceil(Date.now() / 1000 / (3 * HOUR)) * 3 * HOUR;
  const localDate = (seconds: number) =>
    new Date((seconds + timezone) * 1000).toISOString().slice(0, 10);

  const list = Array.from({ length: 40 }, (_, index) => {
    const dt = start + index * 3 * HOUR;
    const hour = new Date((dt + timezone) * 1000).getUTCHours();

    return {
      dt,
      main: { temp_min: 270 + hour, temp_max: 280 + hour },
      weather: [{ icon: Math.abs(hour - 12) <= 1 ? '10n' : '01n', description: `at ${hour}` }],
      pop: hour >= 18 && hour < 21 ? 0.6 : 0,
    };
  });

  it('sums up four whole days after today, by the calendar of the place', async () => {
    const fetchSpy = stubFetchJson({ list, city: { timezone } });
    const res = await app.request('/v2/forecast?lat=35.7&lon=139.7', {}, env);
    const { days } = await res.json<{ days: ForecastDay[] }>();
    const now = Date.now() / 1000;

    expect(fetchSpy.mock.calls[0][0]).toContain('/data/2.5/forecast?lat=35.7&lon=139.7');
    expect(days.map(({ date }) => date)).toEqual(
      [1, 2, 3, 4].map((day) => localDate(now + day * 24 * HOUR)),
    );

    for (const day of days) {
      expect(day).toMatchObject({ icon: '10d', rain_chance: 0.6 });
      expect(day.temp_max - day.temp_min).toBe(31);
    }
  });

  it('asks by city, and takes a place on the equator', async () => {
    const fetchSpy = stubFetchJson({ list: [], city: { timezone: 0 } });
    await app.request('/v2/forecast?city=New%20York', {}, env);
    await app.request('/v2/forecast?lat=0&lon=0', {}, env);

    expect(fetchSpy.mock.calls[0][0]).toContain('q=New%20York');
    expect(fetchSpy.mock.calls[1][0]).toContain('lat=0&lon=0');
  });

  it('needs a place, and says when OpenWeather fails', async () => {
    expect((await app.request('/v2/forecast', {}, env)).status).toBe(400);
    stubFetch(mock().mockResolvedValue({ ok: false, status: 401 }));
    expect((await app.request('/v2/forecast?city=London', {}, env)).status).toBe(503);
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
