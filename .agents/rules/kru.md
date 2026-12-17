<!-- kru v0.287.0 · derived 2026-12-17 · `skills/setup/SKILL.md` to re-derive -->

## The seats

Load **`skills/lead/SKILL.md`** before building, reviewing, or dispatching a seat — it carries how the
team works.

| a slice in | goes to | derived from |
| --- | --- | --- |
| the Node server, route modules, and server domain logic | `kru:react-router-builder` | `react-router` 8.3.0 framework mode, `ssr: true`, `@react-router/fs-routes`, served on Node through `@remix-run/node-fetch-server` 0.13.3 — `packages/app/server`, `packages/app/src/server`, `packages/app/src/routes`, `packages/app/src/lib/server`, and remaining non-UI modules in `packages/app/src/lib` |
| a mail template | `kru:react-router-builder` | the seat that sends it, from `packages/app/src/lib/server/email`; `packages/emails/src` and `packages/emails-preview/emails` — React rendered by `@react-email/render` 2.1.0 into inline styles a mail client can read, every value converted by `packages/emails/src/tokens.ts` and swept by `packages/emails/src/raw-values.spec.ts` |
| a React component | `kru:react-ui-builder` | `packages/operator/src`, `packages/app/src/lib/admin`, `packages/app/src/lib/donate`, `packages/app/src/lib/supporter`, `packages/app/src/lib/rich-text`, `packages/app/src/lib/error-state.tsx`, `packages/gallery/src`; primitives are `@ark-ui/react` 5.39.2, editor is `@tiptap/*` 3.31.3 |
| the donation form's element | `kru:web-components-builder` | `packages/form` — custom element with a shadow root pasted into a page we do not own; `xstate` 5.32.5 runs its flow, `@zag-js/*` 1.43.3 drives combobox/select, `@stripe/stripe-js` 9.12.1 and `@paypal/paypal-js` 11.0.1 are the two processors' client halves |
| the database file, its driver, migrations | `kru:turso-specialist` | `@libsql/client` 0.18.0 under `drizzle-orm` 0.45.2 (`drizzle-orm/libsql`) on a local `file:` URL — `packages/app/src/lib/server/db`, `packages/app/migrations`, and `packages/app/scripts/migrate.ts`, `packages/app/scripts/seed.ts`, `packages/app/scripts/backup.ts`; **libSQL is this seat's, never `kru:sqlite-architect`'s, though the file is plain SQLite** |
| operator and build CLI scripts | `kru:node-developer` | Node scripts invoked by a person or build — `packages/app/scripts/provision.ts`, `packages/app/server/provision-main.ts`, `packages/app/scripts/doctor.js`, `packages/app/scripts/setup-webhook.ts`, `packages/app/scripts/stage-embed.js`, `scripts/design-check.mjs` |
| the container image, compose, and Fly config | `kru:fly-platform-engineer` | `Dockerfile` (`# check=error=true`, built by CI's `docker-build`), `compose.yaml`, `.dockerignore`, `fly.toml` |
| money on Stripe | `kru:stripe-specialist` | `stripe` 22.4.0 — `packages/app/src/lib/server/payments/stripe.ts`, `packages/app/src/routes/api.stripe.webhook.ts`, `packages/operator/src/stripe` |
| money on PayPal and Venmo | `kru:paypal-specialist` | `@paypal/paypal-server-sdk` 2.5.0 against the `PaymentProvider` port — `packages/app/src/lib/server/payments/paypal.ts`, `packages/app/src/routes/api.paypal.webhook.ts`, `packages/operator/src/paypal` |
| gifts from a donor-advised fund | `kru:chariot-specialist` | Chariot REST API over `fetch` and `<chariot-connect>` from Chariot's CDN against `PaymentProvider` — `packages/app/src/lib/server/payments/chariot.ts`, `packages/app/src/routes/api.chariot.webhook.ts`, `packages/operator/src/chariot` |
| crypto through NOWPayments | `kru:nowpayments-specialist` | NOWPayments REST API over `fetch` and WebCrypto HMAC-SHA512 IPN against `PaymentProvider` — `packages/app/src/lib/server/payments/nowpayments.ts`, `packages/app/src/routes/api.nowpayments.webhook.ts`, `packages/operator/src/nowpayments` |
| the books reaching QuickBooks Online | `kru:quickbooks-specialist` | Intuit Accounting API over `fetch` with a rotating OAuth refresh token (`quickbooksConnection`, `quickbooksSync`) — `packages/app/src/lib/server/accounting/quickbooks.ts`, `packages/app/src/lib/server/accounting/quickbooks-accounts.ts` |
| gifts reaching Zapier | `kru:zapier-specialist` | `zapier-platform-core` 19.1.0 and `zapier-platform-cli` 19.1.0 — `packages/zapier`, `packages/app/src/lib/server/zapier`, `packages/app/src/routes/zapier.ts`, `packages/app/src/routes/zapier.me.ts`, `packages/app/src/routes/zapier.hooks.ts`, `packages/app/src/routes/zapier.hooks.$id.ts`, `packages/app/src/routes/zapier.samples.$trigger.ts` |
| sign-in and sessions | `kru:better-auth-specialist` | `better-auth` 1.6.35 and `@better-auth/oauth-provider` 1.6.35 — `packages/app/src/lib/server/auth`, `packages/app/src/routes/oauth2.authorize.ts`, `packages/app/src/routes/oauth2.token.ts`, `packages/app/src/routes/oauth2.jwks.ts`, `packages/app/src/routes/[.]well-known.openid-configuration.ts` |
| the workspace graph, Biome, CI, local Vite plugin | `kru:toolchain-engineer` | `pnpm-workspace.yaml` and its catalog, `@biomejs/biome` 2.5.9 (`biome.jsonc`), `tsconfig.base.json`, `.github/workflows/ci.yml`, `packages/app/vite/route-files.ts`; no Turborepo, no Vite+ |
| a coverage sweep, a red or flaky suite | `kru:test-writer` | decided 2026-10-19 · setup; a builder's own red-green specs stay with that builder |
| **skills** | `drizzle` · `zod` · `conform` · `xstate` · `react-email` · `vitest` · `api-design` | `drizzle-orm` 0.45.2; `zod` 4.4.3 and `@conform-to/react` 1.21.1 (`packages/app`); `xstate` 5.32.5 (`packages/form`, `packages/app`); `react-email` 6.9.3 (`packages/emails-preview`) and `@react-email/render` 2.1.0 (`packages/emails`); `vitest` 4.1.10 across packages and `@vitest/browser-playwright` 4.1.10 in `packages/form` (v4 forks apply); `api-design` for `/api/v1`, `/integrations/v1`, `/connector/v1`, `integrations.openapi[.]json.ts`, Zapier keys, and outbound webhooks |
| **verify** | `pnpm exec biome format . && pnpm lint && pnpm check` | `.github/workflows/ci.yml` (`checks` job), mirrored in `.agents/skills/verify/SKILL.md` |
| **mcp** | `better-auth` | required by `kru:better-auth-specialist` (`SOURCES.md`), declared in `.mcp.json`; wire per harness (no Turso plugin, since the database is a local file rather than Turso Cloud) |

**test** — `AGENTS.md` → Commands puts a full `pnpm test` at ~5 min on a 4-core machine (`packages/app` holds 243 `db`, 108 `dom`, and 206 `server` spec files; `packages/form`'s `test:browser` runs 11 Chromium specs). Scope a run to the files the slice touched (`pnpm --filter @better-giving/app exec vitest --run <path>`).

A slice reaching a stack no seat above covers is a question for the user, naming the seat it would
need — never a nearby seat pressed into the gap.
