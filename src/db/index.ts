import { drizzle } from 'drizzle-orm/d1';

import * as schema from '@/db/schema';

import type { Env } from '@/types';

export const getDB = (env: Pick<Env, 'DB'>) => drizzle(env.DB, { schema });

export type DB = ReturnType<typeof getDB>;
