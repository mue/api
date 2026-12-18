const item = (
  type: string,
  name: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  id: `id-${name}`,
  name,
  display_name: name[0].toUpperCase() + name.slice(1),
  author: 'mue',
  type,
  item_count: 10,
  in_collections: [],
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
  ...overrides,
});

// a small but complete marketplace manifest
export const manifest = {
  _id_index: {
    'id-coastal': 'photo_packs/coastal',
    'id-mountain': 'photo_packs/mountain',
    'id-haiku': 'quote_packs/haiku',
    'id-dark': 'preset_settings/dark',
  },
  collections: {
    'mue-picks': {
      name: 'mue-picks',
      display_name: 'Mue Picks',
      items: ['photo_packs/coastal', 'quote_packs/haiku'],
    },
  },
  curators: { mue: ['photo_packs/coastal', 'quote_packs/haiku', 'preset_settings/dark'] },
  photo_packs: {
    coastal: item('photo_packs', 'coastal', {
      in_collections: ['mue-picks'],
      created_at: '2024-03-01T00:00:00Z',
    }),
    mountain: item('photo_packs', 'mountain', { author: 'other', language: 'en' }),
  },
  quote_packs: {
    haiku: item('quote_packs', 'haiku', {
      in_collections: ['mue-picks'],
      language: 'en',
      created_at: '2024-02-01T00:00:00Z',
    }),
  },
  preset_settings: {
    dark: item('preset_settings', 'dark'),
  },
};
