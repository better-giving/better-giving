// server, database, log error wording, and configuration-guide links for this deployment.
//
// one module holds the app's deployment-variant strings: the configuration-guide URL seam admin
// screens link to (`CONFIGURATION_DOCS_URL` / `configurationDocUrl`), plus the failure sentences
// that name how this deployment reads logs, migrates its database, or checks sign-in settings
// (deploy-time variable names and setup commands live in `@better-giving/operator/deploy-split`).
// outside `$lib/server` because admin screens and the root error boundary (`$lib/error-state.tsx`)
// read it in the browser alongside the server answers that use it.
//
// keeping these values in one place lets each deployment variant replace this module without
// patching route or domain files.

/**
 * GitHub URL for this deployment's configuration guide (`docs/configuration.md`).
 *
 * each deployment variant replaces this one URL so every admin setup link opens its own
 * repository's guide without patching route or component files.
 */
export const CONFIGURATION_DOCS_URL =
	'https://github.com/better-giving/better-giving/blob/main/docs/configuration.md';

/** every `docs/configuration.md` section an admin screen links to. */
export const CONFIGURATION_DOC_SECTIONS = [
	'mail',
	'mail-port',
	'mail-host',
	'mail-credentials',
	'mail-sender-address',
	'quickbooks',
	'quickbooks-app-credentials',
	'quickbooks-shared-return-address',
	'stripe',
	'stripe-keys',
	'stripe-payment-notices',
	'paypal',
	'paypal-credentials-and-api-url',
	'paypal-payment-notices',
	'paypal-charity-rate',
	'chariot',
	'chariot-credentials-and-api-url',
	'chariot-payment-notices',
	'nowpayments',
	'nowpayments-credentials-and-payout-currency',
	'nowpayments-ipn-secret'
] as const;

export type ConfigurationDocSection = (typeof CONFIGURATION_DOC_SECTIONS)[number];

/** the GitHub link to one section of this deployment's configuration guide. */
export function configurationDocUrl(section: ConfigurationDocSection): string {
	return `${CONFIGURATION_DOCS_URL}#${section}`;
}

/** where an answer ending with this sentence sends its reader for the cause it withholds. */
export const LOGS_SAY_WHY = 'Check the server logs for the cause.';

/** where a processor's own answer went, for a `fix` whose `message` no longer carries it. */
export const PROCESSOR_ANSWER_LOGGED = 'The processor’s answer is in the server logs';

/**
 * what follows `TEST_THE_SMTP_SETTINGS` in an operational alert email where sending threw rather
 * than answering: the alert's Reason is the error, and the server logs hold where it was thrown.
 */
export const ALERT_LOG_FOLLOWUP =
	' If the test works, send this email to whoever set up this site. The Reason is the error, and ' +
	'the server logs show where it happened.';

/**
 * what a loader that could not read the database tells an operator, in the one place every /admin
 * screen reads it from.
 *
 * the subject is the caller's because it is the one part that is not shared: a reader who landed
 * on a 500 is told which screen failed rather than that "a page" did.
 */
export function loadFailureMessage(subject: string): string {
	return (
		`${subject} could not be loaded. If this site was just set up or updated, its database may ` +
		`be behind. ${UPDATE_DATABASE_FIX} ${LOGS_SAY_WHY}`
	);
}

/**
 * the database-update sentence appended when the signing key cannot be read or the staff user row
 * cannot be written.
 */
export const UPDATE_DATABASE_FIX =
	'Ask whoever runs the server to apply pending database migrations.';

/**
 * what any caller is told when the signing key cannot be read, wherever it is read. whoever reads
 * this may be anonymous, so it carries the fix and the pointer and nothing the database said.
 *
 * written to hold for every arm that sends it, including a database that throws during sign-in
 * after the key is read (`src/routes/login.tsx`), so it names what to do rather than what failed
 * and keeps database/CLI details in the server log.
 */
export const SIGNING_KEY_UNREADABLE =
	'This deployment’s database is not ready, so no one can be signed in and no signed link can ' +
	`be checked. ${UPDATE_DATABASE_FIX} ${LOGS_SAY_WHY}`;

/**
 * server-log cause when the session-cookie signing key cannot be read. logged only, never sent to
 * callers (`SIGNING_KEY_UNREADABLE` is what they answer with): names no migration filename because
 * the chain under `migrations/` is squash-mutable, and names the two ways migrations are applied
 * (AGENTS.md → Schema).
 */
export function signingKeyMissingLog(reason: string): string {
	return (
		`No session-cookie signing key is available: \`auth_signing_key\` could not be read because ${reason}. ` +
		'The row is minted by an idempotent migration, so the fix is almost always to apply ' +
		'migrations to this database: `docker compose run --rm migrate` for a deployment, or ' +
		'`pnpm db:migrate` from a checkout. ' +
		'As an override you can instead set `BETTER_AUTH_SECRET` in `.env`, which takes ' +
		'precedence over the row (see `.env.example`). ' +
		'On a checkout, see Troubleshooting in `CONTRIBUTING.md`: the usual local cause is a ' +
		'`DATABASE_URL` naming a different file from the one you migrated.'
	);
}

/**
 * what the sign-in screen tells an anonymous reader when the auth layer answers a non-401 failure
 * (such as an unconfigured staff credential). the detail stays in the app's log.
 */
export const SIGN_IN_UNAVAILABLE =
	'Sign-in is unavailable. Ask whoever set up this site to check the sign-in configuration and server logs.';
