import type { Database } from 'bun:sqlite';
import { mock, spyOn } from 'bun:test';

import { createTestDB } from './d1';

// stand-in for vitest's vi.stubGlobal('fetch', fn); undone by mock.restore()
export function stubFetch<T>(fn: T): T {
  spyOn(globalThis, 'fetch').mockImplementation(fn as unknown as typeof fetch);
  return fn;
}

// stubs fetch to answer every request with the given JSON body
export function stubFetchJson(body: unknown) {
  return stubFetch(mock().mockResolvedValue({ ok: true, json: mock().mockResolvedValue(body) }));
}

// worker bindings with a mocked KV namespace and a fresh in-memory database
export function createEnv() {
  const { d1, sqlite } = createTestDB();
  const env = {
    OPENWEATHER_TOKEN: 'test-token',
    UNSPLASH_TOKEN: 'test-token',
    MAPBOX_TOKEN: 'test-token',
    PEXELS_TOKEN: 'test-token',
    SPONSORS_NAME: 'mue',
    UNSPLASH_REFERRAL: 'mue',
    PEXELS_COLLECTION: 'test',
    cache: {
      get: mock().mockResolvedValue(null),
      put: mock().mockResolvedValue(undefined),
    },
    DB: d1,
  };
  return { env, sqlite };
}

// makes the mocked KV namespace serve the given manifest
export function serveManifest(env: ReturnType<typeof createEnv>['env'], manifest: unknown) {
  env.cache.get.mockImplementation((key: string) =>
    Promise.resolve(key === 'v2_manifest' ? manifest : null),
  );
}

// inserts rows into a table, using the rows' keys as column names
export function seed(sqlite: Database, table: string, rows: Record<string, unknown>[]) {
  for (const row of rows) {
    const cols = Object.keys(row);
    sqlite
      .query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
      .run(...(Object.values(row) as (string | number | null)[]));
  }
}
