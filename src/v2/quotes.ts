import { Hono, type Context } from 'hono';

import { validator } from 'hono/validator';

import { count, desc, eq, sql } from 'drizzle-orm';

import { quotes } from '@/db/schema';

import type { DB } from '@/db';
import type { AppEnv } from '@/types';

const KV_KEY = 'v2_quote_languages';

type LanguageRow = { count: number; name: string | null };

async function getLanguages(db: DB, c: Context<AppEnv>): Promise<LanguageRow[]> {
  let languages = await c.env.cache.get<LanguageRow[]>(KV_KEY, { type: 'json' });

  if (!languages) {
    languages = await db
      .select({ count: count(), name: quotes.language })
      .from(quotes)
      .groupBy(quotes.language)
      .orderBy(desc(count()));

    try {
      c.executionCtx.waitUntil(
        c.env.cache.put(KV_KEY, JSON.stringify(languages), { expirationTtl: 86400 }),
      );
    } catch {
      // executionCtx unavailable outside Cloudflare Workers runtime
    }
  }

  return languages;
}

export default new Hono<AppEnv>()
  .get('/languages', async (c) => {
    const languages = await getLanguages(c.get('db'), c);
    return c.json(languages);
  })
  .get(
    '/random',
    validator('query', (value, c) => {
      if (value.language !== undefined && typeof value.language !== 'string') {
        return c.json({ error: '`language` must be a string' }, 400);
      }

      return { language: value.language as string | undefined };
    }),
    async (c) => {
      const db = c.get('db');
      const { language = 'en' } = c.req.valid('query');

      const languages = await getLanguages(db, c);
      if (!languages.some((l) => l.name === language)) {
        return c.json({ error: 'Unsupported language' }, 400);
      }

      const data = await db
        .select()
        .from(quotes)
        .where(eq(quotes.language, language))
        .orderBy(sql`RANDOM()`)
        .limit(1)
        .then((rows) => rows[0]);

      return c.json(data, 200, { 'Cache-Control': 'no-store' });
    },
  );
