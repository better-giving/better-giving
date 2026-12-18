// strip the app's configuration and credential environment variables before specs load, so a spec
// that leaves a boundary unstubbed fails fast instead of reading a value from the contributor's
// shell.

const SCRUB_PREFIXES = [
	'STRIPE_',
	'PAYPAL_',
	'NOWPAYMENTS_',
	'CHARIOT_',
	'QUICKBOOKS_',
	'SMTP_',
	'TURNSTILE_',
	'CONNECTOR_'
] as const;

const SCRUB_KEYS = new Set([
	'GOOGLE_CLIENT_ID',
	'GOOGLE_CLIENT_SECRET',
	'NONPROFITS_API_KEY',
	'YOUTUBE_API_KEY',
	'MAIL_FROM',
	'DATABASE_URL',
	'DATABASE_AUTH_TOKEN',
	'BETTER_AUTH_SECRET',
	'ADMIN_PASSWORD',
	'STAFF_USER_EMAIL',
	'STAFF_USER_ID',
	'TRUSTED_PROXY_HEADER',
	'APP_ORIGIN',
	'BETTER_AUTH_URL'
]);

for (const key of Object.keys(process.env)) {
	if (SCRUB_KEYS.has(key) || SCRUB_PREFIXES.some((prefix) => key.startsWith(prefix))) {
		delete process.env[key];
	}
}
