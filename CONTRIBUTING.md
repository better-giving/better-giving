# Contributing

This file is for changing the code. Running it is [the README](README.md). A host or Fly.io is [Deployment](DEPLOY.md). What the system is made of is [Architecture](docs/architecture.md). The invariants are [`AGENTS.md`](AGENTS.md). Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Setup

Use Node 22.x from 22.22.0, 24.x from 24.11.0, or 26.0.0 and later. The root `package.json` pins pnpm 10.19.0 and lists the Node versions that support both React Router and Vite+. `.npmrc` sets `engine-strict`, so other versions fail `pnpm install`. If you have Corepack, enable pnpm with `corepack enable`.

```sh
pnpm install
cp .env.example packages/app/.env                       # fill in ADMIN_PASSWORD at minimum
echo 'DATABASE_URL="file:local.db"' >> packages/app/.env
pnpm db:migrate
pnpm db:seed          # the registered name and EIN a live form needs
pnpm dev              # http://localhost:5321
```

- `pnpm dev` and the `db:*` commands run inside `packages/app` and read `packages/app/.env` (`node --env-file-if-exists=.env`). The root `.env` is what Compose reads, and `pnpm dev` never reads it. A relative `file:` URL is relative to `packages/app`.
- `pnpm dev` runs no background work, so the local database is written by nobody but you.
- A glibc host only. `pnpm-workspace.yaml`'s `ignoredOptionalDependencies` skips the libSQL musl bindings everywhere, so on Alpine or another musl Linux the driver has no native binding and the first database open fails.
- `pnpm install` runs `prepare`: route typegen.
- To test the embed, run `pnpm run build` before starting `pnpm dev`. After changing the form, rebuild, restart the dev server and reload the page with the browser cache disabled. The server indexes static files at startup and browsers can cache `/embed.js` for five minutes. Keep the staging step before `vp build` in `packages/app/package.json` or the build can succeed with a missing or outdated `/embed.js`.

## Dev servers

| command            | what                                    | port        |
| ------------------ | --------------------------------------- | ----------- |
| `pnpm dev`         | the app: `/admin`, `/api/v1`, and the Home page at `/`              | 5321        |
| `pnpm run gallery` | every `packages/operator` component     | 5323        |
| `pnpm run form`    | the donation form against fixtures      | 5324        |
| `pnpm run emails`  | the mail templates                      | 5327        |

**Form dev page**: fixtures answer the config read, payment surface and spam check stubbed, with no network. State lives in the query string, so a card worth showing somebody is a link.

**Gallery**: real components against the real stylesheets. A component's preview lands in the same change as the component: `packages/gallery/src/previews/` is globbed, so registration is the file existing.

## The workspace

Commands run from the root. What each package is, and which may import which, is [Architecture](docs/architecture.md). `pnpm run check` and `pnpm test` fan out one package at a time (`--workspace-concurrency=1` on those scripts in the root `package.json`, because parallel suites oversubscribe the machine).

## CI

`.github/workflows/ci.yml` gates a push to `main` and every pull request, and it is the only quality gate: nothing gates a local commit. Four independent jobs, each its own check: `checks` (a non-writing `biome format`, `lint`, `check`), `test`, `browser-test` (`packages/form`'s `test:browser`, real Chromium, two CSS properties a lightweight DOM cannot see), `docker-build` (the root `Dockerfile`, built and discarded).

## Tests

- **Anything touching the database is a `*.db.spec.ts`**: a real libSQL file per spec file, in a temp directory, with the committed `migrations/` applied (`src/lib/server/db/database.testing.ts`). Everything else is a `*.spec.ts` in the node `server` project. `packages/app` also has a happy-dom `dom` project (`*.dom.spec.tsx`) for mounted-screen presses.
- **NOWPayments' notifications never reach `pnpm dev`.** Each payment names its own callback address and NOWPayments posts to it from outside, so nothing arrives on localhost and there is no sandbox this app calls. The crypto settle path is tested only against signed fixture bodies (`api.nowpayments.webhook.db.spec.ts`), and its first real notification is on a deployment.
- **Never stand in for the database.** The properties worth asserting (STRICT rejects a float, `batch()` rolls back, UNIQUE refuses a redelivered webhook) are the database's own; a hand-rolled adapter only proves the adapter.
- **Assert the extended result code's name, never the prose, and through the error's `cause` when drizzle is in the path.** Drizzle rethrows with the real message demoted to `.cause`, so a bare `toThrowError(/SQLITE_CONSTRAINT_FOREIGNKEY/)` passes vacuously. Use `src/lib/server/db/rejection.testing.ts`.

## The design system

The token files and their headers are the whole of it. A screen writes no value not in the token file it dresses; each surface's raw-values spec gates it. Nothing checks prose or component unions against the stylesheets, so changing a closed set in `adm.css` means reading the components for what went stale; `pnpm run gallery` shows it in one scroll.

## Migrations

A migration reaches a database through `pnpm db:migrate` or Compose's `migrate` service, before the server starts, and on Fly the machine runs `node scripts/migrate.ts` before the server (`fly.toml`). It is a one-way door. `packages/app/src/lib/server/db/schema.ts`'s header argues every rule here. The client is `@libsql/client` 0.18.0, SQLite 3.45.1.

**`drizzle-kit generate` writes a draft.** Read every `.sql` before committing it:

- **Append `STRICT` by hand to every `CREATE TABLE`.** Drizzle cannot emit it and reports no drift. Without it `integer` is an affinity and a float reaches a money column. `strict.db.spec.ts` gates it. Put it on the table at birth, including a rebuild's `__new_` table.
- **Append new columns after `archived_at`, never reorder.** A column inserted mid-table makes drizzle emit a rebuild whose copy step `SELECT`s a column the old table lacks. This client is built with `DQS=0`, so that statement raises `no such column` and the migration rolls back. It does not write the column's name into the rows.
- **A rebuild takes these hand-edits**: swap `PRAGMA foreign_keys` for `defer_foreign_keys` (the emitted one is a no-op inside the migration's transaction, and where a file holds two rebuilds drizzle wraps only the first, and one deferral covers the file); put `STRICT` back on the `__new_` table; strip the outer backticks off a functional index; and where the table has a foreign key to itself, create the index on that column on the `__new_` table before the `DROP`, under a `__new_` name dropped after the rename (without it the drop is rows × rows). On this client a `RENAME` rewrites a `CHECK` that still says `"__new_<table>"`. A rebuild of `page` or `supporter_page` drops that table's two slug guard triggers with it, and drizzle-kit does not emit them: recreate them after the rename, as `supporterPage` in `schema.ts` names them. The other table's two read the one being rebuilt, and the rename refuses a trigger naming a table that is gone: drop those two before the `DROP TABLE` and recreate them with the rest.
- **A rebuild ends with the foreign key guard**, pasted as the last statements before the closing `PRAGMA defer_foreign_keys=false`:

  ```sql
  CREATE TABLE `__fk_guard` (`orphans` integer NOT NULL, CONSTRAINT "foreign_keys_point_at_nothing" CHECK("orphans" = 0)) STRICT;--> statement-breakpoint
  INSERT INTO `__fk_guard` (`orphans`) SELECT count(*) FROM pragma_foreign_key_check;--> statement-breakpoint
  DROP TABLE `__fk_guard`;--> statement-breakpoint
  ```

  - It goes after every copy, drop, rename, index drop and recreated trigger. The spec refuses any other statement between the guard's own `DROP TABLE` and the closing `PRAGMA defer_foreign_keys=false`; a statement after that line, such as a seed `INSERT`, is outside the rule.
  - That `=false` discards the violations deferred so far ([`pragma.c`](https://github.com/sqlite/sqlite/blob/version-3.45.1/src/pragma.c#L1134)), so a copy that loses a parent row commits its children orphaned unless something checks before the commit. The guard's `CHECK` fails on any foreign key pointing at nothing.
  - The guard is for a runner outside this repo that wraps a file in one transaction and runs no check. Here `applyMigrations` also runs `PRAGMA foreign_key_check` before each file commits, and [AGENTS.md](AGENTS.md) → Schema routes both commands that touch a production schema through it. For a guarded file the guard refuses first, since it runs inside the file: the error is `SQLITE_CONSTRAINT_CHECK` naming `foreign_keys_point_at_nothing`, and it names no table. Run `PRAGMA foreign_key_check` on a scratch copy of the database to list the tables.
  - The guard refuses only where the runner wraps the whole file in one transaction and rolls it back on the first error. A failed `CHECK` aborts only its own statement, so a runner that carries on past it commits the orphans; a bare `sqlite3 <db> < file.sql` autocommits each statement, so it is not covered.
  - A connection with [`PRAGMA ignore_check_constraints`](https://sqlite.org/pragma.html#pragma_ignore_check_constraints) on enforces no `CHECK`, so the guard passes and the orphans commit even inside one transaction. D1's [SQL statements](https://developers.cloudflare.com/d1/sql-api/sql-statements/) page lists that pragma as supported.
  - Its cover on the Cloudflare flavor's wrangler is partly unverified. Wrangler `4.171.0` sends a migration file and its `d1_migrations` insert as one query ([`buildMigrationQuery`](https://github.com/cloudflare/workers-sdk/blob/wrangler%404.171.0/packages/wrangler/src/d1/migrations/helpers.ts#L334)), posted as one `db.batch()` locally ([`execute.ts`](https://github.com/cloudflare/workers-sdk/blob/wrangler%404.171.0/packages/wrangler/src/d1/execute.ts#L349)) and as one `/query` request remotely ([`execute.ts`](https://github.com/cloudflare/workers-sdk/blob/wrangler%404.171.0/packages/wrangler/src/d1/execute.ts#L510-L520)), and its `d1 migrations apply` help text says a migration that errors "will be rolled back" ([`apply.ts`](https://github.com/cloudflare/workers-sdk/blob/wrangler%404.171.0/packages/wrangler/src/d1/migrations/apply.ts#L32)). That help text is a CLI message, not a D1 guarantee. Locally, D1's [Worker API](https://developers.cloudflare.com/d1/worker-api/d1-database/) page says a batch runs in one SQLite transaction. Remotely, its [foreign keys](https://developers.cloudflare.com/d1/sql-api/foreign-keys/) page says D1 runs every query inside an implicit transaction, but wrangler's comment at that request says the query API splits multi-statement SQL on `;` server-side, and no D1 page says the split statements share one transaction. Nor is the form the guard reads from confirmed: D1's [SQL statements](https://developers.cloudflare.com/d1/sql-api/sql-statements/) page lists the bare `PRAGMA foreign_key_check` and not the table-valued `pragma_foreign_key_check`; if D1 refuses that form, every guarded file fails there, orphans or not. Before the first guarded file ships, applying one on that flavor that orphans a row, then checking the file left nothing behind, settles both.
  - Keep its `INSERT` plain: `OR IGNORE` skips the refused row and passes.
  - The check reads the whole database, so a foreign key already pointing at nothing before the file ran fails it too.
  - It cannot see a row a `CASCADE` deleted or a column a `SET NULL` cleared with the dropped table, since neither leaves an orphan; `strict.db.spec.ts` keeps every foreign key `NO ACTION` on delete except the `auth_session.user_id` and `auth_account.user_id` cascades.
  - `0000_initial_schema.sql` carries no guard. `rebuild-guard.db.spec.ts` gates it for every rebuild file after that one, found by `__new_` or `RENAME TO`.
- **Never drop a `.sql` into `migrations/` by hand.** Unregistered in `meta/_journal.json`, the next `generate` collides with it. Data-only → `drizzle-kit generate --custom`; DDL → schema change + plain `generate`, then hand-edit.
- **Reference data ships as an idempotent migration, never a seed script**: the migration is the only path that always reaches a fork.
- **Never renumber or rename an applied migration.** The migrate command records applied files by filename, no checksum. A rename re-runs an old file (`table … already exists`); reusing a recorded filename is worse: it no-ops, and the deployment silently keeps an unmigrated schema under a green deploy.
- **The chain squashes into `0000_initial_schema.sql`, and that name never changes.** The migrate command applies only files it has no record of, so a deployment that already ran the name skips the rewritten file and keeps the schema it has, while a fresh one lands on the same schema in a single apply. That file's own header carries the rest.
- **A migration's comments are frozen with its filename**, with one carve-out: `0000_initial_schema.sql` is rewritten in place by every squash, so it states the schema as it stands. Nothing distinguishes a reworded sentence from a loosened constraint against a file already run on somebody's database. Where a comment disagrees with the code, the code is current.

## Troubleshooting

**Pages that read a table 500.** A database the migrations never reached fails every loader that reads a table, `/admin` and `/` included, typically after pulling a branch with a new migration, or when `DATABASE_URL` names a different file from the one you migrated. Fix:

```sh
pnpm db:migrate
```

Same symptom after editing or renaming an applied migration file. Start the local database again (safe, nothing else reads it):

```sh
rm -f packages/app/local.db packages/app/local.db-wal packages/app/local.db-shm
pnpm db:migrate && pnpm db:seed
```
