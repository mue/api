import type { DB } from '@/db';

export interface Env {
  cache: KVNamespace;
  DB: D1Database;
  UNSPLASH_REFERRAL: string;
  PEXELS_COLLECTION: string;
  SPONSORS_NAME: string;
  UNSPLASH_TOKEN: string;
  PEXELS_TOKEN: string;
  MAPBOX_TOKEN: string;
  OPENWEATHER_TOKEN: string;
}

export interface AppEnv {
  Bindings: Env;
  Variables: {
    db: DB;
    version: number;
    language: string;
    manifest: Manifest;
  };
}

// Shapes of the data published by mue/marketplace; only the fields the API reads are typed.
export interface ManifestItem {
  id: string;
  name: string;
  display_name?: string;
  author: string;
  language?: string;
  keywords?: string[];
  category_tags?: string[];
  in_collections: string[];
  item_count: number;
  created_at: string;
  updated_at: string;
  isDark?: boolean;
  isLight?: boolean;
  type?: string;
  [key: string]: unknown;
}

export interface ManifestCollection {
  name: string;
  display_name?: string;
  items?: string[];
  [key: string]: unknown;
}

export type ItemCategory = 'preset_settings' | 'photo_packs' | 'quote_packs';

export interface Manifest extends Record<ItemCategory, Record<string, ManifestItem>> {
  collections: Record<string, ManifestCollection>;
  curators: Record<string, string[]>;
  _id_index: Record<string, string>;
}

export interface SearchIndexItem {
  display_name?: string;
  keywords?: string[];
  category_tags?: string[];
  author?: string;
  search_text?: string;
  [key: string]: unknown;
}

export interface Stats {
  recent_items: ManifestItem[];
  [key: string]: unknown;
}
