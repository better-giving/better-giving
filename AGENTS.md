# better-giving

Self-hosted donation platform. One deployment serves one organisation; a fork is how a second organisation gets one.

Read .agents/rules/kru.md for Kru seats, skills, MCPs, and verify gates.

File headers still hold the argument for a rule about that file.

## Design system

- Components and tokens come from the Better Giving design registry (better-giving/design-system, served at https://design.better.giving/registry) through the `bg-design` CLI. `bg-design.json` at the repo root lists every copied item and its folder, and `packages/form/bg-design.json` lists the donation form's own copies; those copied files are this repo's design system, and CI's `pnpm design:check` fails when one is edited or missing, and warns when one is behind the registry. Take values from them and never invent a token, color or variant.
- The doop canvas `_gTDOwL8my` (https://doop-justin.fly.dev/c/_gTDOwL8my) and its guidelines doc `better-giving-design-system` are a picture of the registry. When they disagree, the registry wins.
- A part the registry lacks is a registry gap for the design-system PM, not something to draw or build ad hoc.
- Contrast: the registry uses the official Radix 12-step scale and keeps each step's role (6–8 borders, with the focus ring on step 8 of Radix's focus-ring steps 7–8; 9–10 solid fills; 11–12 text), and judges contrast in APCA (Lc). Don't move a step, add a color or override a token to reach a WCAG contrast ratio, and decline review findings that ask for one. This covers text, non-text and focus indicators alike: never use or cite WCAG contrast ratios, including WCAG 1.4.3, 1.4.11 and 2.4.13. Report an APCA miss to this repo's PM, who files it as a registry gap for the design-system PM.

**Browser Support:** Baseline Widely available

## Stack

- The root `package.json` sets `engines.node` to the range React Router and Vite+ both support. Check both packages when changing it.
- The donation form is a custom element. Browser specs use Playwright in `packages/form`.
- The app is a Node server (`packages/app/server/index.ts`) in one container (`Dockerfile`, `compose.yaml`) against one libSQL database file.
- Payments and books each sit behind their own port. Chariot, NOWPayments, and QuickBooks use `fetch`.
- Other package versions are the `pnpm-workspace.yaml` catalog.

Dependencies are exact: no `^`, no `~`, in either block (`.npmrc` `save-exact`).

## Workspace

Eight packages under `packages/*`, and the graph is `app → operator`, with `gallery → operator`, `emails → operator`, `app → form` and `app → emails ← emails-preview` beside them. `zapier` and `wordpress` reach no package and none reaches them. Biome's `noRestrictedImports` overrides refuse a relative import that crosses that graph. A module arrives in `packages/operator` by being promoted, never by being copied.

| path | what it is |
| --- | --- |
| `packages/app` | The deployed server. React Router, `ssr: true`: `/`, `/admin`, `/{slug}`, `/api/v1`, sign-in. Database, ledger, payments, mail send, background work. |
| `packages/operator` | Shared operator components and tokens, for `/admin` and the gallery. |
| `packages/form` | The embeddable donation element. A permanent public contract. |
| `packages/emails` | Mail templates, rendered to strings by the app. |
| `packages/emails-preview` | Dev-only preview of those templates. |
| `packages/gallery` | Dev-only component gallery (`pnpm run gallery`). Not an operator surface and never deployed. |
| `packages/zapier` | The Zapier integration, pushed with its own CLI. |
| `packages/wordpress` | The WordPress plugin (Gutenberg block and shortcode), packaged as a ZIP archive. |
| `packages/design` | Artboards on the machine that drew them. Gitignored. No design rule is written there. |

`packages/form/` and `packages/app/src/lib/forms/` are not the same thing. Everything in the package is a permanent contract; nothing in `forms/` is. Anything under `$lib/server/**` may import the package; the package imports nothing from the app. A value the app needs that `packages/form`'s `exports` map does not already name is a decision to widen that map, never a line added in passing.

Operator commands run at the repo root. The root `package.json` forwards them into `packages/app`. From inside a package the spelling is `pnpm -w run <script>`.

## Commands

Run from the repo root. These are the commands CI runs (`.github/workflows/ci.yml`). Done means the jobs in that workflow are green. An agent commit runs `.agents/skills/verify/SKILL.md` first (`.claude/skills` links there); nothing else gates a local commit.

`prepare` on that install generates route types.

| CI job | command |
| --- | --- |
| checks | `pnpm install --frozen-lockfile`, then `pnpm exec biome format .`, then `pnpm lint`, then `pnpm check` |
| test | `pnpm install --frozen-lockfile`, then `pnpm test` |
| browser-test | `pnpm install --frozen-lockfile`, then in `packages/form`: `pnpm exec playwright install --with-deps chromium`, then `pnpm --filter @better-giving/form test:browser` |
| docker-build | builds the root `Dockerfile` and pushes nothing |

- Format a path with `pnpm exec biome format --write <paths>`. CI's format check does not write.
- `pnpm design:check` runs in CI's test job after `pnpm test`, on Node 24, and needs the network: it fetches the registry's CLI and fails when a copied file was edited or is missing, and warns when one is behind the registry.
- `pnpm test` does not run `test:browser`.
- A full `pnpm test` is about five minutes on a 4-core machine. A one-file run is `pnpm --filter @better-giving/app exec vitest --run <path>`.
- Keep the order in `packages/app/package.json` for `pnpm build`. Build the form, stage its output in `packages/app/static/` with `packages/app/scripts/stage-embed.js`, then run `vp build`. The app build can succeed without staging and leave `/embed.js` missing or stale.
- `pnpm db:migrate`, `pnpm db:seed` and `pnpm db:backup <file>` act on the file `DATABASE_URL` names. Run from the root, they read `packages/app/.env`.
- Dev, when asked: `CONTRIBUTING.md` → Setup.

Tests are hermetic. They need no production secret and no network to a processor.

If `node_modules` is missing, run `bash .cursor/install.sh` from the repo root before lint, check, or test. It is idempotent and installs no production secrets.

## Cursor cloud

`.cursor/environment.json` runs `bash .cursor/install.sh` for `install` and for `start` (start no-ops when that file is absent). The script has to exit.

- `install` runs when Cursor builds a snapshot. Builds use the default branch (`main`). Until this file is on `main` and a build succeeds, a snapshot does not contain this install. An agent that boots from that snapshot (`reuse_then_checkout`) checks the branch out on top and does not run `install` again.
- `start` runs on every boot, after that checkout, including while the snapshot is still the one built from `main`. It is not waited on. If `node_modules` is still missing when you begin, the fallback under Commands applies.

The agent command shell sources no profile. `.cursor/install.sh` puts a supported Node ahead of `/exec-daemon/node` on PATH. If install fails, check `node -p process.versions.node` in that shell against the root `package.json`'s `engines.node`.

## Boundaries

**One operator surface.** The dashboard is `/admin` on a deployment. It always opens: no screen gates on setup, and none lists setup steps; a payment processor's own page links to its configuration guide while that processor isn't set up (`packages/app/src/lib/admin/payments/setup-steps.tsx`). A screen speaks only where something can't work, such as a donation form that can't take gifts (`packages/app/src/lib/server/forms/readiness.ts`).

Configuration values and processor keys are environment variables, set in `.env`, and no screen writes one. Organization, Settings (mail), Integrations (including QuickBooks) and Payments are the deployer's to change. Each route gates its own loader and action on `STAFF_USER_ID`, and `packages/app/src/lib/admin/destinations.ts` hides them from members. Members can manage campaigns, but only the deployer can turn supporter campaigns on or off in Campaigns. A new site for a form is the deployer's too, though the form screens open to members: a member can only select sites already used by a form (`packages/app/src/lib/admin/forms/origins-fields.tsx`), and a member's sites save carrying a new site answers not found (`saveOrigins` in `packages/app/src/routes/admin.forms.$id.tsx`). Where setup lives on the server, an admin screen links to the matching `docs/configuration.md` section through `packages/app/src/lib/deployment-wording.ts` (`packages/app/src/lib/deployment-wording.spec.ts` checks the anchors) instead of showing `.env` lines or CLI commands (nothing checks that). A screen members can open also says to ask whoever set up this site.

**One look, one source.** Every value comes from the design registry's copied files, listed in `bg-design.json` and `packages/form/bg-design.json` and never edited (`pnpm design:check`). Operator screens read them through the aliases in `packages/operator/src/styles/tokens.css`. The donation form reads its own copies through the private `--_` values in `packages/form/src/styles/tokens.css`, whose head lists where it cannot take a registry value. Faces are the one exception: plain Red Hat from `packages/operator/src/styles/fonts.css`, whose header says which surfaces it sets and why the registry's `fonts-red-hat` item does not replace it. The registry's `variables` imports no face sheet, so neither lock copies a font item. `/admin` derives no colour from a `--donate-*` seed or a `::part()` name, and no `/admin` screen gets a `*.browser.spec.ts`. A value the registry cannot express is a gap to report. A deliberate exception is a `raw-colour-ok:`, `raw-length-ok:`, or `type-ok:` note on the line, never a change to the gate.

**Payments** go through the `PaymentProvider` port, never a processor SDK directly (`sole-importer.spec.ts`). **Email** goes through the `EmailProvider` port. SMTP is the interface, on port 465 only (`packages/app/src/lib/server/email/smtp-config.ts`). Nothing selects a transport.

**Secrets** live only under `packages/app/src/lib/server/**` and are deploy-time, never rows in a settings table. Two carve-outs: a key the app mints for itself and a credential the app refreshes for itself (`quickbooksConnection` in `schema.ts`). Every configuration value is an environment variable, set in `.env` (`.env.example` names them).

**Storage.** One libSQL file is the database and there is no second one. `packages/app/src/lib/server/db/client.ts` and `open.ts` are the only modules that name the driver. Photos are the database's too. A page is a flat document in a JSON column. One container serves a deployment and is never scaled: the rate limiters, the response cache and the doorbells are in-process, and correct only while one process runs (`compose.yaml`). The response cache holds a capability or immutable bytes, never a total (`packages/app/src/lib/server/runtime/response-cache.ts`, `packages/app/src/lib/server/pages/goal.ts`). The config cache is a host's and never the server entry's: it holds config answers that change, each trailing the database by up to 60 seconds past the host's put, which lands after the response to the read that produced it, and its processor-sourced parts by up to five minutes more. An answer built on a processor read that failed is never put (`packages/app/src/lib/server/api/config-cache.ts`). A host running the app as more than one process passes ALTCHA a shared `signingSecret` and a shared `spendStore` (`createAltcha` in `packages/app/src/lib/server/api/altcha.ts`).

**Routes.** `/api/v1` is public and unauthenticated. Rate limiting is charged for every route under it by the layout middleware (`packages/app/src/routes/api.v1.ts`), except a config read a host's cache answers, which goes uncharged (`packages/app/src/lib/server/api/meter.ts`). The meter's refusals carry `access-control-allow-origin: *`, since they name no form (`refuseIfRateLimited` in `packages/app/src/lib/server/api/rate-limit.ts`). The prefix loader sends no CORS: the echo is one form's `allowed_origins`, and that address names no form. The public forms list (`packages/app/src/routes/api.v1.forms._index.ts`) lists live standalone forms' `id` and `name` only, owes CORS from the deduplicated `allowed_origins` across those live standalone forms plus the deployment's own origin, and owes no spam check. The config read owes CORS from the form's `allowed_origins` and owes no spam check (`packages/app/src/routes/api.v1.forms.$id.config.ts`). The challenge read owes the same CORS and hands out a single-use ALTCHA challenge (`packages/app/src/routes/api.v1.forms.$id.challenge.ts`). The ticker search owes the same CORS, owes neither a spam check nor amount bounds, answers from the stored list and never from sec.gov, and answers an empty list while the stock rail is off (`packages/app/src/routes/api.v1.forms.$id.tickers.ts`). The coin estimate owes the same CORS, owes neither a spam check nor amount bounds, prices only a coin the account can be paid in, charges each NOWPayments ask to a count of its own on `QUOTE_RATE_LIMITER`, and answers a null estimate rather than a refusal where it cannot price (`packages/app/src/routes/api.v1.forms.$id.estimate.ts`). The crypto status poll owes CORS and owes neither a spam check nor amount bounds (`packages/app/src/routes/api.v1.forms.$id.donations.$donationId.ts`). The approval read, made when PayPal's window closed without saying the donor approved, again before the next window is handed a gift, and every few seconds while a one-time PayPal or Venmo gift settles on screen, owes CORS and owes neither a spam check nor amount bounds: the PayPal id is the capability, it collects nothing, charges each read to a count of its own on `QUOTE_RATE_LIMITER`, answers a failed read with a refusal, never `unapproved`, answers `collected` once the money is taken, whatever this app has marked the gift, which ends the reads, and otherwise answers `declined` where PayPal refused the capture or this app has already marked the gift failed (`packages/app/src/routes/api.v1.forms.$id.approvals.$paymentToken.ts`). The submission owes CORS, an ALTCHA spam check, and amount bounds re-read from the form record, except on a stock pledge, which states shares and no amount (`packages/app/src/routes/api.v1.forms.$id.donations.ts`). The employer write owes CORS and owes neither a spam check nor amount bounds: its gift page token is the capability, and it mails the donor at most one pack (`packages/app/src/routes/api.v1.forms.$id.gifts.$token.employer.ts`). The pledge told press owes CORS and owes neither a spam check nor amount bounds: its pledge id is the capability, and it mails each joined member at most once per pledge (`packages/app/src/routes/api.v1.forms.$id.donations.$pledgeId.told.ts`). An `Origin` neither source names still gets the body: `Origin` is an attribution signal and never an authorization control (`packages/app/src/lib/server/api/cors.ts`). `/integrations/v1` is the read API an organisation's own systems call: key-authenticated, read-only, no CORS, and never under `/api/v1`. `/connector/v1` is the surface Better Giving's central Claude and ChatGPT connector calls, beside `/integrations/v1` and never under `/api/v1`. A deployment never needs the connector to work. Better-auth's router is never mounted, and no better-auth HTTP endpoint is served (`packages/app/src/lib/server/auth/index.ts`).

**Runtime.** Nothing built from configuration is a module-scope singleton. Work after the response goes to the process's deferred-work tracker (`packages/app/src/lib/server/runtime/deferred.ts`), which shutdown waits for. Background work runs on doorbells and there is no clock: a write that leaves work owed rings its job group, a delayed ring is a row in `job_doorbell` the process arms its timer from, and a daily sweep finds what a lost ring left (`packages/app/src/lib/server/background`). It rings in production only. The client address is the TCP peer unless `TRUSTED_PROXY_HEADER` names a proxy's header (`packages/app/src/lib/server/runtime/client-ip.ts`). The request body is read exactly once, by the endpoint that owns it. Reads are loaders; writes are actions or endpoints. The donation page loader, and the donation page editor's loader, write the page on first need (`packages/app/src/lib/server/pages/donation-page.ts`).

**Forms.** Every `/admin` action and every form-seeding loader parses through `packages/app/src/lib/server/conform.ts`. Every box a form states must arrive. An emptied repeater submits no key, and an unticked checkbox submits no key: for both, absence is the value. A body that nests a value is refused. Schemas stay flat.

**Schema.** Single-tenant: no `org_id`. No mechanism may let an org add a column. Migrations are never an app-boot side effect. Two commands touch a production schema, both through the one migrate module (`packages/app/src/lib/server/db/migrate.ts`): `packages/app/scripts/migrate.ts`, run as `pnpm db:migrate` or `docker compose run --rm migrate`, and the provision command, which applies pending migrations before it provisions (`node scripts/provision.ts` in the image, `pnpm db:provision` in a checkout).

## Never

- Never deploy, push an image, or migrate a database other than your own local file. A test deployment is still a deployment.
- Never commit a secret, a `.env`, or a database file. `.env.example` holds names and placeholders only.
- Never commit a deployment artifact: a deployed hostname, or an account or resource id.
- Never hand-edit an applied migration. The migrate command records applied files by filename and has no checksum, so a changed file does not re-run and a deployment keeps the old schema. A new file from `drizzle-kit generate` is a draft and is hand-edited before it is committed (`CONTRIBUTING.md` → Migrations: `STRICT`, column order, rebuild fixups). That edit happens before the file is applied, not after.
- Never renumber or rename a migration. A rename re-runs an old file; reusing a recorded filename no-ops. The chain squashes into `0000_initial_schema.sql`, and that name never changes. Never drop a `.sql` into `packages/app/migrations/` by hand.
- Never commit `pnpm-lock.yaml` edits made by hand, and never edit `.github/workflows/` without the task asking for it.
- Never gate on a command that does not pass.
- Never weaken a `sole-*.spec.ts` gate (ledger writer, refund writer, payment importer, recurring inserter, contact updater) to make a change compile.
- Never log or return a staff password, a processor key, a connector key, or a session token.
- Never add an `/admin` browser spec, a second database, an `org_id`, or a better-auth HTTP endpoint.
- Never add code, wording, an email or a preview for a site whose gifts are made to a fiscal sponsor. Such a site is a fork, and what only it needs lives there; a place it plugs into names no sponsor. `packages/app/src/no-sponsor.spec.ts` holds this.

## Ledger, gifts, and schema

The ledger (`packages/app/src/lib/server/ledger/posting.ts`) is the only module that may insert, gated by `sole-writer.spec.ts`. Every total is a `SUM` at read time, never a cached number (`packages/app/src/lib/server/pages/goal.ts`). Multi-row writes go in one atomic `batch()`; `Db` has no `transaction()`. No invariant is enforced by an atomic read-then-write.

A repeating gift's row is written by the first charge that settles, from `packages/app/src/lib/server/donations/collect.ts`, the only module that may insert into `recurring_plan`. The gift itself is recorded at authorization. The first settled charge claims that row rather than inserting a second. The app's server sends a processor no name a donor typed; the form sends Stripe and Chariot the donor's name and email from the browser (`packages/form/src/embed/stripe.ts`, `packages/form/src/embed/chariot.ts`). The donation path never gates on the recurring capability.

`drizzle-kit generate` writes a draft. Read every `.sql` before committing it. Append `STRICT` by hand to every `CREATE TABLE`. Append new columns after `archived_at`, never reorder. Reference data ships as an idempotent migration, never a seed script. A migration's comments are frozen with its filename, except `0000_initial_schema.sql`, which a squash rewrites in place. `CONTRIBUTING.md` → Migrations is the full list, including the rebuild hand-edits.

## Permanent contracts

A contract below is permanent by decision. Weigh a fix on its own merits.

- `v1`. Breaking changes ship as `v2` alongside.
- The element's public style surface: `--donate-*` seeds and `::part()` names. Everything derived from a seed is `--_`-prefixed and private. `packages/form/custom-elements.json` ships in the same commit as any change to that list.
- The element's public attributes stay primitive.
- The resume stamp `bg_donate_form` (`RESUME_FORM_PARAM` in `packages/form/src/embed/resume.ts`).

## Product surface

- Donor-facing pages are `/`, the deployment's public home page, and each live campaign at its own address. A donor page is on no form's `allowed_origins` (`packages/app/src/lib/server/pages/view.ts`). A gift there is a real gift on whatever keys the deployment holds. A form is pageless. Every form is on the deployment's own address by default, stored on no row and never removable: whatever says where a form is reads `formSites` (`packages/app/src/lib/forms/sites.ts`), so no screen has a state for a form with no site. A campaign address never shadows a route (`packages/app/src/lib/page/slug.ts`).
- A page holds content only. A campaign is drawn in the one layout its content picks: card, letter or feature (`packages/app/src/lib/page/shape.ts`), and the Donation page in the letter or the feature (`packages/app/src/lib/page/profile-shape.ts`). No screen or connector action sets a layout. `packages/app/src/lib/page/catalog.ts`'s `parsePage` is the only parser of a stored page.
- A deployment calls no AI model and binds no AI service.
- The repo contains no org-editable files.
- The form's flow logic imports no framework. One machine and one `v1` client under `packages/form/src/`.
- UI strings say what a fundraiser says. Schema table names never reach a screen.
- A button, link or menu label ends in `…` only while it reports work in progress, such as `Saving…`, never because it opens a question first. Nothing checks this.

## Comments

A comment states the rule, never the deliberation that produced it. It must be complete to someone holding only this repository. Anchor a claim to a file and line, a test name, `AGENTS.md`, `README.md`, `DEPLOY.md`, `CONTRIBUTING.md`, or a public URL. Comments are lowercase prose. Capitals are for acronyms, SQL keywords, `SQLITE_*` codes, env-var and constant names, and files spelled that way.

## Tests

`packages/app/vitest.config.ts` has three projects. Anything touching the database is a `*.db.spec.ts`: a real libSQL file per spec file, running the committed migrations. A `*.dom.spec.*` mounts a screen in happy-dom. Everything else is a `*.spec.ts` on plain Node. Assert the extended result code's name, never the prose, and through the error's `cause` when drizzle is in the path (`packages/app/src/lib/server/db/rejection.testing.ts`). Never stand in for the database with a hand-rolled adapter.
