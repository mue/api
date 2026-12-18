import { Hono } from 'hono';

import { getCollection, getCollections, getFeatured } from '@/v2/marketplace/collections';
import { getItem, getItems } from '@/v2/marketplace/items';
import { incrementItemView } from '@/v2/marketplace/analytics';

import type { AppEnv } from '@/types';

export default new Hono<AppEnv>()
  .get('/collection/:collection', (c) => getCollection(c))
  .get('/collections', (c) => getCollections(c))
  .get('/featured', (c) => getFeatured(c))
  .get('/item/:category/:item', (c) => getItem(c))
  .post('/item/:category/:item/view', (c) => incrementItemView(c))
  .get('/items/:category', (c) => getItems(c));
