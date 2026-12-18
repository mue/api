CREATE TABLE IF NOT EXISTS images (
  id TEXT PRIMARY KEY,
  camera TEXT DEFAULT 'landscapes',
  created_at TEXT,
  location_data TEXT,
  location_name TEXT,
  photographer TEXT,
  category TEXT,
  original_file_name TEXT,
  colour TEXT NOT NULL DEFAULT '#000000',
  pun INTEGER NOT NULL UNIQUE,
  version INTEGER NOT NULL DEFAULT 1668190000,
  blur_hash TEXT
);

CREATE TABLE IF NOT EXISTS quotes (
  id TEXT PRIMARY KEY,
  author TEXT,
  author_occupation TEXT,
  language TEXT,
  quote TEXT
);

CREATE TABLE IF NOT EXISTS old_quotes (
  id TEXT PRIMARY KEY,
  author TEXT,
  quote TEXT,
  language TEXT,
  author_occupation TEXT
);

CREATE TABLE IF NOT EXISTS marketplace_analytics (
  item_id TEXT NOT NULL,
  category TEXT NOT NULL,
  views INTEGER DEFAULT 0,
  downloads INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (item_id, category)
);

CREATE INDEX IF NOT EXISTS idx_images_category ON images(category);
CREATE INDEX IF NOT EXISTS idx_quotes_language ON quotes(language);
CREATE INDEX IF NOT EXISTS idx_marketplace_analytics_views ON marketplace_analytics(views);
CREATE INDEX IF NOT EXISTS idx_marketplace_analytics_downloads ON marketplace_analytics(downloads);
