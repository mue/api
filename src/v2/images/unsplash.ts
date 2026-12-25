import { HTTPException } from 'hono/http-exception';

import { safeFetchJson } from '@/util/fetch';
import { UNSPLASH_API } from '@/constants';

import type { Env } from '@/types';

interface UnsplashPhoto {
  id: string;
  blur_hash: string | null;
  color: string | null;
  description: string | null;
  downloads?: number;
  likes: number;
  views?: number;
  exif?: { model?: string | null };
  location?: {
    name?: string | null;
    position?: { latitude?: number | null; longitude?: number | null };
  };
  urls: { raw: string };
  links: { html: string };
  user: { name: string; links: { html: string } };
}

export const NAMED_COLLECTIONS: Record<string, string> = {
  animals: 'nJDnd_8TN_g',
  architecture: 'e9-QAhrwZ5Q',
  landscapes: 'SxeKQtPuR0U',
  plants: 'y15m5OvaD98',
};

const sizes: Record<string, string> = {
  original: '',
  high: '&w=3840',
  normal: '&w=1920',
  datasaver: '&w=1280',
};

const describe = (photo: UnsplashPhoto, quality: string, env: Env) => {
  const ref = `?utm_source=${env.UNSPLASH_REFERRAL}&utm_medium=referral`;

  return {
    blur_hash: photo.blur_hash,
    camera: photo.exif?.model ?? null,
    category: null,
    colour: photo.color,
    description: photo.description ?? null,
    downloads: photo.downloads,
    file: photo.urls.raw + '&q=80&auto=format' + sizes[quality],
    id: photo.id,
    likes: photo.likes,
    location: {
      latitude: photo.location?.position?.latitude ?? null,
      longitude: photo.location?.position?.longitude ?? null,
      name: photo.location?.name ?? null,
    },
    photo_page: photo.links.html + ref,
    photographer: photo.user.name,
    photographer_page: photo.user.links.html + ref,
    views: photo.views,
  };
};

const fetchRandom = async (query: URLSearchParams, env: Env) => {
  query.set('client_id', env.UNSPLASH_TOKEN);

  const data = await safeFetchJson<UnsplashPhoto | UnsplashPhoto[]>(
    `${UNSPLASH_API}/photos/random?${query.toString()}`,
    { signal: AbortSignal.timeout(5000) },
  );

  return (Array.isArray(data) ? data : [data]).filter((photo) => photo?.id);
};

const without = (query: URLSearchParams, key: string) => {
  const rest = new URLSearchParams(query);
  rest.delete(key);
  return rest;
};

export const getUnsplashImage = async (query: URLSearchParams, quality: string, env: Env) => {
  const excludedIds = new Set(
    (query.get('exclude') || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  );
  const single = without(query, 'exclude');

  if (excludedIds.size > 0) {
    single.set('count', String(Math.min(30, Math.max(10, excludedIds.size + 4))));
  }

  const [source] = splitSources(single);
  const photos = await fetchRandom(source, env);
  const selected = photos.find((photo) => !excludedIds.has(photo.id)) ?? photos[0];

  if (!selected) {
    throw new HTTPException(503, { message: 'No image returned from Unsplash' });
  }

  return describe(selected, quality, env);
};

/** Unsplash only takes topics or collections, so someone who picked both gets some of each. */
function splitSources(query: URLSearchParams): [URLSearchParams, ...URLSearchParams[]] {
  if (!query.get('topics') || !query.get('collections')) {
    return [query];
  }

  const both: [URLSearchParams, URLSearchParams] = [
    without(query, 'collections'),
    without(query, 'topics'),
  ];

  return Math.random() < 0.5 ? both : [both[1], both[0]];
}

export const getUnsplashImages = async (
  query: URLSearchParams,
  quality: string,
  count: number,
  env: Env,
) => {
  const sources = splitSources(without(query, 'exclude'));
  const each = Math.ceil(count / sources.length);

  const answers = await Promise.allSettled(
    sources.map((source) => {
      source.set('count', String(each));
      return fetchRandom(source, env);
    }),
  );

  const photos = answers.flatMap((answer) => (answer.status === 'fulfilled' ? answer.value : []));

  if (photos.length === 0) {
    throw new HTTPException(503, { message: 'No image returned from Unsplash' });
  }

  return photos.slice(0, count).map((photo) => describe(photo, quality, env));
};

interface UnsplashCollection {
  id: string;
  title: string;
  total_photos: number;
  cover_photo?: { urls?: { small?: string }; color?: string | null } | null;
  user?: { name?: string };
}

const summarise = (collection: UnsplashCollection) => ({
  id: collection.id,
  title: collection.title,
  count: collection.total_photos,
  cover: collection.cover_photo?.urls?.small ?? null,
  colour: collection.cover_photo?.color ?? null,
  author: collection.user?.name ?? null,
});

const DAY = { cf: { cacheTtl: 86400, cacheEverything: true } };

export const searchCollections = async (text: string, env: Env) => {
  const query = new URLSearchParams({
    query: text,
    per_page: '12',
    client_id: env.UNSPLASH_TOKEN,
  });

  const data = await safeFetchJson<{ results?: UnsplashCollection[] }>(
    `${UNSPLASH_API}/search/collections?${query.toString()}`,
    { ...DAY, signal: AbortSignal.timeout(5000) } as RequestInit,
  );

  return (data.results ?? []).filter(({ total_photos }) => total_photos > 0).map(summarise);
};

export const getCollection = async (id: string, env: Env) => {
  const data = await safeFetchJson<UnsplashCollection>(
    `${UNSPLASH_API}/collections/${encodeURIComponent(id)}?client_id=${env.UNSPLASH_TOKEN}`,
    { ...DAY, signal: AbortSignal.timeout(5000) } as RequestInit,
  );

  return summarise(data);
};
