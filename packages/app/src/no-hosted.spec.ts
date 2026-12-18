import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// static guard keeping hosted, sponsor, payout-pull, and OIDC platform concepts out of this
// self-hosted codebase (STAND-187). exempts only itself so the patterns below stay literal.

const APP_SOURCES = [
	...globSync('src/**/*.{ts,tsx,css}').filter((path) => path !== 'src/no-hosted.spec.ts'),
	...globSync('server/**/*.ts'),
	...globSync('scripts/**/*.ts')
];
const OPERATOR_SOURCES = globSync('../operator/src/**/*.{ts,tsx,css}');
const MIGRATIONS = globSync('migrations/*.sql');
const INITIAL_SCHEMA = 'migrations/0000_initial_schema.sql';
const DOC_SOURCES = [
	'../../.env.example',
	'../../DEPLOY.md',
	'../../AGENTS.md',
	'../../README.md',
	'../../CONTRIBUTING.md',
	'../../compose.yaml',
	'../../Dockerfile',
	...globSync('../../docs/*.md')
];
const MANIFEST = 'package.json';
const ALL_SOURCES = [...APP_SOURCES, ...OPERATOR_SOURCES, ...MIGRATIONS, ...DOC_SOURCES, MANIFEST];

const CODE_SOURCES = [...APP_SOURCES, ...OPERATOR_SOURCES, ...MIGRATIONS];

const FORBIDDEN_SHARED_PATTERNS: readonly RegExp[] = [
	/\bisSponsored\b/g,
	/\bSPONSOR_(?:API_KEY|EVENTS_SECRET|API_URL)\b/g,
	/\b(?:SponsorTransport|sponsorTransport|carryingSponsorTransport|sponsorCredentials|sponsorApiKey|sponsorOffers|sponsoredGiftWrites|sponsoredFeeRules|sponsoredCadences)\b/g,
	/\b(?:sponsor_event_cursor|sponsor_readiness|giving_choice|gift_change|member_list|member_snapshot_outbox|notification_address_outbox|notification_address_version|auth_jwks|auth_oauth_client|auth_oauth_access_token|auth_oauth_consent|auth_platform_client|ask_contribution|grantIncome|sponsorEventCursor|sponsorReadiness|givingChoice|giftChange|memberList|memberSnapshotOutbox|notificationAddressOutbox|notificationAddressVersion|authJwks|authOauthClient|authOauthAccessToken|authOauthConsent|authPlatformClient|askContribution)\b/g,
	/@better-auth\/oauth-provider/g,
	/\boauthProvider\b/g,
	/\bauthorizeResume(?:Cookie)?\b/g,
	/\bHOSTED_(?:PAYMENTS|FREQUENCIES|PAYMENT_METHODS|SECTION)\b/g,
	/\bHosted(?:Payments|Members)\b/g,
	/\bBalance(?:View|Card|Skeleton|Failed)\b/g,
	/\.adm-hostedpayments\b/g,
	/\.adm-members__/g,
	/\/api\/sponsor\/events\b/g,
	/openid-configuration/g,
	/\bisHosted\b/g,
	/\bif\s*\(\s*!?\s*hosted\b/g,
	/\bhosted\s*\?\s*/g,
	/['"]4130['"]/g
];

const FORBIDDEN_CODE_LITERALS: readonly RegExp[] = [/['"]sponsor['"]/g, /['"]payout['"]/g];

const ALL_FORBIDDEN_PATTERNS: readonly RegExp[] = [
	...FORBIDDEN_SHARED_PATTERNS,
	...FORBIDDEN_CODE_LITERALS
];

function fresh(pattern: RegExp): RegExp {
	return new RegExp(pattern.source, pattern.flags);
}

function matchesAny(text: string, patterns: readonly RegExp[]): boolean {
	return patterns.some((pattern) => fresh(pattern).test(text));
}

function sites(paths: readonly string[], pattern: RegExp): string[] {
	const found: string[] = [];
	for (const path of paths) {
		const text = readFileSync(path, 'utf8');
		for (const match of text.matchAll(fresh(pattern))) {
			found.push(`${path}:${text.slice(0, match.index).split('\n').length}`);
		}
	}
	return found;
}

function hasAuthRoleColumn(sql: string): boolean {
	const tableCreates = [
		...sql.matchAll(
			/CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+[`"]?(?:__new_)?auth_(?:user|member_invitation)[`"]?\s*\(([^;]+)\)/gi
		)
	];
	if (tableCreates.some((match) => /(?:^|[\s,(])[`"]?role[`"]?(?=[\s,)])/i.test(match[1] ?? ''))) {
		return true;
	}
	return /ALTER\s+TABLE\s+[`"]?(?:__new_)?auth_(?:user|member_invitation)[`"]?\s+ADD(?:\s+COLUMN)?\s+[`"]?role[`"]?(?=[\s,;]|$)/i.test(
		sql
	);
}

describe('no-hosted static guard', () => {
	it('reads the files it guards', () => {
		expect(ALL_SOURCES.length).toBeGreaterThan(200);
		expect(APP_SOURCES.length).toBeGreaterThan(150);
		expect(OPERATOR_SOURCES.length).toBeGreaterThan(10);
		expect(ALL_SOURCES).toContain('server/start.ts');
		expect(ALL_SOURCES).toContain('scripts/provision.ts');
		expect(ALL_SOURCES).toContain('../../.env.example');
		expect(ALL_SOURCES).toContain('../../DEPLOY.md');
		expect(ALL_SOURCES).toContain('../../AGENTS.md');
		expect(ALL_SOURCES).toContain('../../README.md');
		expect(ALL_SOURCES).toContain('../../CONTRIBUTING.md');
		expect(ALL_SOURCES).toContain('../../compose.yaml');
		expect(ALL_SOURCES).toContain('../../Dockerfile');
		expect(ALL_SOURCES).toContain(INITIAL_SCHEMA);
		expect(ALL_SOURCES).toContain('package.json');
	});

	it.each([
		'if (isSponsored(env))',
		'SPONSOR_API_KEY',
		'if (hosted)',
		'isHosted(env)',
		'if (env.isHosted)',
		'oauthProvider',
		'authJwks',
		'auth_oauth_consent',
		'authOauthConsent',
		'auth_platform_client',
		'authPlatformClient',
		'askContribution',
		"'payout'",
		"'sponsor'",
		"'4130'",
		'grantIncome',
		'/api/sponsor/events',
		'/.well-known/openid-configuration',
		'.adm-hostedpayments',
		'.adm-members__row',
		'BalanceCard',
		'HostedPayments'
	])('rejects synthetic hosted regression %s', (sample) => {
		expect(matchesAny(sample, ALL_FORBIDDEN_PATTERNS)).toBe(true);
	});

	it.each([
		['CREATE TABLE `auth_user` (`id` text, `role` text);', true],
		['CREATE TABLE "auth_user" ("id" text, "role" text);', true],
		['CREATE TABLE `auth_member_invitation` (`id` text, `role` text);', true],
		['CREATE TABLE `__new_auth_user` (`id` text, `role` text);', true],
		['ALTER TABLE `auth_user` ADD COLUMN `role` text;', true],
		['ALTER TABLE auth_member_invitation ADD role text;', true],
		['CREATE TABLE `auth_user` (`id` text, `email` text);', false],
		['ALTER TABLE `auth_user` ADD COLUMN `role_note` text;', false],
		['CREATE INDEX `donation_created_idx` ON `donation` (`created_at`);', false]
	] as const)('evaluates auth role migration rule on %s', (sql, expected) => {
		expect(hasAuthRoleColumn(sql)).toBe(expected);
	});

	it.each([
		'self-hosted',
		'hostedFaces',
		'payout wallet',
		'Intuit oauth2/v1/tokens',
		'Chariot DAF sponsor of your fund'
	])('spares benign domain term %s', (sample) => {
		expect(matchesAny(sample, ALL_FORBIDDEN_PATTERNS)).toBe(false);
	});

	it('finds zero forbidden hosted identifiers, env vars, schemas, routes, CSS, or mode switches across sources and docs', () => {
		const hits = FORBIDDEN_SHARED_PATTERNS.flatMap((pattern) => sites(ALL_SOURCES, pattern));
		expect(hits).toEqual([]);
	});

	it('finds zero hosted provider or payout literals in app, operator, or migration files', () => {
		const hits = FORBIDDEN_CODE_LITERALS.flatMap((pattern) => sites(CODE_SOURCES, pattern));
		expect(hits).toEqual([]);
	});

	it('has no OIDC or sponsor event routes under src/routes', () => {
		const routes = globSync('src/routes/**/*').filter((path) =>
			/oauth2|openid-configuration|api\.sponsor/.test(path)
		);
		expect(routes).toEqual([]);
	});

	it('does not declare @better-auth/oauth-provider in packages/app/package.json', () => {
		const pkg = JSON.parse(readFileSync(MANIFEST, 'utf8')) as {
			dependencies?: Record<string, string>;
			devDependencies?: Record<string, string>;
		};
		expect(pkg.dependencies?.['@better-auth/oauth-provider']).toBeUndefined();
		expect(pkg.devDependencies?.['@better-auth/oauth-provider']).toBeUndefined();
	});

	it('has no hosted tables, role column on auth_user, or hosted literals in migrations', () => {
		expect(MIGRATIONS).toContain(INITIAL_SCHEMA);
		const initialSql = readFileSync(INITIAL_SCHEMA, 'utf8');
		expect(
			/CREATE\s+TABLE\s+[`"]?auth_user[`"]?\s*\([^;]+\)/i.test(initialSql),
			`${INITIAL_SCHEMA} should define auth_user`
		).toBe(true);
		for (const file of MIGRATIONS) {
			const sql = readFileSync(file, 'utf8');
			expect(
				hasAuthRoleColumn(sql),
				`${file} must not define or add role on auth_user or auth_member_invitation`
			).toBe(false);
			const hits = ALL_FORBIDDEN_PATTERNS.flatMap((pattern) =>
				[...sql.matchAll(fresh(pattern))].map(
					(m) => `${file}:${sql.slice(0, m.index).split('\n').length} (${m[0]})`
				)
			);
			expect(hits).toEqual([]);
		}
	});
});
