import { sql, type Column } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';

import * as schema from '@/db/schema';

import type { Env } from '@/types';

export const getDB = (env: Pick<Env, 'DB'>) => drizzle(env.DB, { schema });

export type DB = ReturnType<typeof getDB>;

export const inList = (column: Column, values: (string | number)[]) => {
  return sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(values)}))`;
};

export const notInList = (column: Column, values: (string | number)[]) => {
  return sql`${column} NOT IN (SELECT value FROM json_each(${JSON.stringify(values)}))`;
};
