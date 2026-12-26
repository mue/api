import type { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';

import app from '@/handler';

import { createEnv, seed } from './helpers';

let mockEnv: ReturnType<typeof createEnv>['env'];
let sqlite: Database;

beforeEach(() => {
  ({ env: mockEnv, sqlite } = createEnv());
});

afterEach(() => {
  mock.restore();
});

describe('GET /quotes/languages (v1)', () => {
  it('returns cached language list from KV', async () => {
    const cached = ['English', 'French', 'German'];
    mockEnv.cache.get.mockResolvedValueOnce(cached);

    const res = await app.request('/quotes/languages', {}, mockEnv);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(cached);
  });

  it('checks KV with the correct key', async () => {
    mockEnv.cache.get.mockResolvedValueOnce(['English']);
    await app.request('/quotes/languages', {}, mockEnv);
    expect(mockEnv.cache.get).toHaveBeenCalledWith('v1_quote_languages', { type: 'json' });
  });
});

describe('GET /v2/quotes/random: language validation', () => {
  it('rejects an unsupported language', async () => {
    const languages = [
      { count: 5, name: 'en' },
      { count: 3, name: 'fr' },
    ];
    mockEnv.cache.get.mockResolvedValue(languages);

    const res = await app.request('/v2/quotes/random?language=zz', {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });
});

describe('GET /quotes/random (v1)', () => {
  it('GET /quotes/random (v1) sends Cache-Control: no-store', async () => {
    const row = {
      author: 'Someone',
      authorOccupation: null,
      id: 'q1',
      language: 'English',
      quote: 'Hello',
    };
    seed(sqlite, 'old_quotes', [
      { id: 'q1', quote: 'Hello', author: 'Someone', language: 'English' },
    ]);

    const res = await app.request('/quotes/random', {}, mockEnv);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(row);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});
