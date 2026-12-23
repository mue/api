import type { Context } from 'hono';

import { desc, eq, ne, sql } from 'drizzle-orm';

import {
  getCategory,
  getManifestCached,
  getNamedManifest,
  getStats,
  resolveIdentifier,
  wantsWidgets,
} from '@/v2/marketplace/utils';

import { marketplaceAnalytics } from '@/db/schema';

import type { AppEnv, ItemCategory } from '@/types';

export async function incrementItemView(c: Context<AppEnv>) {
  const manifest = await getNamedManifest(c);
  const db = c.get('db');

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

  const [analyticsData] = await db
    .insert(marketplaceAnalytics)
    .values({
      category: resolvedCategory,
      itemId: itemKey,
      updatedAt: sql`CURRENT_TIMESTAMP`,
      views: 1,
    })
    .onConflictDoUpdate({
      set: { updatedAt: sql`CURRENT_TIMESTAMP`, views: sql`${marketplaceAnalytics.views} + 1` },
      target: [marketplaceAnalytics.itemId, marketplaceAnalytics.category],
    })
    .returning({ downloads: marketplaceAnalytics.downloads, views: marketplaceAnalytics.views });

  return c.json(
    {
      downloads: analyticsData?.downloads || 0,
      views: analyticsData?.views || 1,
    },
    200,
    { 'Cache-Control': 'no-store' },
  );
}

export async function incrementItemDownload(c: Context<AppEnv>) {
  const manifest = await getNamedManifest(c);
  const db = c.get('db');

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

  const [analyticsData] = await db
    .insert(marketplaceAnalytics)
    .values({
      category: resolvedCategory,
      downloads: 1,
      itemId: itemKey,
      updatedAt: sql`CURRENT_TIMESTAMP`,
    })
    .onConflictDoUpdate({
      set: {
        downloads: sql`${marketplaceAnalytics.downloads} + 1`,
        updatedAt: sql`CURRENT_TIMESTAMP`,
      },
      target: [marketplaceAnalytics.itemId, marketplaceAnalytics.category],
    })
    .returning({ downloads: marketplaceAnalytics.downloads });

  return c.json(
    {
      downloads: analyticsData?.downloads || 1,
    },
    200,
    { 'Cache-Control': 'no-store' },
  );
}

export async function getGlobalStats(c: Context<AppEnv>) {
  const { recent_widgets, ...stats } = await getStats();
  return c.json({ data: wantsWidgets(c) ? { ...stats, recent_widgets } : stats });
}

export async function getCategoryStats(
  c: Context<AppEnv, string, { out: { param: { category: ItemCategory } } }>,
) {
  const { category } = c.req.valid('param');
  const manifest = await getManifestCached(c);
  const items = Object.values(manifest[category] ?? {});

  const stats = {
    authors: new Set(items.map((item) => item.author)).size,
    category,
    languages: [...new Set(items.map((item) => item.language).filter(Boolean))],
    recent_items: [...items]
      .map((item) => [item, Date.parse(item.created_at)] as const)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 10)
      .map(([item]) => item),
  };

  return c.json({ data: stats });
}

export async function getTrending(c: Context<AppEnv>) {
  const limit = Math.min(100, Math.max(1, parseInt(c.req.query('limit') ?? '') || 20));
  const category = c.req.query('category');
  const db = c.get('db');

  const weightedScore = sql`(${marketplaceAnalytics.views} * 0.3 + ${marketplaceAnalytics.downloads} * 0.7)`;

  let analyticsData: {
    category: string;
    downloads: number | null;
    item_id: string;
    views: number | null;
  }[];
  try {
    const query = db
      .select({
        category: marketplaceAnalytics.category,
        downloads: marketplaceAnalytics.downloads,
        item_id: marketplaceAnalytics.itemId,
        views: marketplaceAnalytics.views,
      })
      .from(marketplaceAnalytics)
      .orderBy(desc(weightedScore))
      .limit(limit);

    if (category) {
      analyticsData = await query.where(eq(marketplaceAnalytics.category, category));
    } else {
      analyticsData = await (wantsWidgets(c)
        ? query
        : query.where(ne(marketplaceAnalytics.category, 'widgets')));
    }
  } catch {
    return c.json({ error: 'Failed to fetch trending items' }, 500);
  }

  const manifest = await getManifestCached(c);
  const trendingItems = analyticsData
    .map((row) => {
      const item = getCategory(manifest, row.category)?.[row.item_id];
      if (!item) {
        return null;
      }

      return { ...item, downloads: row.downloads || 0, views: row.views || 0 };
    })
    .filter(Boolean);

  return c.json({
    data: trendingItems,
    meta: { total: trendingItems.length },
  });
}

export async function getRecent(c: Context<AppEnv>) {
  const stats = await getStats();
  const limit = Math.min(100, Math.max(1, parseInt(c.req.query('limit') ?? '') || 20));
  const category = c.req.query('category');

  const recentWidgets = stats.recent_widgets ?? [];
  let recentItems = stats.recent_items;

  if (category === 'widgets') {
    recentItems = recentWidgets;
  } else if (wantsWidgets(c) && !category) {
    recentItems = [...recentItems, ...recentWidgets].sort(
      (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
    );
  } else if (category) {
    recentItems = recentItems.filter((item) => item.type === category);
  }

  return c.json({
    data: recentItems.slice(0, limit),
    meta: { total: recentItems.length },
  });
}
