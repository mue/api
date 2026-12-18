import { sql, type Column } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';

import * as schema from '@/db/schema';

import type { Env } from '@/types';

export const getDB = (env: Pick<Env, 'DB'>) => drizzle(env.DB, { schema });

export type DB = ReturnType<typeof getDB>;

// D1 allows at most 100 bound parameters per query, so a list is bound as a single
// JSON parameter and expanded with json_each instead of one parameter per value.
export const inList = (column: Column, values: (string | number)[]) =>
  sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(values)}))`;

export const notInList = (column: Column, values: (string | number)[]) =>
  sql`${column} NOT IN (SELECT value FROM json_each(${JSON.stringify(values)}))`;
