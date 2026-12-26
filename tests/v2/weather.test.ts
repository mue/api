import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';

import app from '@/handler';

import { createEnv, stubFetch } from '../helpers';

let mockEnv: ReturnType<typeof createEnv>['env'];

beforeEach(() => {
  ({ env: mockEnv } = createEnv());
});

afterEach(() => {
  mock.restore();
});

describe('GET /v2/weather: validation', () => {
  it('returns 400 when no params are provided', async () => {
    const res = await app.request('/v2/weather', {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });

  it('returns 400 when lat/lon are out of range', async () => {
    const res = await app.request('/v2/weather?lat=999&lon=999', {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });

  it('returns 400 when latitude is out of range', async () => {
    const res = await app.request('/v2/weather?lat=91&lon=0', {}, mockEnv);
    expect(res.status).toBe(400);
  });

  it('returns 400 when longitude is out of range', async () => {
    const res = await app.request('/v2/weather?lat=0&lon=181', {}, mockEnv);
    expect(res.status).toBe(400);
  });

  it('returns 400 when lat/lon are non-numeric', async () => {
    const res = await app.request('/v2/weather?lat=abc&lon=def', {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });
});

describe('GET /v2/geocode: validation', () => {
  it('returns 400 when q is missing', async () => {
    const res = await app.request('/v2/geocode', {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });

  it('returns 400 when q is a single character', async () => {
    const res = await app.request('/v2/geocode?q=a', {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });

  it('returns 400 when q exceeds 200 characters', async () => {
    const longQ = 'a'.repeat(201);
    const res = await app.request(`/v2/geocode?q=${longQ}`, {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });

  it('accepts q at exactly 2 characters (calls upstream)', async () => {
    stubFetch(mock().mockResolvedValue({ ok: true, json: mock().mockResolvedValue([]) }));
    const res = await app.request('/v2/geocode?q=ab', {}, mockEnv);
    expect(res.status).toBe(200);
  });

  it('accepts q at exactly 200 characters (calls upstream)', async () => {
    stubFetch(mock().mockResolvedValue({ ok: true, json: mock().mockResolvedValue([]) }));
    const res = await app.request(`/v2/geocode?q=${'a'.repeat(200)}`, {}, mockEnv);
    expect(res.status).toBe(200);
  });
});

describe('GET /v2/gps: validation', () => {
  it('returns 400 when latitude and longitude are missing', async () => {
    const res = await app.request('/v2/gps', {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });

  it('returns 400 when only latitude is provided', async () => {
    const res = await app.request('/v2/gps?latitude=51.5', {}, mockEnv);
    expect(res.status).toBe(400);
  });
});

describe('GET /v2/map: validation', () => {
  it('returns 400 when latitude and longitude are missing', async () => {
    const res = await app.request('/v2/map', {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });

  it('returns 400 when only longitude is provided', async () => {
    const res = await app.request('/v2/map?longitude=-0.1278', {}, mockEnv);
    expect(res.status).toBe(400);
  });

  it('returns 400 for non-numeric coordinates', async () => {
    const res = await app.request('/v2/map?latitude=abc&longitude=xyz', {}, mockEnv);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('error');
  });

  it('returns 400 for out-of-range latitude', async () => {
    const res = await app.request('/v2/map?latitude=91&longitude=0', {}, mockEnv);
    expect(res.status).toBe(400);
  });

  it('returns 400 for out-of-range longitude', async () => {
    const res = await app.request('/v2/map?latitude=0&longitude=181', {}, mockEnv);
    expect(res.status).toBe(400);
  });
});
