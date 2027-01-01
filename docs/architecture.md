# Architecture

Run a separate deployment with its own database for each nonprofit.

One Node process serves the app with React Router’s server-side rendering. Keep a single replica. A second process would apply its own rate limits, serve stale cached responses and start the same background jobs. See [Deployment](../DEPLOY.md#flyio) for the Fly.io configuration.

The database is one SQLite file, opened with `@libsql/client` on a `file:` URL. `createClient` and `PRAGMA journal_mode = WAL` are in `packages/app/src/lib/server/db/open.ts`. `DATABASE_URL`, `PORT`, and `HOST` for a container come from `compose.yaml` or `fly.toml`. WAL needs a local disk.

## Packages

| path | what it is |
| --- | --- |
| `packages/app` | The server: `/`, `/admin`, `/{slug}`, `/api/v1`, sign-in, the database, the ledger, payments, mail, background work |
| `packages/form` | The embeddable donation element. A permanent public contract |
| `packages/operator` | Shared components and tokens for `/admin` and the gallery |
| `packages/emails` | Mail templates, rendered to strings by the app |
| `packages/emails-preview` | Dev-only preview of those templates |
| `packages/gallery` | Dev-only component gallery |
| `packages/zapier` | The Zapier integration, pushed with its own CLI |
| `packages/wordpress` | WordPress block and shortcode for embedding donation forms |

[Workspace](../AGENTS.md#workspace) describes the package boundaries that `biome.jsonc` enforces.

## Money and books

Charges go to the organisation's processor. The app holds the keys and does not custody the funds. Card, PayPal, donor-advised fund, and crypto each sit behind `PaymentProvider` (`packages/app/src/lib/server/payments/provider.ts`). Mail sits behind `EmailProvider`.

The ledger (`packages/app/src/lib/server/ledger/posting.ts`) is the only module that inserts. A total is a `SUM` at read time (`packages/app/src/lib/server/pages/goal.ts`). A processor payout to the organisation's bank is not an event this deployment receives: the gift stays in a processor holding account until someone records the transfer from the bank feed (`packages/app/src/lib/server/accounting/provider.ts`).

A receipt is the email in `packages/emails/src/templates/receipt.tsx`. The organisation details it prints are the ones in `packages/app/src/lib/server/org/receipt-fields.ts`, plus the message to donors when one is saved.

## Routes

| Route | Purpose |
| --- | --- |
| `/admin` | Staff dashboard |
| `/` | Public donation page. `/donate` redirects here. |
| `/{slug}` | Public campaign page |
| `/api/v1` | Public donation form API |
| `/integrations/v1` | Read-only API for systems with an API key |
| `/connector/v1` | Better Giving connector for Claude and ChatGPT |

See [route boundaries](../AGENTS.md#boundaries) for authentication, CORS and spam checks.

Configuration values are environment variables (`docs/configuration.md`, `.env.example`). The rules for changing this system are `AGENTS.md` and [`CONTRIBUTING.md`](../CONTRIBUTING.md).
