<h1 align="center">Mue API</h1>

<p align="center">The photos, quotes, weather and marketplace data behind Mue.</p>

<p align="center">
  <a href="https://muetab.com/docs/api/introduction">Documentation</a> ·
  <a href="https://status.muetab.com">Status</a> ·
  <a href="https://discord.gg/zv8C9F8">Discord</a>
</p>

## Installing

See the [documentation](https://muetab.com/docs/development#api).

## Environment

Non-secret variables are in `wrangler.toml`.
Secrets are deployed with Wrangler but a `.dev.vars` file can be used in development:

```sh
IS_LOCAL_MODE=1
MAPBOX_TOKEN=
OPENWEATHER_TOKEN=
PEXELS_TOKEN=
UNSPLASH_TOKEN=
```

## Development

```sh
bun run dev           # local server on http://localhost:8787
bun test              # unit and route tests
bun run lint          # oxlint
bun run format        # oxfmt
bun run typecheck     # tsc
bun run db:setup:local  # apply migrations and seed the local database (once)
bun run test:e2e      # Bruno collection against the local server (needs `bun run dev`)
bun run test:e2e:all  # also the requests needing API tokens (needs a .dev.vars)
```

## Marketplace widgets

Mue 7.x can't install widgets, so `/v2/marketplace` leaves them out of every list that mixes
categories. Add `features=widgets` to get them: `/v2/marketplace/items/all?features=widgets`. Asking
for them by name, as in `/v2/marketplace/items/widgets`, always works.

## Share links

`share.muetab.com` sends everyone to `muetab.com/share`. The setup is after the `#`, which browsers
keep across the redirect and never send here.

## Database

The D1 schema lives in `db/` as numbered migrations, which the tests also load.

```sh
bunx wrangler d1 migrations create mue-content <name>      # new migration in db/
bunx wrangler d1 migrations apply mue-content --local      # apply to the local database
bunx wrangler d1 migrations apply mue-content --remote     # apply to production
```

The production database predates `migrations_dir`, so mark the existing migrations as applied once
before the first remote `apply` (otherwise `0002` fails on the existing `hearts` column):

```sh
bunx wrangler d1 execute mue-content --remote --command "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL); INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0000_initial.sql'), ('0001_image_analytics.sql'), ('0002_hearts_and_daily.sql');"
```

## Contributing

Read the [contributing guidelines](https://github.com/mue/.github/blob/main/CONTRIBUTING.md) and [Code of Conduct](https://github.com/mue/.github/blob/main/CODE_OF_CONDUCT.md). For help, join us on [Discord](https://discord.gg/zv8C9F8).

## License

[MIT](LICENSE)
