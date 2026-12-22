// the deploy-time values the app's config and auth readers take, the `.env` line that sets one,
// and the command that makes a changed `.env` take effect: the parts a refusal's fix sentence and a
// log line's `operatorFix` are built from.
//
// one list, and every value on it is an environment variable, set in `.env` (`.env.example` names
// them). no screen writes one (AGENTS.md → Boundaries).
//
// **it is here rather than beside the readers because it is one enumeration.** the deployment reads
// every name below and builds the instruction beside each one, and a second instruction list would
// be a name too many, a missing name, or a line spelled the other way round. docs/configuration.md
// → Every value is the operator's table, and it is wider: it also names values read outside the
// config and auth readers, such as `BETTER_GIVING_PORT` in `compose.yaml`.
//
// the list is asserted rather than reviewed:
// `packages/app/src/lib/server/config/deploy-split.spec.ts` pins the line built for a name and
// holds this list to `CONFIG_VAR_NAMES` and `AUTH_VAR_NAMES` in both directions.
//
// QuickBooks put five names on the list: the two keys, for the reason every other processor's
// keys are there, and `QUICKBOOKS_API_URL` beside them for the reason `CHARIOT_API_URL` is —
// which of Intuit's two addresses this deployment talks to is typed, because nothing here reads
// which deployment it is. the other two are the shared return address and this deployment's label
// at it, set together where the Intuit app is shared with other deployments
// (`readConnectReturn` in `packages/app/src/lib/server/accounting/connect-link.ts`); each is fixed
// for the deployment and nothing rewrites it, so a line in `.env` holds it. off the list is the
// sign-in token the deployment holds for a connected company: Intuit rotates that one on every
// refresh, so the deployment rewrites its own copy, which an environment variable cannot be. it is
// a row instead, and `quickbooksConnection` in `packages/app/src/lib/server/db/schema.ts` argues it.

/**
 * every name, in the order the app reads them — `CONFIG_VAR_NAMES` in
 * `packages/app/src/lib/server/config/env.ts`, then `AUTH_VAR_NAMES` in `.../auth/env.ts`.
 *
 * `SMTP_PORT` is on it though its right answer is usually to leave it unset (`SMTP_PORT` in
 * `packages/app/src/lib/server/config/env.ts`).
 *
 * `PAYPAL_CHARITY_RATE_APPROVED` is the one name here holding an answer rather than a credential or
 * an address — whether PayPal has approved this organisation for its charity rate, which is a fact
 * about the account that no PayPal call reports. it is a configuration value like any other and
 * takes no exception from the rule this header states; what it picks between is two tables of
 * published rates that stay constants in the tree, so no rate is ever typed
 * (`packages/app/src/lib/server/payments/fees.ts`).
 */
export const DEPLOY_VARS = [
	'SMTP_HOST',
	'SMTP_PORT',
	'SMTP_USERNAME',
	'SMTP_PASSWORD',
	'MAIL_FROM',
	'TURNSTILE_SITE_KEY',
	'TURNSTILE_SECRET_KEY',
	'STRIPE_SECRET_KEY',
	'STRIPE_PUBLISHABLE_KEY',
	'STRIPE_WEBHOOK_SECRET',
	'PAYPAL_CLIENT_ID',
	'PAYPAL_CLIENT_SECRET',
	'PAYPAL_API_URL',
	'PAYPAL_WEBHOOK_ID',
	'PAYPAL_CHARITY_RATE_APPROVED',
	'CHARIOT_API_KEY',
	'CHARIOT_API_URL',
	'CHARIOT_CONNECT_ID',
	'CHARIOT_WEBHOOK_SECRET',
	'NOWPAYMENTS_API_KEY',
	'NOWPAYMENTS_IPN_SECRET',
	'NOWPAYMENTS_OUTCOME_CURRENCY',
	'QUICKBOOKS_CLIENT_ID',
	'QUICKBOOKS_CLIENT_SECRET',
	'QUICKBOOKS_API_URL',
	'QUICKBOOKS_REDIRECT_URI',
	'QUICKBOOKS_SITE_LABEL',
	'BETTER_AUTH_SECRET',
	'BETTER_AUTH_URL',
	'ADMIN_PASSWORD',
	'GOOGLE_CLIENT_ID',
	'GOOGLE_CLIENT_SECRET'
] as const;

/** a name this deployment is configured with. */
export type DeployValueName = (typeof DEPLOY_VARS)[number];

/**
 * the `.env` line that puts a value in `name`, as an operator pastes it.
 *
 * a whole literal and never a fragment, because that is what the surfaces do with it: a refusal
 * prints it inside one marked span. `<value>` is what says an operator has to replace it.
 */
export function envLine(name: DeployValueName): string {
	return `${name}=<value>`;
}

/**
 * what makes a changed `.env` take effect. compose reads `.env` when it creates the container, so a
 * restart keeps the old values and only a recreate picks up the new ones (`compose.yaml`).
 */
export const RECREATE_APP = 'docker compose up -d --force-recreate app';

/**
 * the command that registers one processor's payment notices on its account and prints the line
 * `.env` takes for them (`packages/app/scripts/setup-webhook.ts`). NOWPayments is not one: its IPN
 * secret is generated in its own dashboard.
 *
 * `run --rm` and never `exec`: it runs right after the processor's keys go into `.env`, and `exec`
 * reads the environment the running container started with, so the new keys are missing and the
 * script exits 1. a fresh container reads `.env` as it is now (docs/configuration.md → Payments).
 */
export function setupWebhookCommand(processor: 'stripe' | 'paypal' | 'chariot'): string {
	return `docker compose run --rm app node scripts/setup-webhook.ts ${processor}`;
}
