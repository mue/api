import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';

import app from '@/handler';

import { createEnv, seed, stubFetch } from '../../helpers';

let env: ReturnType<typeof createEnv>['env'];
let sqlite: ReturnType<typeof createEnv>['sqlite'];
let asked: URL[];

const photo = (id: string) => ({
  id,
  blur_hash: null,
  color: '#123456',
  description: null,
  likes: 1,
  urls: { raw: `https://images.unsplash.com/${id}?a=1` },
  links: { html: `https://unsplash.com/photos/${id}` },
  user: { name: 'Ada', links: { html: 'https://unsplash.com/@ada' } },
});

const collection = {
  id: 'abc',
  title: 'Misty forests',
  total_photos: 12,
  cover_photo: { color: '#0a0', urls: { small: 'https://images.unsplash.com/cover' } },
  user: { name: 'Ada' },
};

const answer = (url: URL): unknown => {
  if (url.pathname === '/search/collections') {
    return { results: [collection, { ...collection, id: 'empty', total_photos: 0 }] };
  }

  if (url.pathname.startsWith('/collections/')) {
    return collection;
  }

  const count = Number(url.searchParams.get('count'));
  const from = url.searchParams.get('topics') ?? url.searchParams.get('collections');

  return count
    ? Array.from({ length: count }, (_, index) => photo(`${from}-${index}`))
    : photo(`${from}`);
};

beforeEach(() => {
  ({ env, sqlite } = createEnv());
  asked = [];

  stubFetch(
    mock((address: string) => {
      const url = new URL(address);
      asked.push(url);
      return Promise.resolve(Response.json(answer(url)));
    }),
  );
});

afterEach(() => mock.restore());

const get = async <T = unknown>(path: string) => {
  const res = await app.request(`/v2/images${path}`, {}, env);
  return { status: res.status, body: (await res.json()) as T };
};

describe('GET /v2/images/unsplash', () => {
  it('returns one image by itself, from the usual collections', async () => {
    const { body } = await get<{ photographer: string }>('/unsplash');

    expect(body.photographer).toBe('Ada');
    expect(asked[0]!.searchParams.get('collections')).toContain('SxeKQtPuR0U');
  });

  it('asks only for the topic when one is chosen', async () => {
    await get('/unsplash?topics=nature');

    expect(asked[0]!.searchParams.get('topics')).toBe('nature');
    expect(asked[0]!.searchParams.has('collections')).toBe(false);
  });

  it('returns several images from one request', async () => {
    const { body } = await get('/unsplash?topics=nature&count=20');

    expect(body).toHaveLength(20);
    expect(asked).toHaveLength(1);
  });

  it('mixes topics and collections when both are chosen', async () => {
    const { body } = await get<Array<{ id: string }>>(
      '/unsplash?topics=nature&collections=abc&count=10',
    );
    const ids = body.map(({ id }: { id: string }) => id.split('-')[0]);

    expect(new Set(ids)).toEqual(new Set(['nature', 'abc']));
    expect(asked.every(({ searchParams: p }) => p.has('topics') !== p.has('collections'))).toBe(
      true,
    );
  });

  it('never returns more than 20', async () => {
    expect((await get('/unsplash?topics=nature&count=500')).body).toHaveLength(20);
  });
});

describe('GET /v2/images/unsplash/collections', () => {
  it('searches collections and leaves out empty ones', async () => {
    const { body } = await get('/unsplash/collections?query=Misty%20Forest');

    expect(asked[0]!.searchParams.get('query')).toBe('misty forest');
    expect(body).toEqual([
      {
        id: 'abc',
        title: 'Misty forests',
        count: 12,
        cover: 'https://images.unsplash.com/cover',
        colour: '#0a0',
        author: 'Ada',
      },
    ]);
  });

  it('needs something to search for', async () => {
    expect((await get('/unsplash/collections?query=%20')).status).toBe(400);
    expect(asked).toHaveLength(0);
  });

  it('looks up one collection, and refuses anything that is not an id', async () => {
    expect((await get<{ title: string }>('/unsplash/collections/abc')).body.title).toBe(
      'Misty forests',
    );
    expect((await get('/unsplash/collections/a%2Fb')).status).toBe(400);
  });
});

describe('GET /v2/images/random', () => {
  beforeEach(() => {
    seed(
      sqlite,
      'images',
      ['a', 'b', 'c'].map((id, pun) => ({ id, pun: pun + 1, category: 'plants', version: 1 })),
    );
  });

  it('returns one image by itself, or a list when a count is given', async () => {
    expect((await get<{ category: string }>('/random')).body.category).toBe('plants');

    const { body } = await get<Array<{ id: string }>>('/random?count=2&exclude=1');

    expect(body.map(({ id }: { id: string }) => id).sort()).toEqual(['b', 'c']);
  });
});
