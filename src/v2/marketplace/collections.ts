import type { Context } from 'hono';

import paginate from '@/util/pagination';

import { getCategory, getManifestCached, resolveIdentifier } from '@/v2/marketplace/utils';
import { safeFetchJson } from '@/util/fetch';

import { MARKETPLACE_DATA } from '@/constants';

import type { AppEnv } from '@/types';

export async function getCollection(c: Context<AppEnv>) {
  const manifest = await getManifestCached(c);

  const resolved = resolveIdentifier(manifest, c.req.param('collection')!);
  if (!resolved || resolved.category !== 'collections') {
    return c.json({ error: 'Not Found' }, 404);
  }

  const { key: collectionKey } = resolved;
  const collection = manifest.collections[collectionKey];

  if (collection === undefined) {
    return c.json({ error: 'Not Found' }, 404);
  }

  const resolvedItems = collection.items?.map((ref) => {
    const [type, name] = ref.split('/');
    return { ...getCategory(manifest, type)?.[name], type };
  });

  let result: Record<string, unknown> = {
    ...collection,
    ...(resolvedItems !== undefined && { items: resolvedItems }),
  };

  const version = c.get('version');
  if (version === 1) {
    const { display_name, ...rest } = result;
    result = { ...rest, name: display_name };
  }

  return c.json({ data: result });
}

export async function getCollections(c: Context<AppEnv>) {
  const manifest = await getManifestCached(c);
  const collections = Object.values(manifest.collections).map((collection) => {
    const { items, ...collectionWithoutItems } = collection;
    return collectionWithoutItems;
  });
  return c.json({ data: paginate(collections, c.req.query()) });
}

export async function getCurator(c: Context<AppEnv>) {
  const manifest = await getManifestCached(c);
  const curatorName = decodeURIComponent(c.req.param('curator')!);
  const curator = manifest.curators[curatorName];

  if (curator === undefined) {
    return c.json({ error: 'Not Found' }, 404);
  }

  const items = curator.map((item) => {
    const [type, name] = item.split('/');
    return {
      ...getCategory(manifest, type)?.[name],
      type,
    };
  });

  return c.json({ data: { items } });
}

export async function getCurators(c: Context<AppEnv>) {
  const manifest = await getManifestCached(c);
  const curators = Object.keys(manifest.curators);

  return c.json({ data: paginate(curators, c.req.query()) });
}

export async function getFeatured(c: Context<AppEnv>) {
  const data = await safeFetchJson(`${MARKETPLACE_DATA}/featured.json`, {
    cf: { cacheTtl: 3600 },
    signal: AbortSignal.timeout(5000),
  });
  return c.json({ data });
}
