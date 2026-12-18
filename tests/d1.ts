import { Database } from 'bun:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const DB_DIR = path.join(import.meta.dir, '..', 'db');

// the migrations in db/, applied in order, give the production schema
const SCHEMA = readdirSync(DB_DIR)
  .filter((file) => file.endsWith('.sql'))
  .sort()
  .map((file) => readFileSync(path.join(DB_DIR, file), 'utf8'))
  .join('\n');

type Param = string | number | bigint | boolean | null;

// D1 rejects statements with more bound parameters than this
const D1_MAX_PARAMS = 100;

// an in-memory stand-in for a D1 binding, implementing the calls drizzle-orm/d1 makes
export function createTestDB() {
  const sqlite = new Database(':memory:');
  sqlite.exec(SCHEMA);

  const d1 = {
    prepare: (query: string) => ({
      bind: (...params: Param[]) => {
        if (params.length > D1_MAX_PARAMS) {
          throw new Error(`D1_ERROR: too many SQL variables (${params.length})`);
        }
        const stmt = sqlite.query(query);
        return {
          all: async () => ({ results: stmt.all(...params), success: true, meta: {} }),
          raw: async () => stmt.values(...params),
          run: async () => {
            stmt.run(...params);
            return { results: [], success: true, meta: {} };
          },
        };
      },
    }),
  } as unknown as D1Database;

  return { d1, sqlite };
}
