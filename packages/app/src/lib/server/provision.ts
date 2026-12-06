import { isIP } from 'node:net';
import { parseArgs } from 'node:util';
import { MAX_ALLOWED_ORIGINS } from '@better-giving/operator/origins';
import { readAuthEnv, readPin } from './auth/env';
import { prepareInvitation } from './auth/invitations';
import {
	type ListedConnection,
	readSetupKey,
	rotateSetupKey,
	setupKeyInsert
} from './connector/keys';
import { createDb, type Db } from './db/client';
import { applyMigrations, type Migration } from './db/migrate';
import { openDatabase } from './db/open';
import { causeChain, sqliteResultCode } from './db/rejection';
import { parseFormInput } from './forms/form-input';
import { ownedFormInsert } from './forms/queries';
import { parseOrgProfile } from './org/org-input';
import { newOrgProfileStatement, readOrgProfile } from './org/queries';
import { addSitesStatements, readSites } from './sites/queries';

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
// (`setupKeyInsert` in ./connector/keys.ts).
//
// what it leaves alone, and says so: payments, mail and Turnstile keys are `.env`'s, as AGENTS.md →
// Boundaries has it. the starter form is made `live`, which is a status and not a claim that gifts
// can be taken: whether they can is the readiness read's (./forms/readiness.ts), and it answers from
// the processor keys the deployer sets.
//
// **a database that has an organisation profile is already set up**, and a run against it changes
// nothing and prints no link and no key: the profile is the one row nothing deletes, so it is what a
// rerun reads, where the connector key or the invitation could have been revoked or have expired. a
// lost key is replaced by `--rotate-connector-key`, which is the only other write.

/** the flags the command reads. */
const FLAGS = {
	'registered-name': { type: 'string' },
	'tax-id': { type: 'string' },
	address: { type: 'string' },
	city: { type: 'string' },
	country: { type: 'string' },
	'notification-email': { type: 'string' },
	'member-email': { type: 'string' },
	website: { type: 'string' },
	'rotate-connector-key': { type: 'boolean' }
} as const;

const USAGE = [
	'usage: scripts/provision.ts --registered-name <name> --tax-id <ein> --address <street> --city <city>',
	'         --country <country> --notification-email <address> --member-email <address>',
	'         --website <https://give.example.org>',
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
	readonly memberEmail: string;
	readonly website: string;
};

type Problem = { readonly flag: string; readonly message: string };

export type ProvisionOutcome =
	| {
			readonly kind: 'created';
			readonly organisation: string;
			readonly formId: string;
			readonly origins: readonly string[];
			readonly member: string;
			readonly invitationLink: string;
			readonly invitationExpiresAt: Date;
			readonly connectorKey: string;
	  }
	| {
			readonly kind: 'present';
			readonly organisation: string;
			readonly connectorKey: ListedConnection | null;
	  }
	| { readonly kind: 'refused'; readonly problems: readonly Problem[] };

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

/** the `present` outcome where the database has a profile, or `null` where it has none. */
async function alreadySetUp(db: Db): Promise<ProvisionOutcome | null> {
	const profile = await readOrgProfile(db);
	if (profile === null) return null;
	return { kind: 'present', organisation: profile.legalName, connectorKey: await readSetupKey(db) };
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
	const present = await alreadySetUp(db);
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

	const invitation = await prepareInvitation(db, {
		email: request.memberEmail,
		now,
		invitedBy: null
	});
	if (!invitation.ok) {
		problems.push({
			flag: '--member-email',
			message:
				invitation.reason === 'member'
					? 'already signs in here'
					: 'must be an email address, like name@example.org'
		});
	}

	if (!org.ok || !form.ok || !invitation.ok || problems.length > 0) {
		return { kind: 'refused', problems };
	}

	const formInsert = ownedFormInsert(db, form.value);
	const key = setupKeyInsert(db, now);
	try {
		await db.batch([
			// a plain insert, first: a run that read no profile and lost the race to another one
			// fails here on the primary key, and its whole batch rolls back with it.
			newOrgProfileStatement(db, org.value),
			formInsert.statement,
			...addSitesStatements(db, added, stored.length),
			...invitation.statements,
			key.statement
		]);
	} catch (error) {
		if (sqliteResultCode(error) !== 'SQLITE_CONSTRAINT_PRIMARYKEY') throw error;
		const present = await alreadySetUp(db);
		if (present === null) throw error;
		return present;
	}

	return {
		kind: 'created',
		organisation: org.value.legalName,
		formId: formInsert.id,
		origins,
		member: invitation.email,
		// `/join` is the page the Members screen's invitation link opens too
		// (../../routes/_app.admin.members.tsx).
		invitationLink: `${linkOrigin}/join?token=${invitation.token}`,
		invitationExpiresAt: invitation.expiresAt,
		connectorKey: key.key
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
	return withDatabase(url, migrations, async (db) =>
		report(
			await provisionSite(
				db,
				{
					registeredName: text('registered-name'),
					taxId: text('tax-id'),
					address: text('address'),
					city: text('city'),
					country: text('country'),
					notificationEmail: text('notification-email'),
					memberEmail: text('member-email'),
					website: text('website')
				},
				linkOrigin,
				now
			)
		)
	);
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
				`Already set up for ${outcome.organisation}. Nothing was changed.`,
				outcome.connectorKey === null
					? 'No connector key from setup is live. The provision command with `--rotate-connector-key` mints one.'
					: `A connector key from setup exists (${masked(outcome.connectorKey)}). ` +
						'It is not shown again; the provision command with `--rotate-connector-key` replaces a lost one.'
			]
		};
	}
	return {
		ok: true,
		lines: [
			`Set up ${outcome.organisation}.`,
			`Created: the organisation's details; a donation form (${outcome.formId}) allowed on ${outcome.origins.join(' and ')}; those sites on the sites list; an invitation for ${outcome.member}; one connector key.`,
			'Left alone: payments, mail and Turnstile keys, which are set in .env.',
			`Invitation link (shown once, good until ${outcome.invitationExpiresAt.toISOString()}): ${outcome.invitationLink}`,
			`Connector key (shown once, keep it): ${outcome.connectorKey}`
		]
	};
}
