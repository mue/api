-- Minimal rows for running the Bruno collection against a local database.
INSERT OR IGNORE INTO images (id, camera, category, colour, location_data, location_name, photographer, pun, version, blur_hash)
VALUES
  ('f358ea3f462c42a3bc0acdfea88816a4', 'Canon EOS R5', 'landscapes', '#4a6b8a', '{"latitude":51.5,"longitude":-0.12}', 'London, UK', 'Test Photographer', 1000, 1, 'LEHV6nWB2yk8pyo0adR*.7kCMdnj'),
  ('a1b2c3d4e5f60718293a4b5c6d7e8f90', 'Sony A7', 'architecture', '#8a6b4a', NULL, 'Paris, France', 'Another Photographer', 1001, 1, NULL);

INSERT OR IGNORE INTO quotes (id, author, author_occupation, language, quote)
VALUES ('seed-en', 'Ada Lovelace', 'Mathematician', 'en', 'That brain of mine is something more than merely mortal.');

INSERT OR IGNORE INTO old_quotes (id, author, author_occupation, language, quote)
VALUES
  ('seed-old-en', 'Ada Lovelace', 'Mathematician', 'English', 'That brain of mine is something more than merely mortal.'),
  ('seed-old-fr', 'Victor Hugo', 'Writer', 'Français', 'Rien n''est plus puissant qu''une idée dont l''heure est venue.');
