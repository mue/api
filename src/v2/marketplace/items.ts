import type { Context } from 'hono';

import paginate from '@/util/pagination';
import { safeFetchJson } from '@/util/fetch';
import { MARKETPLACE_DATA } from '@/constants';

import {
  CATEGORIES,
  getCategory,
  getManifestCached,
  getMixedManifest,
  getNamedManifest,
  resolveIdentifier,
  applyFilters,
  applySorting,
  wantsWidgets,
  withoutWidgets,
} from '@/v2/marketplace/utils';

import { inList } from '@/db';
import { marketplaceAnalytics } from '@/db/schema';

import type { AppEnv, ManifestItem } from '@/types';

export async function getItem(c: Context<AppEnv>) {
  const manifest = await getNamedManifest(c);

  const category = c.req.param('category');
  const resolved = category
    ? resolveIdentifier(manifest, c.req.param('item')!, category)
    : resolveIdentifier(manifest, c.req.param('item')!);

  if (!resolved) {
    return c.json({ error: 'Item Not Found' }, 404);
  }

  const { key: itemKey, category: resolvedCategory } = resolved;

  const categoryItems = getCategory(manifest, resolvedCategory);
  if (!categoryItems) {
    return c.json({ error: 'Category Not Found' }, 404);
  }

  if (categoryItems[itemKey] === undefined) {
    return c.json({ error: 'Item Not Found' }, 404);
  }

  let item = await safeFetchJson<Record<string, unknown>>(
    `${MARKETPLACE_DATA}/${resolvedCategory}/${itemKey}.json`,
    {
      cf: { cacheTtl: 3600 },
      signal: AbortSignal.timeout(5000),
    },
  );

  item.in_collections = (categoryItems[itemKey].in_collections ?? []).flatMap((name) => {
    const collection = manifest.collections[name];
    if (!collection) return [];
    const { items, ...collectionWithoutItems } = collection;
    return [collectionWithoutItems];
  });

  const version = c.get('version');
  if (version === 2) {
    item = {
      display_name: item.name,
      ...item,
      name: itemKey,
    };
  }

  return c.json({ data: item, updated: item.updated_at });
}

export async function getItems(c: Context<AppEnv>) {
  let data: ManifestItem[];

  const isMixed = c.req.param('category') === 'all';
  const manifest = await (isMixed ? getMixedManifest(c) : getNamedManifest(c));
  const db = c.get('db');
  const query = c.req.query();

  if (isMixed) {
    data = CATEGORIES.flatMap((type) =>
      Object.values(manifest[type] ?? {}).map((item) => ({ ...item, type })),
    );
  } else {
    const category = getCategory(manifest, c.req.param('category')!);
    if (!category) {
      return c.json({ error: 'Not Found' }, 404);
    }

    data = Object.values(category);
    const version = c.get('version');

    if (version === 1) {
      data = data.map((item) => ({ ...item, type: c.req.param('category') }));
    }
  }

  if (query.include_analytics === 'true') {
    try {
      const itemIds = data.map((item) => item.name || item.id);
      if (itemIds.length > 0) {
        const analyticsData = await db
          .select({
            downloads: marketplaceAnalytics.downloads,
            item_id: marketplaceAnalytics.itemId,
            views: marketplaceAnalytics.views,
          })
          .from(marketplaceAnalytics)
          .where(inList(marketplaceAnalytics.itemId, itemIds));

        if (analyticsData) {
          const analyticsMap = new Map(
            analyticsData.map((row) => [
              row.item_id,
              { downloads: row.downloads || 0, views: row.views || 0 },
            ]),
          );

          data = data.map((item) => {
            const itemKey = item.name || item.id;
            const analytics = analyticsMap.get(itemKey);
            return analytics ? { ...item, ...analytics } : { ...item, downloads: 0, views: 0 };
          });
        }
      }
    } catch (err) {
      console.warn('Failed to fetch analytics data', err);
    }
  }

  data = applyFilters(data, query);
  data = applySorting(data, query);

  const paginatedData = paginate(data, query);
  const page = Math.max(1, parseInt(query.page ?? '') || 1);
  const perPage = Math.min(100, Math.max(1, parseInt(query.per_page ?? '') || 20));
  const totalPages = Math.ceil(data.length / perPage);

  return c.json({
    data: paginatedData,
    meta: {
      has_more: page < totalPages,
      page,
      per_page: perPage,
      total: data.length,
      total_pages: totalPages,
    },
  });
}

export async function getRelatedItems(c: Context<AppEnv>) {
  const everything = await getManifestCached(c);

  const category = c.req.param('category');
  const resolved = category
    ? resolveIdentifier(everything, c.req.param('item')!, category)
    : resolveIdentifier(everything, c.req.param('item')!);

  if (!resolved) {
    return c.json({ error: 'Item Not Found' }, 404);
  }

  const { key: itemKey, category: resolvedCategory } = resolved;
  const showsWidgets = wantsWidgets(c) || resolvedCategory === 'widgets';
  const manifest = showsWidgets ? everything : withoutWidgets(everything);
  const item = getCategory(manifest, resolvedCategory)![itemKey];

  if (!item) {
    return c.json({ error: 'Item Not Found' }, 404);
  }

  const relatedByCollection = new Set<string>();
  const relatedByAuthor = new Set<string>();
  const relatedByCategory = new Set<string>();

  for (const collectionName of item.in_collections) {
    const collection = manifest.collections[collectionName];

    if (collection?.items) {
      for (const collectionItem of collection.items) {
        const [type, name] = collectionItem.split('/');

        if (name !== itemKey) {
          const relatedItem = getCategory(manifest, type)?.[name];
          if (relatedItem) relatedByCollection.add(relatedItem.id);
        }
      }
    }
  }

  for (const category of CATEGORIES) {
    for (const entry of Object.values(manifest[category] ?? {})) {
      if (entry.author === item.author && entry.id !== item.id) {
        relatedByAuthor.add(entry.id);
      }
    }
  }

  const categoryItems = Object.values(getCategory(manifest, resolvedCategory)!).filter(
    (i) => i.id !== item.id,
  );

  for (const categoryItem of categoryItems) {
    relatedByCategory.add(categoryItem.id);
  }

  const scoredRelated = new Map<string, number>();

  for (const id of relatedByCollection) {
    scoredRelated.set(id, (scoredRelated.get(id) || 0) + 10);
  }

  for (const id of relatedByAuthor) {
    scoredRelated.set(id, (scoredRelated.get(id) || 0) + 5);
  }

  for (const id of relatedByCategory) {
    scoredRelated.set(id, (scoredRelated.get(id) || 0) + 2);
  }

  const sortedRelated = Array.from(scoredRelated.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  const relatedItems = sortedRelated.map(([id, score]) => {
    const canonicalPath = manifest._id_index[id];
    const [cat, name] = canonicalPath.split('/');
    return { ...getCategory(manifest, cat)![name], relevance_score: score };
  });

  return c.json({
    data: { item, related: relatedItems },
    meta: { total_related: relatedItems.length },
  });
}

export async function getRandom(c: Context<AppEnv>) {
  const category = c.req.param('category') || 'all';
  const manifest = await (category === 'all' ? getMixedManifest(c) : getNamedManifest(c));
  const count = Math.min(parseInt(c.req.query('count') ?? '') || 1, 10);

  let items: ManifestItem[];
  if (category === 'all') {
    items = CATEGORIES.flatMap((type) => Object.values(manifest[type] ?? {}));
  } else {
    const categoryItems = getCategory(manifest, category);
    if (!categoryItems) {
      return c.json({ error: 'Category not found' }, 404);
    }

    items = Object.values(categoryItems);
  }

  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  return c.json({ data: count === 1 ? (shuffled[0] ?? null) : shuffled.slice(0, count) }, 200, {
    'Cache-Control': 'no-store',
  });
}
