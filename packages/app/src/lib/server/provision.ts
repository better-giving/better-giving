import { isIP } from 'node:net';
import { parseArgs } from 'node:util';
import { MAX_ALLOWED_ORIGINS } from '@better-giving/operator/origins';
import { readAuthEnv, readPin } from './auth/env';
import { normaliseEmail, type PreparedInvitation, prepareInvitation } from './auth/invitations';
import { accessOf } from './auth/roles';
import {
	type PlatformClientInput,
	platformClientStatement,
	platformOrigin
} from './auth/platform-client';
import {
	type ListedConnection,
	readSetupKey,
	rotateSetupKey,
	sentKeyStanding,
	setupKeyInsert,
	CONNECTOR_KEY_SHAPE
} from './connector/keys';
import { createDb, type Db } from './db/client';
import { applyMigrations, type Migration } from './db/migrate';
import { openDatabase } from './db/open';
import { causeChain, sqliteResultCode } from './db/rejection';
import { parseFormInput } from './forms/form-input';
import { ownedFormInsert } from './forms/queries';
import { parseOrgProfile } from './org/org-input';
import { newOrgProfileStatement, readOrgProfile } from './org/queries';
import { sponsorApiKey } from './payments/factory';
import { addSitesStatements, readSites } from './sites/queries';
import { memberListChanged } from './sponsor/members-changed';

// the provision command: the facts a person types on the setup screens, written in one go with
// nobody at a terminal, so a hosting layer or a deploy script can make a deployment's first
// organisation. the entry (../../../server/provision-main.ts) reads the migrations and does the
// printing around `runProvision` below; the database is the one `DATABASE_URL` names. a
// setup applies the migrations it is given first, the same ones the migrate command applies and
// idempotent, so an empty file is enough; a `--rotate-connector-key` run applies none.
//
// what a run writes, in one `batch()` so a throw leaves nothing half-made: the organisation's
// details (the same parse the Organisation details screen runs, written as an insert that fails
// where a profile exists), the starter form, the website's two sites added to the deployment's list
// and on that form's `allowed_origins`, the first member's invitation (the same refusals and the
// same two statements `inviteMember` makes), and the one connector key a setup mints
// (`setupKeyInsert` in ./connector/keys.ts), or on a hosted site the one Better Giving minted and
// sent with `--connector-key`, stored as its hash with none minted.
//
// a hosted site's setup names its first team with `--members`, Better Giving's members list as
// `[{"email": …, "money": true}]`, one invitation each, in place of `--member-email`'s one address;
// `money: true` invites an `admin` and `false` a `member` (./auth/roles.ts); a member who joins
// while no joined member's role grants `roles` is made an admin whatever the invitation said
// (`redeemInvitation`). it also hands over Better Giving's sign-in client (`--platform-url`,
// `--platform-client-id`, `--platform-client-secret`), stored as ./auth/platform-client.ts has it.
// the client and a sent connector key are what a run against a set-up database writes besides a
// rotate: each provisioning puts both in place of the stored ones, except a key that is already
// the live setup key, which is left as it is, and a key stored here before and revoked, which is
// refused before anything is written.
//
// what it leaves alone, and says so: payments, mail and Turnstile keys are `.env`'s, as AGENTS.md →
// Boundaries has it. the starter form is made `live`, which is a status and not a claim that gifts
// can be taken: whether they can is the readiness read's (./forms/readiness.ts), and it answers from
// the processor keys the deployer sets.
//
// **a database that has an organisation profile is already set up**, and a run against it changes
// nothing but what Better Giving sent again (above) and prints no link and no key: the profile is
// the one row nothing deletes, so it is what a rerun reads, where the connector key or the
// invitation could have been revoked or have expired. a lost key is replaced by
// `--rotate-connector-key`, which is the only other write.

/** the flags the command reads. */
const FLAGS = {
	'registered-name': { type: 'string' },
	'tax-id': { type: 'string' },
	address: { type: 'string' },
	city: { type: 'string' },
	country: { type: 'string' },
	'notification-email': { type: 'string' },
	'member-email': { type: 'string' },
	members: { type: 'string' },
	website: { type: 'string' },
	'platform-url': { type: 'string' },
	'platform-client-id': { type: 'string' },
	'platform-client-secret': { type: 'string' },
	'connector-key': { type: 'string' },
	'rotate-connector-key': { type: 'boolean' }
} as const;

const USAGE = [
	'usage: scripts/provision.ts --registered-name <name> --tax-id <ein> --address <street> --city <city>',
	'         --country <country> --notification-email <address>',
	'         (--member-email <address> | --members \'[{"email": "<address>", "money": true}]\')',
	'         --website <https://give.example.org>',
	'         [--platform-url <https://…> --platform-client-id <id> --platform-client-secret <secret>]',
	'         [--connector-key <bgc_… from Better Giving>]',
	'       scripts/provision.ts --rotate-connector-key',
	'',
	'The database is the one DATABASE_URL names, and the invitation link is built on BETTER_AUTH_URL.'
].join('\n');

/** the field a refusal from the profile or form parse is about, as the flag that fills it. */
const FLAG_OF_FIELD: Readonly<Record<string, string>> = {
	legal_name: '--registered-name',
	name: '--registered-name',
	tax_id: '--tax-id',
	address_line1: '--address',
	city: '--city',
	country: '--country',
	notification_email: '--notification-email',
	allowed_origins: '--website'
};

/** what the starter form offers a donor: the tiles in major units, and the bounds around them. */
const STARTER_GIVING = {
	suggested_amounts: ['25', '50', '100', '250'],
	min_minor: '1',
	max_minor: '10000'
};

export type ProvisionRequest = {
	readonly registeredName: string;
	readonly taxId: string;
	readonly address: string;
	readonly city: string;
	readonly country: string;
	readonly notificationEmail: string;
	/** the first team, each invited. */
	readonly members: readonly ProvisionMember[];
	readonly website: string;
	/** Better Giving's sign-in client, on a hosted site's provisioning. */
	readonly platformClient?: PlatformClientInput | undefined;
	/** the connector key Better Giving minted, on a hosted site's provisioning; none is minted here. */
	readonly connectorKey?: string | undefined;
	/** whether the site has a sponsor key (`SPONSOR_API_KEY`), so the first team is owed the sponsor. */
	readonly sponsored: boolean;
};

/**
 * one of the first team. on the way in, `money` picks the role their invitation carries: `admin`
 * when true, `member` when false. on the outcome it is whether that role grants `money`
 * (`ROLES` in ./auth/roles.ts), which Better Giving reads as admitting them to the organisation's
 * money pages.
 */
export type ProvisionMember = { readonly email: string; readonly money: boolean };

/** the most members one provisioning invites: Better Giving's members list's own ceiling. */
export const MAX_PROVISIONED_MEMBERS = 500;

type Problem = { readonly flag: string; readonly message: string };

type Invited = { readonly email: string; readonly link: string; readonly expiresAt: Date };

export type ProvisionOutcome =
	| {
			readonly kind: 'created';
			readonly organisation: string;
			readonly formId: string;
			readonly origins: readonly string[];
			/** the team as stored, addresses normalised, in the order given. */
			readonly members: readonly ProvisionMember[];
			readonly invitations: readonly Invited[];
			/** the key this run minted, or `null` where it stored the one Better Giving sent. */
			readonly connectorKey: string | null;
			/** the sign-in client's id, where one was handed over. */
			readonly platformClientId: string | null;
	  }
	| {
			readonly kind: 'present';
			readonly organisation: string;
			readonly connectorKey: ListedConnection | null;
			/** the id of the sign-in client this run put in place of the stored one. */
			readonly platformClientId: string | null;
			/** whether this run put the key Better Giving sent in place of the stored setup key. */
			readonly connectorKeyReplaced: boolean;
	  }
	| { readonly kind: 'refused'; readonly problems: readonly Problem[] };

/** why what Better Giving sent cannot be stored, by flag; empty where it can. */
function hostedProblems(
	request: Pick<ProvisionRequest, 'platformClient' | 'connectorKey'>
): Problem[] {
	const problems: Problem[] = [];
	if (request.connectorKey !== undefined && !CONNECTOR_KEY_SHAPE.test(request.connectorKey)) {
		problems.push({
			flag: '--connector-key',
			message: 'must be a connector key from Better Giving: bgc_ and 43 characters'
		});
	}
	const input = request.platformClient;
	if (input === undefined) return problems;
	if (platformOrigin(input.platformUrl) === null) {
		problems.push({
			flag: '--platform-url',
			message: 'must be an https address, like https://better.giving'
		});
	}
	if (!input.clientId) problems.push({ flag: '--platform-client-id', message: 'is required' });
	if (!input.clientSecret) {
		problems.push({ flag: '--platform-client-secret', message: 'is required' });
	}
	return problems;
}

/**
 * the website as the origins a form is embedded from: the origin as given and its `www.` sibling,
 * which is skipped where the host already starts with `www.` and where there is no name to put it
 * in front of (an address by number, `localhost`). only `https` is accepted, and never an `http`
 * origin written down: `readOriginList` refuses one on the same ground.
 */
function readWebsite(value: string): { origins: string[] } | { problem: string } {
	const url = URL.parse(value.trim());
	if (url === null || url.protocol !== 'https:') {
		return { problem: 'must be an https address, like https://give.example.org' };
	}
	const named = url.hostname.includes('.') && isIP(url.hostname.replace(/^\[|\]$/g, '')) === 0;
	const sibling = named && !url.hostname.startsWith('www.') ? [`https://www.${url.host}`] : [];
	return { origins: [url.origin, ...sibling] };
}

/** the refusal of a connector key whose hash is on a row that is not the live setup key. */
function refusedKey(): ProvisionOutcome {
	return {
		kind: 'refused',
		problems: [
			{
				flag: '--connector-key',
				message: 'has been stored here before and cannot be stored again: send a new one'
			}
		]
	};
}

/**
 * the `present` outcome where the database has a profile, with the sign-in client and the connector
 * key Better Giving sent put in place of the stored ones, or `null` where it has none. a key that is
 * already the live setup key is not rotated; one whose hash is on another row is refused, and so is
 * one another run stored and ended while this one was storing it. the key is settled before the
 * client is written, so every refusal leaves the stored client as it was.
 */
async function alreadySetUp(
	db: Db,
	request: Pick<ProvisionRequest, 'platformClient' | 'connectorKey'>,
	now: Date
): Promise<ProvisionOutcome | null> {
	const profile = await readOrgProfile(db);
	if (profile === null) return null;
	const problems = hostedProblems(request);
	if (problems.length > 0) return { kind: 'refused', problems };
	// a key already on another row is refused here, and one another run stores and ends while this
	// one rotates is refused below; both return before the client is written.
	const sent = request.connectorKey;
	const standing = sent === undefined ? null : await sentKeyStanding(db, sent);
	if (standing === 'taken') return refusedKey();
	let replaced = false;
	if (standing === 'new' && sent !== undefined) {
		try {
			await rotateSetupKey(db, now, sent);
			replaced = true;
		} catch (error) {
			if (sqliteResultCode(error) !== 'SQLITE_CONSTRAINT_UNIQUE') throw error;
			// another run stored this key between the read and the batch, which rolled back whole: the
			// key stands if that run left it live, and was already spent if not.
			if ((await sentKeyStanding(db, sent)) !== 'live') return refusedKey();
		}
	}
	if (request.platformClient !== undefined) {
		const { statement } = await platformClientStatement(db, request.platformClient, now);
		await db.batch([statement]);
	}
	return {
		kind: 'present',
		organisation: profile.legalName,
		connectorKey: await readSetupKey(db),
		platformClientId: request.platformClient?.clientId ?? null,
		connectorKeyReplaced: replaced
	};
}

/** why `email` cannot be invited, naming it: a list's refusals are one line per address. */
function invitationProblem(email: string, reason: 'member' | 'invalid_email'): string {
	if (reason === 'member') return `${email} already signs in here`;
	return email === ''
		? 'must be an email address, like name@example.org'
		: `${email} is not an email address`;
}

/**
 * sets up the deployment's first organisation from `request`, or says why it cannot, or reports it
 * is already set up and changes nothing. `linkOrigin` is the address the invitation link is built
 * on: the deployment's own pinned origin, never a request's host.
 */
export async function provisionSite(
	db: Db,
	request: ProvisionRequest,
	linkOrigin: string,
	now = new Date()
): Promise<ProvisionOutcome> {
	const present = await alreadySetUp(db, request, now);
	if (present !== null) return present;

	const problems: Problem[] = [];
	const refuse = (errors: Readonly<Record<string, string | undefined>>) => {
		for (const [field, message] of Object.entries(errors)) {
			const flag = FLAG_OF_FIELD[field] ?? `--${field}`;
			if (
				message !== undefined &&
				!problems.some((p) => p.flag === flag && p.message === message)
			) {
				problems.push({ flag, message });
			}
		}
	};

	const org = parseOrgProfile(
		{
			legal_name: request.registeredName,
			tax_id: request.taxId,
			address_line1: request.address,
			city: request.city,
			country: request.country,
			notification_email: request.notificationEmail
		},
		[]
	);
	if (!org.ok) refuse(org.errors);

	const website = readWebsite(request.website);
	if ('problem' in website) refuse({ allowed_origins: website.problem });
	const origins = 'origins' in website ? website.origins : [];

	const form = parseFormInput({
		name: request.registeredName,
		status: 'live',
		...STARTER_GIVING,
		allowed_origins: origins,
		program_mode: 'none',
		program_id: ''
	});
	if (!form.ok) refuse(form.errors);

	// the website's origins after the deployment's own list, and only those: the stored sites are
	// read for where the new ones go and how many there are, never written back, so a site the
	// Sites screen adds or removes while this runs keeps that change.
	const stored = await readSites(db);
	const added = origins.filter((origin) => !stored.includes(origin));
	if (stored.length + added.length > MAX_ALLOWED_ORIGINS) {
		refuse({
			allowed_origins: `the sites list holds ${stored.length} already and cannot exceed ${MAX_ALLOWED_ORIGINS}`
		});
	}

	const members: ProvisionMember[] = [];
	const invitations: Extract<PreparedInvitation, { ok: true }>[] = [];
	if (request.members.length === 0) {
		problems.push({ flag: '--members', message: 'must name at least one member' });
	}
	// a list past the ceiling is refused whole, and none of its entries is read.
	const pastCeiling = request.members.length > MAX_PROVISIONED_MEMBERS;
	if (pastCeiling) {
		problems.push({ flag: '--members', message: `can name at most ${MAX_PROVISIONED_MEMBERS}` });
	}
	for (const member of pastCeiling ? [] : request.members) {
		const email = normaliseEmail(member.email);
		if (members.some((m) => m.email === email)) {
			refuse({ members: `names ${email} twice` });
			continue;
		}
		const role = member.money ? 'admin' : 'member';
		const invitation = await prepareInvitation(db, { email, now, invitedBy: null, role });
		if (!invitation.ok) {
			refuse({ members: invitationProblem(email, invitation.reason) });
			continue;
		}
		members.push({ email: invitation.email, ...accessOf(role) });
		invitations.push(invitation);
	}

	const platformClient = request.platformClient;
	problems.push(...hostedProblems(request));

	if (!org.ok || !form.ok || problems.length > 0) return { kind: 'refused', problems };

	const formInsert = ownedFormInsert(db, form.value);
	const key = setupKeyInsert(db, now, request.connectorKey);
	const client =
		platformClient === undefined
			? []
			: [(await platformClientStatement(db, platformClient, now)).statement];
	try {
		await db.batch([
			// a plain insert, first: a run that read no profile and lost the race to another one
			// fails here on the primary key, and its whole batch rolls back with it.
			newOrgProfileStatement(db, org.value),
			formInsert.statement,
			...addSitesStatements(db, added, stored.length),
			...invitations.flatMap((invitation) => invitation.statements),
			// the first team is the first snapshot owed the sponsor. a command rings no doorbell, so
			// it is found by the ringing pass at the server's next boot (../background/in-process.ts)
			// or by the daily sweep, whichever comes first.
			...memberListChanged(db, { sponsored: request.sponsored, now }),
			key.statement,
			...client
		]);
	} catch (error) {
		if (sqliteResultCode(error) !== 'SQLITE_CONSTRAINT_PRIMARYKEY') throw error;
		const present = await alreadySetUp(db, request, now);
		if (present === null) throw error;
		return present;
	}

	return {
		kind: 'created',
		organisation: org.value.legalName,
		formId: formInsert.id,
		origins,
		members,
		invitations: invitations.map((invitation) => ({
			email: invitation.email,
			// `/join` is the page the Members screen's invitation link opens too
			// (../../routes/_app.admin.members.tsx).
			link: `${linkOrigin}/join?token=${invitation.token}`,
			expiresAt: invitation.expiresAt
		})),
		connectorKey: request.connectorKey === undefined ? key.key : null,
		platformClientId: platformClient?.clientId ?? null
	};
}

/** the key as the Integrations screen lists it: the prefix and the last four, which is all it shows. */
function masked(key: Pick<ListedConnection, 'prefix' | 'lastFour'>): string {
	return `${key.prefix}…${key.lastFour}`;
}

const noMigrations = async (): Promise<readonly Migration[]> => [];

export type ProvisionRun =
	| { readonly ok: true; readonly lines: readonly string[] }
	| { readonly ok: false; readonly message: string; readonly status: 1 | 2 };

/**
 * the command, from its arguments and the environment to the lines it prints, so a spec drives it
 * without a process. `1` is a refusal or a missing value, `2` an invocation it cannot read, as
 * `setupWebhook` (./payments/webhook-setup.ts) answers. `migrations` is called only by a setup,
 * once the arguments, `DATABASE_URL` and the pin read, and what it answers is applied to the
 * database before anything else is read or written; a call that rejects is a status-1 line. with
 * none, and always for `--rotate-connector-key`, the database must already be migrated.
 */
export async function runProvision(
	argv: readonly string[],
	env: Readonly<Record<string, string | undefined>>,
	now = new Date(),
	migrations: () => Promise<readonly Migration[]> = noMigrations
): Promise<ProvisionRun> {
	let flags: Record<string, string | boolean | undefined>;
	try {
		flags = parseArgs({ args: [...argv], options: FLAGS, allowPositionals: false }).values;
	} catch (error) {
		return { ok: false, message: `${(error as Error).message}\n${USAGE}`, status: 2 };
	}
	if (argv.length === 0) return { ok: false, message: USAGE, status: 2 };

	const url = env.DATABASE_URL;
	if (!url) {
		return {
			ok: false,
			message: 'DATABASE_URL is not set. It names the database file, as a file: URL.',
			status: 1
		};
	}

	// a rotate prints no link, so it never reads the pin, and it never migrates: it is the run made
	// against a live deployment, where an upgrade's migrations are the migrate command's, after a
	// backup (DEPLOY.md).
	if (flags['rotate-connector-key'] === true)
		return withDatabase(url, noMigrations, (db) => rotated(db, now));

	const pin = readPin(readAuthEnv(env));
	if (!pin.ok) return { ok: false, message: pin.message, status: 1 };
	const linkOrigin = pin.origin;
	if (linkOrigin === null) {
		return {
			ok: false,
			message:
				'BETTER_AUTH_URL is not set. The invitation link is built on it, and a command has no request ' +
				'to read an address from: set it in .env to the address this deployment answers on ' +
				'(`https://donate.example.org`).',
			status: 1
		};
	}

	const text = (name: keyof typeof FLAGS): string => {
		const value = flags[name];
		return typeof value === 'string' ? value : '';
	};
	const team = readTeam(flags.members, flags['member-email']);
	if ('problem' in team) return report({ kind: 'refused', problems: [team.problem] });
	// trimmed here, once: a pasted value's stray newline would otherwise be stored, and every
	// sign-in after it refused as `invalid_client`.
	const platformFlags = ['platform-url', 'platform-client-id', 'platform-client-secret'] as const;
	const platformClient = platformFlags.some((name) => flags[name] !== undefined)
		? {
				platformUrl: text('platform-url').trim(),
				clientId: text('platform-client-id').trim(),
				clientSecret: text('platform-client-secret').trim()
			}
		: undefined;
	const connectorKey =
		flags['connector-key'] === undefined ? undefined : text('connector-key').trim();

	return withDatabase(url, migrations, async (db) => {
		const outcome = await provisionSite(
			db,
			{
				registeredName: text('registered-name'),
				taxId: text('tax-id'),
				address: text('address'),
				city: text('city'),
				country: text('country'),
				notificationEmail: text('notification-email'),
				members: team.members,
				website: text('website'),
				platformClient,
				connectorKey,
				sponsored: sponsorApiKey(env) !== null
			},
			linkOrigin,
			now
		);
		// a team given as one address is refused under the flag it was given with.
		if (outcome.kind === 'refused' && flags.members === undefined) {
			return report({
				kind: 'refused',
				problems: outcome.problems.map((problem) =>
					problem.flag === '--members' ? { ...problem, flag: '--member-email' } : problem
				)
			});
		}
		return report(outcome);
	});
}

/**
 * the first team from `--members`, Better Giving's list as JSON, or from `--member-email`, one
 * address invited as an admin. one of the two, never both; with neither, one blank address, which
 * the invitation refuses under `--member-email`.
 */
function readTeam(
	list: string | boolean | undefined,
	single: string | boolean | undefined
): { readonly members: readonly ProvisionMember[] } | { readonly problem: Problem } {
	const problem = (message: string) => ({ problem: { flag: '--members', message } });
	if (list === undefined) {
		return { members: [{ email: typeof single === 'string' ? single : '', money: true }] };
	}
	if (single !== undefined) return problem('is given in place of --member-email, never beside it');
	let parsed: unknown;
	try {
		parsed = JSON.parse(String(list));
	} catch {
		return problem('must be a JSON list, like [{"email": "name@example.org", "money": true}]');
	}
	if (
		!Array.isArray(parsed) ||
		!parsed.every(
			(entry: unknown) =>
				typeof entry === 'object' &&
				entry !== null &&
				typeof (entry as Record<string, unknown>).email === 'string' &&
				typeof (entry as Record<string, unknown>).money === 'boolean'
		)
	) {
		return problem('must be a list of {"email": "…", "money": true or false}');
	}
	return { members: parsed as ProvisionMember[] };
}

/**
 * `work` on the database at `url` once the migrations `readMigrations` answers are applied, closed
 * after. a migration that fails is a status-1 message naming the file and its causes, and so is a
 * throw from `work`, except a missing table where `readMigrations` answered none: that one sends
 * the operator to the migrate command.
 */
async function withDatabase(
	url: string,
	readMigrations: () => Promise<readonly Migration[]>,
	work: (db: Db) => Promise<ProvisionRun>
): Promise<ProvisionRun> {
	let migrations: readonly Migration[];
	try {
		migrations = await readMigrations();
	} catch (error) {
		return {
			ok: false,
			message: `The migrations could not be read: ${causeChain(error).join(': ')}`,
			status: 1
		};
	}
	let client: Awaited<ReturnType<typeof openDatabase>> | undefined;
	try {
		client = await openDatabase(url);
		if (migrations.length > 0) {
			try {
				await applyMigrations(client, migrations);
			} catch (error) {
				return {
					ok: false,
					message: `The migrations could not be applied: ${causeChain(error).join('\n  ')}`,
					status: 1
				};
			}
		}
		return await work(createDb(client));
	} catch (error) {
		// once migrations ran, the migrate command would apply the same ones and nothing more.
		if (migrations.length === 0 && isMissingTable(error)) {
			return {
				ok: false,
				message: 'This database is not migrated: run the migrate command first.',
				status: 1
			};
		}
		return { ok: false, message: causeChain(error).join('\n  '), status: 1 };
	} finally {
		client?.close();
	}
}

/**
 * a statement naming a table the file lacks. sqlite gives that no extended code of its own: it is
 * `SQLITE_ERROR`, shared with a syntax error, so the driver's message prefix is what tells them apart.
 */
function isMissingTable(error: unknown): boolean {
	return (
		sqliteResultCode(error) === 'SQLITE_ERROR' &&
		causeChain(error).some((message) => message.startsWith('no such table: '))
	);
}

async function rotated(db: Db, now: Date): Promise<ProvisionRun> {
	if ((await readOrgProfile(db)) === null) {
		return {
			ok: false,
			message: 'Nothing is set up here yet: run the provision command with the organisation first.',
			status: 1
		};
	}
	const minted = await rotateSetupKey(db, now);
	return {
		ok: true,
		lines: [
			'Revoked the connector key setup minted, if one was live, and minted a new one.',
			`Connector key (shown once, keep it): ${minted.key}`
		]
	};
}

function report(outcome: ProvisionOutcome): ProvisionRun {
	if (outcome.kind === 'refused') {
		return {
			ok: false,
			message: [
				'Nothing was written.',
				...outcome.problems.map(({ flag, message }) => `  ${flag}: ${message}`)
			].join('\n'),
			status: 1
		};
	}
	if (outcome.kind === 'present') {
		return {
			ok: true,
			lines: [
				presentLine(outcome),
				outcome.connectorKey === null
					? 'No connector key from setup is live. The provision command with `--rotate-connector-key` mints one.'
					: `A connector key from setup exists (${masked(outcome.connectorKey)}). ` +
						'It is not shown again; the provision command with `--rotate-connector-key` replaces a lost one.'
			]
		};
	}
	const invited = outcome.invitations.map((invitation) => invitation.email);
	return {
		ok: true,
		lines: [
			`Set up ${outcome.organisation}.`,
			`Created: the organisation's details; a donation form (${outcome.formId}) allowed on ${outcome.origins.join(' and ')}; those sites on the sites list; ${invited.length === 1 ? 'an invitation' : 'invitations'} for ${invited.join(', ')}; one connector key${outcome.platformClientId === null ? '' : `; Better Giving's sign-in client ${outcome.platformClientId}`}.`,
			'Left alone: payments, mail and Turnstile keys, which are set in .env.',
			...outcome.invitations.map((invitation) =>
				outcome.invitations.length === 1
					? `Invitation link (shown once, good until ${invitation.expiresAt.toISOString()}): ${invitation.link}`
					: `Invitation link for ${invitation.email} (shown once, good until ${invitation.expiresAt.toISOString()}): ${invitation.link}`
			),
			outcome.connectorKey === null
				? 'Connector key: the one Better Giving sent, stored as its hash and not shown.'
				: `Connector key (shown once, keep it): ${outcome.connectorKey}`
		]
	};
}

/** what a run against a set-up database changed: nothing, or what Better Giving sent again. */
function presentLine(outcome: Extract<ProvisionOutcome, { kind: 'present' }>): string {
	const replaced = [
		...(outcome.platformClientId === null
			? []
			: [`Better Giving's sign-in client is now ${outcome.platformClientId}`]),
		...(outcome.connectorKeyReplaced ? ['the connector key is now the one Better Giving sent'] : [])
	];
	return replaced.length === 0
		? `Already set up for ${outcome.organisation}. Nothing was changed.`
		: `Already set up for ${outcome.organisation}. ${replaced.join(', and ')}, in place of the one before; nothing else was changed.`;
}
