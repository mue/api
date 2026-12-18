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

export const getUnsplashImage = async (query: URLSearchParams, quality: string, env: Env) => {
  query.set('client_id', env.UNSPLASH_TOKEN);
  const excludedIds = new Set(
    (query.get('exclude') || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  );
  query.delete('exclude');

  const ref = `?utm_source=${env.UNSPLASH_REFERRAL}&utm_medium=referral`;
  const size = sizes[quality];

  if (excludedIds.size > 0) {
    query.set('count', String(Math.min(30, Math.max(10, excludedIds.size + 4))));
  }

  const data = await safeFetchJson<UnsplashPhoto | UnsplashPhoto[]>(
    `${UNSPLASH_API}/photos/random?${query.toString()}`,
    {
      signal: AbortSignal.timeout(5000),
    },
  );
  const photos = Array.isArray(data) ? data : [data];
  const selected =
    photos.find((photo) => photo?.id && !excludedIds.has(photo.id)) ?? photos[0] ?? null;

  if (!selected) {
    throw new HTTPException(503, { message: 'No image returned from Unsplash' });
  }

  return {
    blur_hash: selected.blur_hash,
    camera: selected.exif?.model ?? null,
    category: null,
    colour: selected.color,
    description: selected.description ?? null,
    downloads: selected.downloads,
    file: selected.urls.raw + '&q=80&auto=format' + size,
    id: selected.id,
    likes: selected.likes,
    location: {
      latitude: selected.location?.position?.latitude ?? null,
      longitude: selected.location?.position?.longitude ?? null,
      name: selected.location?.name ?? null,
    },
    photo_page: selected.links.html + ref,
    photographer: selected.user.name,
    photographer_page: selected.user.links.html + ref,
    views: selected.views,
  };
};
