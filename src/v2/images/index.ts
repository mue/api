import { Hono, type Context } from 'hono';
import { validator } from 'hono/validator';

import { count, desc, and, eq, inArray, sql, type SQL } from 'drizzle-orm';

import { notInList } from '@/db';
import { images, imageAnalytics } from '@/db/schema';

import sizes from '@/util/sizes';

import { safeFetchJson } from '@/util/fetch';
import { CDN, UNSPLASH_API } from '@/constants';

import {
  getCollection,
  getUnsplashImage,
  getUnsplashImages,
  NAMED_COLLECTIONS,
  searchCollections,
} from '@/v2/images/unsplash';
import {
  incrementImageView,
  incrementImageDownload,
  incrementImageHeart,
  getImageStats,
  getImageDailyStats,
  getImagesTrending,
  upsertImageView,
  upsertDailyView,
} from '@/v2/images/analytics';

import type { AppEnv } from '@/types';

const VALID_QUALITIES = new Set(Object.keys(sizes));
const VALID_QUALITIES_STR = Object.keys(sizes).join(', ');
const CATEGORIES_KV_KEY = 'v2_image_categories';
const PHOTOGRAPHERS_KV_KEY = 'v2_image_photographers';
const KV_TTL = 86400;

const MOST_AT_ONCE = 20;
const LONGEST_SEARCH = 80;
const CACHED_FOR_A_DAY = 'public, s-maxage=86400, max-age=3600, stale-while-revalidate=86400';

/** How many images were asked for, or null when `count` is missing and one is returned by itself. */
const countFrom = (value: string | undefined) => {
  const wanted = Math.floor(Number(value));

  return value && wanted > 0 ? Math.min(wanted, MOST_AT_ONCE) : null;
};

type CountRow = { count: number; name: string | null };

/** The database holds both `{"latitude":1,"longitude":2}` and plain `1,2`. */
function parseLocationData(value: string | null) {
  if (!value) return null;
  if (value.startsWith('{')) return JSON.parse(value);
  const [latitude, longitude] = value.split(',').map(Number);
  return { latitude, longitude };
}

async function getCachedRows(
  c: Context<AppEnv>,
  kvKey: string,
  queryFn: () => Promise<CountRow[]>,
): Promise<CountRow[]> {
  let data = await c.env.cache.get<CountRow[]>(kvKey, { type: 'json' });

  if (!data) {
    data = await queryFn();
    try {
      c.executionCtx.waitUntil(
        c.env.cache.put(kvKey, JSON.stringify(data), { expirationTtl: KV_TTL }),
      );
    } catch {
      // executionCtx unavailable outside Cloudflare Workers runtime
    }
  }

  return data;
}

export default new Hono<AppEnv>()
  .get('/trending', getImagesTrending)
  .post('/:id/view', incrementImageView)
  .post('/:id/download', incrementImageDownload)
  .post('/:id/heart', incrementImageHeart)
  .get('/:id/stats', getImageStats)
  .get('/:id/daily-stats', getImageDailyStats)
  .get('/categories', async (c) => {
    const db = c.get('db');
    const data = await getCachedRows(c, CATEGORIES_KV_KEY, () =>
      db
        .select({ count: count(), name: images.category })
        .from(images)
        .groupBy(images.category)
        .orderBy(desc(count())),
    );
    return c.json(data);
  })
  .get('/photographers', async (c) => {
    const db = c.get('db');
    const data = await getCachedRows(c, PHOTOGRAPHERS_KV_KEY, () =>
      db
        .select({ count: count(), name: images.photographer })
        .from(images)
        .groupBy(images.photographer)
        .orderBy(desc(count())),
    );
    return c.json(data);
  })
  .get(
    '/random',
    validator('query', (value, c) => {
      if (
        value.quality !== undefined &&
        (typeof value.quality !== 'string' || !VALID_QUALITIES.has(value.quality))
      ) {
        return c.json({ error: `\`quality\` must be one of: ${VALID_QUALITIES_STR}` }, 400);
      }

      return value;
    }),
    async (c) => {
      const db = c.get('db');

      const excludeList = c.req.query('exclude')?.split(',').map(Number).filter(Boolean) ?? [];
      const conditions: SQL[] = [];

      const categoriesParam = c.req.query('categories');
      if (categoriesParam) {
        const allowed = await getCachedRows(c, CATEGORIES_KV_KEY, () =>
          db
            .select({ count: count(), name: images.category })
            .from(images)
            .groupBy(images.category)
            .orderBy(desc(count())),
        );
        const allowedNames = new Set(allowed.map((row) => row.name));
        const requestedCategories = categoriesParam.split(',').filter((c) => allowedNames.has(c));
        if (requestedCategories.length > 0) {
          conditions.push(inArray(images.category, requestedCategories));
        }
      }

      if (excludeList.length > 0) {
        conditions.push(notInList(images.pun, excludeList));
      }

      const wanted = countFrom(c.req.query('count'));

      const rows = await db
        .select({
          blurHash: images.blurHash,
          camera: images.camera,
          category: images.category,
          colour: images.colour,
          id: images.id,
          locationData: images.locationData,
          locationName: images.locationName,
          photographer: images.photographer,
          pun: images.pun,
          version: images.version,
          views: imageAnalytics.views,
          downloads: imageAnalytics.downloads,
          hearts: imageAnalytics.hearts,
        })
        .from(images)
        .leftJoin(imageAnalytics, eq(images.id, imageAnalytics.imageId))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(sql`RANDOM()`)
        .limit(wanted ?? 1);

      if (rows.length === 0) {
        return c.json({ error: 'No image found' }, 404);
      }

      try {
        c.executionCtx.waitUntil(
          Promise.all(
            rows.flatMap(({ id }) => [
              upsertImageView(c.get('db'), id),
              upsertDailyView(c.get('db'), id),
            ]),
          ),
        );
      } catch {
        // executionCtx unavailable outside Cloudflare Workers runtime
      }

      const format = c.req.header('accept')?.includes('avif') ? 'avif' : 'webp';
      const quality = sizes[c.req.query('quality') ?? ''] ?? 'fhd';

      const found = rows.map((data) => {
        const locationData = parseLocationData(data.locationData);

        return {
          blur_hash: data.blurHash,
          camera: data.camera,
          category: data.category,
          colour: data.colour,
          downloads: data.downloads ?? 0,
          file: `${CDN}/img/${quality}/${data.id}.${format}?v=${data.version}`,
          hearts: data.hearts ?? 0,
          id: data.id,
          location: {
            latitude: locationData?.latitude ?? null,
            longitude: locationData?.longitude ?? null,
            name: data.locationName,
          },
          photographer: data.photographer,
          pun: data.pun,
          views: data.views ?? 0,
        };
      });

      return c.json(wanted ? found : found[0], 200, { 'Cache-Control': 'no-store' });
    },
  )
  .get('/unsplash/topics', async (c) => {
    const data = await safeFetchJson(
      `${UNSPLASH_API}/topics?per_page=30&client_id=${c.env.UNSPLASH_TOKEN}`,
      {
        cf: { cacheTtl: 86400 },
        signal: AbortSignal.timeout(5000),
      },
    );

    return c.json(data, 200, {
      'Cache-Control': 'public, s-maxage=604800, max-age=86400, stale-while-revalidate=86400',
    });
  })
  .get('/unsplash/collections', async (c) => {
    const text = c.req.query('query')?.trim().toLowerCase().slice(0, LONGEST_SEARCH);

    if (!text) {
      return c.json({ error: '`query` is required' }, 400);
    }

    return c.json(await searchCollections(text, c.env), 200, { 'Cache-Control': CACHED_FOR_A_DAY });
  })
  .get('/unsplash/collections/:id', async (c) => {
    const id = c.req.param('id');

    if (!/^[\w-]{1,32}$/.test(id)) {
      return c.json({ error: 'Invalid collection' }, 400);
    }

    return c.json(await getCollection(id, c.env), 200, { 'Cache-Control': CACHED_FOR_A_DAY });
  })
  .get(
    '/unsplash',
    validator('query', (value, c) => {
      const validOrientations = ['landscape', 'portrait', 'squarish'];
      if (
        value.orientation !== undefined &&
        (typeof value.orientation !== 'string' || !validOrientations.includes(value.orientation))
      ) {
        return c.json(
          { error: `\`orientation\` must be one of: ${validOrientations.join(', ')}` },
          400,
        );
      }

      if (
        value.quality !== undefined &&
        (typeof value.quality !== 'string' || !VALID_QUALITIES.has(value.quality))
      ) {
        return c.json({ error: `\`quality\` must be one of: ${VALID_QUALITIES_STR}` }, 400);
      }

      return value;
    }),
    async (c) => {
      const { categories, collections, orientation, topics, username, exclude } = c.req.query();
      const unsplash_query = new URLSearchParams({ orientation: orientation ?? 'landscape' });

      if (categories && categories.length > 0) {
        unsplash_query.set(
          'collections',
          categories
            .split(',')
            .map((category) => NAMED_COLLECTIONS[category])
            .join(','),
        );
      }

      if (collections !== undefined && collections.trim?.()) {
        unsplash_query.set('collections', collections.trim());
      }

      if (topics?.trim()) {
        unsplash_query.set('topics', topics.trim());
      }

      if (username !== undefined) {
        unsplash_query.set('username', username);
      }

      if (exclude !== undefined && exclude.trim?.()) {
        unsplash_query.set('exclude', exclude.trim());
      }

      if (!unsplash_query.get('collections') && !unsplash_query.get('topics')) {
        unsplash_query.set('collections', Object.values(NAMED_COLLECTIONS).join(','));
      }

      const quality = c.req.query('quality') ?? 'normal';
      const wanted = countFrom(c.req.query('count'));

      const data = wanted
        ? await getUnsplashImages(unsplash_query, quality, wanted, c.env)
        : await getUnsplashImage(unsplash_query, quality, c.env);

      return c.json(data, 200, { 'Cache-Control': 'no-store' });
    },
  );
