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

describe('404 handler', () => {
  it('returns 404 JSON for unknown routes', async () => {
    const res = await app.request('/this-route-does-not-exist', {}, mockEnv);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toHaveProperty('error');
  });

  it('returns 404 JSON for unknown v2 routes', async () => {
    const res = await app.request('/v2/not-a-real-endpoint', {}, mockEnv);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toHaveProperty('error');
  });
});
