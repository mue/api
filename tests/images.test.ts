import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';

import app from '@/handler';

import { createEnv } from './helpers';

let mockEnv: ReturnType<typeof createEnv>['env'];

beforeEach(() => {
  ({ env: mockEnv } = createEnv());
});

afterEach(() => {
  mock.restore();
});

describe('GET /images/categories (v1)', () => {
  it('returns name-only list from KV cache', async () => {
    const cached = [
      { count: 10, name: 'nature' },
      { count: 5, name: 'architecture' },
    ];
    mockEnv.cache.get.mockResolvedValueOnce(cached);

    const res = await app.request('/images/categories', {}, mockEnv);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(['nature', 'architecture']);
  });

  it('checks KV with the correct key', async () => {
    mockEnv.cache.get.mockResolvedValueOnce([{ count: 5, name: 'nature' }]);
    await app.request('/images/categories', {}, mockEnv);
    expect(mockEnv.cache.get).toHaveBeenCalledWith('image_categories', { type: 'json' });
  });
});

describe('GET /images/photographers (v1)', () => {
  it('returns name-only list from KV cache', async () => {
    const cached = [
      { count: 4, name: 'Alice' },
      { count: 2, name: 'Bob' },
    ];
    mockEnv.cache.get.mockResolvedValueOnce(cached);

    const res = await app.request('/images/photographers', {}, mockEnv);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(['Alice', 'Bob']);
  });
});
