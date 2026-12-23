import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';

import { safeFetchJson } from '@/util/fetch';
import { MARKETPLACE_DATA } from '@/constants';

import type { AppEnv, ItemCategory, Manifest, ManifestItem, SearchIndex, Stats } from '@/types';

interface FilterQuery {
  tags?: string;
  keywords?: string | string[];
  category_tags?: string | string[];
  author?: string;
  language?: string;
  date_from?: string;
  date_to?: string;
  min_items?: string;
  max_items?: string;
  color_theme?: string;
}

interface SortQuery {
  sort?: string;
  order?: string;
}

export const CATEGORIES: ItemCategory[] = [
  'preset_settings',
  'photo_packs',
  'quote_packs',
  'widgets',
];

const MANIFEST_KV_KEY = 'v2_manifest';
const MANIFEST_KV_TTL = 300;

const CACHE_CONFIG = {
  full: {
    cacheEverything: true,
    cacheTtl: 300,
  },
  lite: {
    cacheEverything: true,
    cacheTtl: 300,
  },
  search: {
    cacheEverything: true,
    cacheTtl: 300,
  },
  stats: {
    cacheEverything: true,
    cacheTtl: 300,
  },
};

export async function getManifest(lite = false): Promise<Manifest> {
  const url = lite
    ? `${MARKETPLACE_DATA}/manifest-lite.json`
    : `${MARKETPLACE_DATA}/manifest.json?v=2`;

  const manifest = await safeFetchJson<Manifest | null>(url, {
    cf: lite ? CACHE_CONFIG.lite : CACHE_CONFIG.full,
    signal: AbortSignal.timeout(5000),
  });

  if (!manifest || typeof manifest !== 'object' || typeof manifest._id_index !== 'object') {
    throw new HTTPException(503, { message: 'Marketplace data is currently unavailable' });
  }

  return manifest;
}

export async function getManifestCached(c: Context<AppEnv>): Promise<Manifest> {
  const inContext = c.get('manifest');
  if (inContext) return inContext;

  if (c.env?.cache) {
    const kvCached = await c.env.cache.get<Manifest>(MANIFEST_KV_KEY, { type: 'json' });
    if (kvCached) {
      c.set('manifest', kvCached);
      return kvCached;
    }
  }

  const manifest = await getManifest();
  c.set('manifest', manifest);

  if (c.env?.cache) {
    try {
      c.executionCtx.waitUntil(
        c.env.cache.put(MANIFEST_KV_KEY, JSON.stringify(manifest), {
          expirationTtl: MANIFEST_KV_TTL,
        }),
      );
    } catch {
      // executionCtx unavailable outside Cloudflare Workers runtime
    }
  }

  return manifest;
}

// Mue 7.x can't install widgets, so lists that mix categories only have them when asked for.
export function wantsWidgets(c: Context<AppEnv>): boolean {
  return c.get('version') === 2 && (c.req.query('features') ?? '').split(',').includes('widgets');
}

const isWidget = (path: string) => path.startsWith('widgets/');

export function withoutWidgets(manifest: Manifest): Manifest {
  const { widgets, ...rest } = manifest;
  const paths = Object.entries(manifest._id_index ?? {});
  const curators = Object.entries(manifest.curators ?? {});

  const collections = Object.entries(manifest.collections ?? {}).flatMap(([name, collection]) => {
    const items = collection.items?.filter((path) => !isWidget(path));

    if (!items || items.length === collection.items!.length) {
      return [[name, collection] as const];
    }

    return items.length
      ? [[name, { ...collection, items, item_count: items.length }] as const]
      : [];
  });

  return {
    ...rest,
    _id_index: Object.fromEntries(paths.filter(([, path]) => !isWidget(path))),
    collections: Object.fromEntries(collections),
    curators: Object.fromEntries(
      curators
        .map(([name, items]) => [name, items.filter((path) => !isWidget(path))] as const)
        .filter(([name, items]) => items.length || !manifest.curators[name].length),
    ),
  };
}

// the manifest for lists that mix categories
export async function getMixedManifest(c: Context<AppEnv>): Promise<Manifest> {
  const manifest = await getManifestCached(c);
  return wantsWidgets(c) ? manifest : withoutWidgets(manifest);
}

// the manifest for requests that name an item or a category, which v1 never had widgets in
export async function getNamedManifest(c: Context<AppEnv>): Promise<Manifest> {
  const manifest = await getManifestCached(c);
  return c.get('version') === 2
    ? { ...manifest, widgets: manifest.widgets ?? {} }
    : withoutWidgets(manifest);
}

export async function getSearchIndex() {
  const index = await safeFetchJson<SearchIndex | null>(`${MARKETPLACE_DATA}/search-index.json`, {
    cf: CACHE_CONFIG.search,
    signal: AbortSignal.timeout(5000),
  });

  if (!index || !Array.isArray(index.items)) {
    throw new HTTPException(503, { message: 'Search index is currently unavailable' });
  }

  return index;
}

export async function getStats() {
  const stats = await safeFetchJson<Stats | null>(`${MARKETPLACE_DATA}/stats.json`, {
    cf: CACHE_CONFIG.stats,
    signal: AbortSignal.timeout(5000),
  });

  if (!stats || typeof stats !== 'object') {
    throw new HTTPException(503, { message: 'Stats data is currently unavailable' });
  }

  return stats;
}

// manifest categories are looked up by request input, so allow any string key
export function getCategory(
  manifest: Manifest,
  category: string,
): Record<string, ManifestItem> | undefined {
  return (manifest as unknown as Record<string, Record<string, ManifestItem> | undefined>)[
    category
  ];
}

export function resolveIdentifier(
  manifest: Manifest,
  identifier: string,
  category: string | null = null,
) {
  if (manifest._id_index && manifest._id_index[identifier]) {
    const canonicalPath = manifest._id_index[identifier];
    const [pathCategory, name] = canonicalPath.split('/');

    if (category && pathCategory !== category) {
      return null;
    }

    return {
      category: pathCategory,
      key: name,
      path: canonicalPath,
    };
  }

  if (category) {
    if (getCategory(manifest, category)?.[identifier]) {
      return {
        category,
        key: identifier,
        path: `${category}/${identifier}`,
      };
    }
  } else {
    if (manifest.collections && manifest.collections[identifier]) {
      return {
        category: 'collections',
        key: identifier,
        path: `collections/${identifier}`,
      };
    }
  }

  return null;
}

export function applyFilters<T extends ManifestItem>(items: T[], query: FilterQuery): T[] {
  let filtered = [...items];

  if (query.tags) {
    console.warn('Tag filtering is deprecated and will be ignored (schema v3.0)');
  }

  if (query.keywords) {
    const keywords = Array.isArray(query.keywords) ? query.keywords : query.keywords.split(',');

    filtered = filtered.filter(
      (item) => item.keywords && keywords.some((kw) => item.keywords!.includes(kw.toLowerCase())),
    );
  }

  if (query.category_tags) {
    const tags = Array.isArray(query.category_tags)
      ? query.category_tags
      : query.category_tags.split(',');
    filtered = filtered.filter(
      (item) => item.category_tags && tags.some((tag) => item.category_tags!.includes(tag)),
    );
  }

  if (query.author) {
    const author = query.author.toLowerCase();
    filtered = filtered.filter((item) => item.author?.toLowerCase() === author);
  }

  if (query.language) {
    const language = query.language.toLowerCase();
    filtered = filtered.filter((item) => item.language && item.language.toLowerCase() === language);
  }

  if (query.date_from) {
    const fromTs = new Date(query.date_from).getTime();
    filtered = filtered.filter((item) => Date.parse(item.created_at) >= fromTs);
  }

  if (query.date_to) {
    const toTs = new Date(query.date_to).getTime();
    filtered = filtered.filter((item) => Date.parse(item.created_at) <= toTs);
  }

  if (query.min_items) {
    const min = parseInt(query.min_items);
    if (!Number.isNaN(min)) {
      filtered = filtered.filter((item) => item.item_count >= min);
    }
  }

  if (query.max_items) {
    const max = parseInt(query.max_items);
    if (!Number.isNaN(max)) {
      filtered = filtered.filter((item) => item.item_count <= max);
    }
  }

  if (query.color_theme === 'dark') {
    filtered = filtered.filter((item) => item.isDark === true);
  } else if (query.color_theme === 'light') {
    filtered = filtered.filter((item) => item.isLight === true);
  }

  return filtered;
}

export function applySorting<T extends ManifestItem>(items: T[], query: SortQuery): T[] {
  const sortField = query.sort || 'newest';
  const sortOrder = query.order || 'desc';

  // Pre-compute date keys once (O(n)) so the comparator runs on plain numbers (O(n log n))
  // instead of allocating a new Date object on every comparison.
  if (['newest', 'oldest', 'updated'].includes(sortField)) {
    const dateField = sortField === 'updated' ? 'updated_at' : 'created_at';
    const keyed = items.map((item) => [item, Date.parse(item[dateField])] as const);
    keyed.sort(([, aTs], [, bTs]) => {
      const comparison = sortField === 'oldest' ? aTs - bTs : bTs - aTs;
      return sortOrder === 'asc' ? -comparison : comparison;
    });
    return keyed.map(([item]) => item);
  }

  const sorted = [...items].sort((a, b) => {
    let comparison = 0;
    switch (sortField) {
      case 'name':
        comparison = (a.display_name ?? '').localeCompare(b.display_name ?? '');
        break;
      case 'item_count':
        comparison = b.item_count - a.item_count;
        break;
      case 'popular':
        comparison = b.in_collections.length - a.in_collections.length;
        break;
      default:
        break;
    }
    return sortOrder === 'asc' ? -comparison : comparison;
  });

  return sorted;
}
