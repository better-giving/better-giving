import { FREQUENCIES } from '@better-giving/form/v1';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { programChanged } from '$lib/admin/page-edit/changed';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import type { FormInputValues } from '$lib/forms/fields';
import type { GivingChoice } from '$lib/forms/giving-choice';
import { chosen } from '$lib/forms/giving-choice.testing';
import { boxesOf } from '$lib/forms/giving-choice-input';
import { type FormReadinessLine, LIVE_WITHHELD } from '$lib/forms/readiness';
import { createAuth } from '$lib/server/auth';
import { resolveAuthSecret } from '$lib/server/auth/signing-key';
import { createDb, type Db } from '$lib/server/db/client';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { edgeCache } from '$lib/server/edge-cache.testing';
import { redirectWithFlash, SAVED_FLASH } from '$lib/server/flash';
import { readForm } from '$lib/server/forms/queries';
import { noteGift } from '$lib/server/pages/settled-gifts.testing';
import { saveGivingChoice } from '$lib/server/payments/giving-choice';
import { refusing } from '$lib/server/payments/provider';
import { wallets } from '../form-wallets.testing';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { signInAsMember } from '../staff-session.testing';
import { finishSetup } from '../webhook-routes.testing';
import * as editor from './admin.forms.$id';

// a db spec because every case here reads or writes a row. the half of this route that never
// reaches the database — a submission the parser rejects — is in `admin.forms.$id.spec.ts` beside
// this file.
//
// the chain is mounted rather than the loader called, which is ../route-request.testing.ts's
// pattern: the session gate is this route's own `middleware` and the handle is on the request
// context, so a loader called on its own is a loader with the gate never run.
//
// the deploy-time values ride in a per-request `env`: whether any processor's keys are set is one
// of the two things the Active gate turns on, and the organisation's row is the other.
//
// no case here is about adding or dropping a row. the amounts editor is the form layer's own list
// field, so a row added or removed by the card's own controls is browser state that reaches no
// action, and there is nothing written for a case to read. what that leaves — a moved row leaving
// the save offering itself — is the form layer's own reading, mounted by `useAdminForm` in
// `$lib/admin/use-admin-form.ts` and asserted over a real document in
// `../lib/admin/use-admin-form.dom.spec.tsx`.

/** the origin every request in this file arrives on. not loopback, so the cookie is `__Host-`. */
const ORIGIN = 'https://donations.example.workers.dev';

/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
const PASSWORD = 'a-long-enough-password';

/** the form these cases edit, written by this file: no migration seeds one. */
const FORM_ID = 'frm_editformtest111';

/** a second form, on the sites this one is not, so the picker has sites to suggest. */
const OTHER_FORM_ID = 'frm_otherformtest11';

/** the address this screen answers on, which is also where its own redirects leave a marker. */
const EDITOR_PATH = `/admin/forms/${FORM_ID}`;

const SETTINGS_FORM = 'form-edit-settings';
const ORIGINS_FORM = 'form-edit-origins';
const ARCHIVE_FORM = 'form-archive';

let db: Db;
let request: RouteRequester;
/** the bindings of a deployment whose four set-up jobs are done: what `request` is sent with. */
let bindings: Env;
let session: string;

/**
 * the fund every form is pointed at, read out of the seeded chart rather than written down.
 *
 * it is no box on this screen and no group's write touches the column — the account is
 * `createForm`'s own decision (`$lib/server/forms/queries.ts`) — so what the cases below assert
 * about it is that a save left it where it stood.
 */
let revenueAccountId: string;

beforeAll(async () => {
	db = createDb(client);
	request = mountRoutes([{ path: 'admin/forms/:id', module: editor }]);
	session = await signIn();

	const row = await first<{ id: string }>(
		stmt(`select id from account where is_postable = 1 and code = '4110'`)
	);
	if (!row)
		throw new Error(
			'no 4110 account — has the chart of accounts in migrations/0000_initial_schema.sql moved?'
		);
	revenueAccountId = row.id;
});

/** the one address `signInAsMember` in ../staff-session.testing.ts invites. */
const COLLEAGUE = 'nadia@riverbanktrust.org';

/**
 * a colleague signed in, after clearing the one an earlier case in this file invited: the fixture
 * invites one fixed address, and a second invite to it is refused as already a member.
 */
async function signInColleague(): Promise<string> {
	await run(stmt('delete from auth_member_invitation where email = ?', COLLEAGUE));
	await run(stmt('delete from auth_user where email = ?', COLLEAGUE));
	return signInAsMember(db, { env: bindings, password: PASSWORD, origin: ORIGIN });
}

beforeEach(async () => {
	// a gift's rows before the forms, then `page` and `supporter_page`: each points at a form, and
	// nothing carries an ON DELETE.
	for (const table of [
		'zapier_delivery',
		'quickbooks_sync',
		'ledger_entry',
		'entry_group',
		'payment',
		'line_item',
		'gift_match',
		'donation'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await run(stmt('delete from page'));
	await run(stmt('delete from supporter_page'));
	await run(stmt('delete from supporter'));
	await run(stmt('delete from form'));
	// after the forms, because `form.program_id` points here and nothing carries an ON DELETE.
	await run(stmt('delete from program'));
	// every case starts from a deployment whose forms could serve, so the ones about the
	// organisation's identity are the only ones that say anything about it.
	await saveIdentity();
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins,
		                   created_at, updated_at)
		 values (?, 'General Fund', 'draft', ?, 'USD', 500, 1000000, '[2500]',
		         '["https://acme.org"]', 0, 0)`,
			FORM_ID,
			revenueAccountId
		)
	);
	// a second form on two more sites, so neither suggested site belongs to the form being edited.
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins,
		                   created_at, updated_at)
		 values (?, 'Events', 'draft', ?, 'USD', 500, 1000000, '[2500]',
		         '["https://give.acme.org","https://events.acme.org"]', 0, 0)`,
			OTHER_FORM_ID,
			revenueAccountId
		)
	);
	// last, so the set-up jobs are read off the identity this case starts from.
	bindings = await finishSetup(PASSWORD);
});

/** a real session, as the `Cookie` header a browser would send back. */
async function signIn(): Promise<string> {
	const signingKey = await resolveAuthSecret(db, {});
	if (!signingKey.ok) throw new Error(signingKey.cause);

	const auth = createAuth(
		db,
		{ ADMIN_PASSWORD: PASSWORD },
		{ secret: signingKey.secret, requestOrigin: ORIGIN }
	);
	const { headers } = await auth.api.signInStaff({
		body: { password: PASSWORD },
		headers: new Headers({ origin: ORIGIN }),
		returnHeaders: true
	});

	const cookies = headers.getSetCookie().map((value) => value.split(';', 1)[0]);
	expect(cookies.length).toBeGreaterThan(0);
	// a browser that signed in holds the returning-staff marker as well, so the gate has none to add
	// beside the cookie this case is about ($lib/staff-marker.ts).
	return [...cookies, 'bg_staff_seen=1'].join('; ');
}

/** no organisation details at all, which is what a fresh deployment has. */
async function clearOrgProfile(): Promise<void> {
	await run(stmt('delete from org_profile'));
}

/**
 * the two columns a donation form is refused without, as a case wants them.
 *
 * written past drizzle for the reason the form fixture is: what the loader reads is a column, and a
 * fixture going through the query that reads it would be testing itself.
 *
 * `legalName` is not nullable — the column carries `org_profile_legal_name_not_blank_check` — so
 * the only reachable state without one is no row at all, which `clearOrgProfile` is.
 */
async function saveIdentity(over: { taxId?: string | null } = {}): Promise<void> {
	const { taxId } = { taxId: '12-3456789', ...over };
	await clearOrgProfile();
	await run(
		stmt(
			`insert into org_profile (id, legal_name, tax_id, created_at, updated_at)
		 values ('default', 'Acme Foundation', ?, 0, 0)`,
			taxId
		)
	);
}

/**
 * runs `during` with `table` out of reach, and puts it back whatever happens.
 *
 * renamed rather than dropped, so the migrations' own constraints and the rows around it survive —
 * the shape ./_app.admin.books.db.spec.ts takes for a read that could not be answered.
 */
async function withoutTable<T>(table: string, during: () => Promise<T>): Promise<T> {
	await run(stmt(`alter table ${table} rename to ${table}_hidden`));
	try {
		return await during();
	} finally {
		await run(stmt(`alter table ${table}_hidden rename to ${table}`));
	}
}

/**
 * the deploy-time values a fully set-up deployment holds: Stripe's keys and its notice secret
 * among them, so nothing stands in the way of Active.
 */
const READY: Record<string, string> = {
	STRIPE_PUBLISHABLE_KEY: 'pk_test_publishable',
	STRIPE_SECRET_KEY: 'sk_test_secret',
	STRIPE_WEBHOOK_SECRET: 'whsec_signing',
	SMTP_HOST: 'smtp.hopefoundation.org',
	SMTP_PORT: '465',
	SMTP_USERNAME: 'mailer',
	SMTP_PASSWORD: 'a-mail-password',
	MAIL_FROM: 'donations@hopefoundation.org'
};

/** a deployment set up with nothing: no processor keys, no mail. */
const NOTHING_SET: Record<string, string> = Object.fromEntries(
	Object.keys(READY).map((name) => [name, ''])
);

function envOf(vars: Record<string, string>): Env {
	return { ...bindings, ...vars } as Env;
}

/** the boxes each card is seeded with, as the screen is handed them. */
type EditorBoxes = {
	settingsBoxes: {
		name: string;
		status: string;
		program_mode: string;
		program_id: string;
		min_minor: string;
		max_minor: string;
		suggested_amounts: string[];
		amount_labels: string[];
		benefit_description: string;
		benefit_value_minor: string;
		goal_minor: string;
		landing_url: string;
		brand_colour: string;
	};
	originsBoxes: { allowed_origins: string[]; new_site: string };
};

/** what the screen is handed, off one request through the chain the deployment serves it under. */
type Loaded = {
	id: string;
	name: string;
	orgName: string | null;
	orgColour: string | null;
	raised: string;
	giving: { offered: GivingChoice; own: GivingChoice | null } | null;
	preview: { kind: string; config?: { formId: string } } | null;
	status: string;
	currency: string;
	archived: boolean;
	editor: EditorBoxes | null;
	values: FormInputValues;
	snippet: { runtime: string; element: string } | null;
	readiness: FormReadinessLine[] | null;
	sites: { site: string; forms: string[] }[];
	ownSite: string;
	programs: { value: string; label: string }[];
	retiredProgram: { value: string; label: string } | null;
	programMode: string;
	pinnedProgram: string | null;
	liveOffered: boolean;
	giftsBlocked: boolean;
	deployer: boolean;
	saved: 'settings' | 'origins' | null;
	created: boolean;
	archivedJustNow: boolean;
	confirmArchive: boolean;
	version: number;
};

/** one visit to this screen, carrying the session and whatever the browser holds beside it. */
function visit(
	options: { id?: string; query?: string; vars?: Record<string, string>; flash?: string } = {}
): Promise<Response> {
	const { id = FORM_ID, query = '', vars = READY, flash = '' } = options;
	const cookie = [session, flash].filter((value) => value !== '').join('; ');
	return request(new Request(`${ORIGIN}/admin/forms/${id}${query}`, { headers: { cookie } }), {
		env: envOf(vars)
	});
}

async function runLoad(options: Parameters<typeof visit>[0] = {}): Promise<Loaded> {
	const response = await visit(options);
	expect(response.status).toBe(200);
	return (await response.json()) as Loaded;
}

/**
 * the editor's boxes, or a failure naming the reading that has none.
 *
 * an archived form is drawn as a record rather than as an editor, so its seeds are `null` — every
 * case reading a box is about a form somebody may still edit.
 */
async function boxes(options: Parameters<typeof visit>[0] = {}): Promise<EditorBoxes> {
	const { editor: seeded } = await runLoad(options);
	if (seeded === null) throw new Error('this reading of the screen draws no editor');
	return seeded;
}

/**
 * the line of the readiness block for `job`, or a failure naming what went missing.
 *
 * looked up by job rather than by position, so a line added to the block ahead of it does not
 * quietly move these cases onto a different one.
 */
function readinessLine(loaded: Loaded, job: FormReadinessLine['job']): FormReadinessLine {
	const found = loaded.readiness?.find((line) => line.job === job);
	if (!found) throw new Error(`the readiness block has no ${job} line`);
	return found;
}

/**
 * a body as this screen's markup writes it, naming the form it was submitted from.
 *
 * the amounts are a repeating row editor, so each row carries its own indexed name; each selected
 * site repeats one name.
 */
function bodyOf(
	form: string,
	version: string,
	fields: Record<string, string | string[]>
): FormData {
	const body = new FormData();
	body.set(WHICH_FORM, form);
	body.set(RECORD_VERSION, version);
	for (const [field, value] of Object.entries(fields)) {
		if (field === 'suggested_amounts') {
			const rows = typeof value === 'string' ? [value] : value;
			rows.forEach((row, index) => {
				body.append(`suggested_amounts[${index}]`, row);
			});
			continue;
		}
		for (const one of typeof value === 'string' ? [value] : value) body.append(field, one);
	}
	return body;
}

/**
 * a submission for one card that parses, so each case states only what it is about. every box a
 * card states has to arrive, and a key from the other card is not what it receives.
 */
const CARD_BODIES: Record<string, () => Record<string, string | string[]>> = {
	[SETTINGS_FORM]: () => ({
		suggested_amounts: ['25.00', '50.00'],
		min_minor: '5.00',
		max_minor: '10000.00',
		program_mode: 'none',
		program_id: '',
		benefit_description: '',
		benefit_value_minor: '',
		goal_minor: '',
		landing_url: '',
		brand_colour: '',
		giving_choice: 'site',
		status: 'live',
		name: 'Gala 2026'
	}),
	[ORIGINS_FORM]: () => ({ allowed_origins: ['https://acme.org'], new_site: '' })
};

function submission(
	form: string,
	over: Record<string, string | string[]> = {}
): Record<string, string | string[]> {
	return { ...(CARD_BODIES[form]?.() ?? {}), ...over };
}

/** the settings card's submission with one box missing. */
function without(box: string): Record<string, string | string[]> {
	return Object.fromEntries(
		Object.entries(submission(SETTINGS_FORM)).filter(([name]) => name !== box)
	);
}

/**
 * what a rejected write hands back, off the response the deployment would send.
 *
 * `message` is the sentence keyed to no box, which on this screen is what a card says when the row
 * has gone or the write threw — and, for the archive, the whole of what a refusal can say. it is
 * read at every status rather than off the 500 arm alone, which is the one difference from the node
 * spec beside this file: the bodies here are complete, so nothing but the action's own sentence
 * reaches that key.
 */
type Failure = {
	status: number;
	valid: boolean;
	errors: Record<string, string[]>;
	message?: string;
	/** the boxes as the rejection hands them back, which is what the screen re-renders them from. */
	typed: Record<string, unknown>;
};

/**
 * the version a page drawn this moment carries: the row's own `updated_at`, read past drizzle so
 * the fixture is not the query under test. `0` when no row answers; the fixture row is inserted at
 * `0` too.
 */
async function drawnNow(id: string): Promise<string> {
	const row = await first<{ updated_at: number }>(
		stmt('select updated_at from form where id = ?', id)
	);
	return String(row?.updated_at ?? 0);
}

/** what a write that went through hands back: a redirect and the marker riding on it. */
type Redirected = { status: number; location: string | null; cookie: string | null };

/**
 * posts a body at one of this screen's forms and hands back whatever it did.
 *
 * a real request through the mounted chain, because reading the body exactly once is one of the
 * things this route owes, and calling the action directly would run it with the gate never run.
 */
async function post(
	form: string,
	id: string,
	fields: Record<string, string | string[]>,
	vars: Record<string, string> = READY,
	{
		version,
		cookie = session,
		query = ''
	}: { version?: string; cookie?: string; query?: string } = {}
): Promise<{ redirect?: Redirected; failure?: Failure; status?: number; sentence?: string }> {
	// only the deployer sends a named site input, even when empty.
	const submitted =
		form === ORIGINS_FORM && cookie === session ? { new_site: '', ...fields } : fields;
	const response = await request(
		new Request(`${ORIGIN}/admin/forms/${id}${query}`, {
			method: 'POST',
			headers: { cookie },
			body: bodyOf(form, version ?? (await drawnNow(id)), submitted)
		}),
		{ env: envOf(vars) }
	);

	if (response.status === 303) {
		return {
			redirect: {
				status: response.status,
				location: response.headers.get('Location'),
				cookie: response.headers.get('Set-Cookie')
			}
		};
	}
	const body = (await response.json()) as
		| string
		| {
				form: {
					result: {
						status?: string;
						error?: Record<string, string[]>;
						initialValue?: Record<string, unknown>;
					};
				};
		  };
	// a thrown not-found carries a sentence and no form result: the screen saying the save is not
	// this session's.
	if (typeof body === 'string') return { status: response.status, sentence: body };
	const keyed = body.form.result.error ?? {};
	const banner = keyed['']?.at(-1);
	return {
		failure: {
			status: response.status,
			valid: body.form.result.status !== 'error',
			errors: Object.fromEntries(Object.entries(keyed).filter(([field]) => field !== '')),
			...(banner === undefined ? {} : { message: banner }),
			typed: body.form.result.initialValue ?? {}
		}
	};
}

/**
 * a marker left for an address, as the pair a browser sends back.
 *
 * built by writing a real redirect rather than by spelling a cookie here: what has to reach this
 * loader is whatever `redirectWithFlash` produced, and a hand-written value would go on passing
 * after the transport changed shape.
 */
async function markerFor(
	name: typeof SAVED_FLASH,
	destination: string,
	marker: string
): Promise<string> {
	const sent = await redirectWithFlash(
		new Request(`${ORIGIN}${EDITOR_PATH}`),
		name,
		destination,
		marker
	);
	const header = sent.headers.get('Set-Cookie');
	if (header === null) throw new Error('the redirect wrote no cookie');
	return header.split(';')[0] ?? '';
}

/** the cookie pair a redirect handed the browser, ready to send back on the next request. */
function held(cookie: string | null | undefined): string {
	return cookie?.split(';')[0] ?? '';
}

/** a cause, written past drizzle so a fixture is not also exercising the queries under test. */
async function insertProgram(id: string, name: string, archived = false): Promise<string> {
	await run(
		stmt(
			`insert into program (id, name, status, created_at, updated_at, archived_at)
		 values (?, ?, ?, 0, 0, ?)`,
			id,
			name,
			archived ? 'archived' : 'active',
			archived ? 0 : null
		)
	);
	return id;
}

/** pins the fixture form past the queries, for the same reason. */
async function pinInPlace(programId: string): Promise<void> {
	await run(
		stmt(`update form set program_mode = 'pinned', program_id = ? where id = ?`, programId, FORM_ID)
	);
}

/** publishes the form past the queries, so the thing under test is not what set it up. */
async function goLive(id = FORM_ID): Promise<void> {
	await run(stmt('update form set status = ? where id = ?', 'live', id));
}

/** retires the form past the queries, so the thing under test is not what set it up. */
async function archiveInPlace(id = FORM_ID): Promise<void> {
	await run(stmt('update form set archived_at = 1, status = ? where id = ?', 'archived', id));
}

/** the donation-settings rows the page-owned cases below write, one per kind of page. */
const OWNED = { donation_page: 'frm_donationpage001', campaign: 'frm_campaignowned01' } as const;

/**
 * a live donation-settings row owned by a page of `type`, written past drizzle so the fixture is not
 * the query under test. the campaign is named, the Home page is not (`page_name_check`).
 */
async function pageOwned(type: keyof typeof OWNED): Promise<string> {
	const id = OWNED[type];
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins, created_at, updated_at)
		 values (?, 'Page settings', 'live', ?, 'USD', 500, 1000000, '[2500]', '[]', 0, 0)`,
			id,
			revenueAccountId
		)
	);
	const campaign = type === 'campaign';
	await run(
		stmt(
			`insert into page (id, type, name, slug, form_id, content, published, first_published_at, created_at, updated_at)
		 values (?, ?, ?, ?, ?, '{}', 1, 0, 0, 0)`,
			`pge_${id}`,
			type,
			campaign ? 'Winter coats' : null,
			campaign ? 'winter-coats' : null,
			id
		)
	);
	return id;
}

/** whose form a page-owned row is, and the screen it is edited on. */
const OWNED_BY = {
	donation_page: 'This form belongs to your Home page. Edit it from Home page.',
	campaign: 'This form belongs to the campaign “Winter coats”. Edit it from Campaigns.'
} as const;

describe('/admin/forms/[id] — a page’s own donation settings', () => {
	it.each(['donation_page', 'campaign'] as const)(
		'404s for the row a %s owns, naming the page and its screen',
		async (type) => {
			const id = await pageOwned(type);
			const response = await visit({ id });
			expect(response.status).toBe(404);
			expect(await response.json()).toBe(OWNED_BY[type]);
		}
	);
});

describe('/admin/forms/[id] — a write aimed at a page’s own donation settings', () => {
	it.each(['donation_page', 'campaign'] as const)(
		'refuses both cards’ saves on the row a %s owns, naming the page, and writes nothing',
		async (type) => {
			// no screen draws these boxes for a page's row, so this is a hand-built body. the refusal
			// is at the write's own `where`, and the sentence comes off the read after it.
			const id = await pageOwned(type);
			const before = await readForm(db, id);

			for (const form of [SETTINGS_FORM, ORIGINS_FORM]) {
				const { failure } = await post(form, id, submission(form));
				expect(failure?.status, form).toBe(404);
				expect(failure?.message, form).toBe(`Nothing was changed. ${OWNED_BY[type]}`);
				expect(failure?.errors, form).toEqual({});
			}
			expect(await readForm(db, id)).toEqual(before);
		}
	);

	it.each(['donation_page', 'campaign'] as const)(
		'refuses to archive the row a %s owns, naming the page, and leaves it serving',
		async (type) => {
			const id = await pageOwned(type);
			const { failure } = await post(ARCHIVE_FORM, id, {});
			expect(failure?.status).toBe(404);
			expect(failure?.message).toBe(`Nothing was changed. ${OWNED_BY[type]}`);
			expect((await readForm(db, id))?.status).toBe('live');
		}
	);

	it('saves both cards and the archive of a form while leaving every page’s settings as they were', async () => {
		const owned = [await pageOwned('donation_page'), await pageOwned('campaign')];
		const before = await Promise.all(owned.map((id) => readForm(db, id)));

		for (const form of [SETTINGS_FORM, ORIGINS_FORM, ARCHIVE_FORM]) {
			const { redirect } = await post(form, FORM_ID, submission(form));
			expect(redirect?.status, form).toBe(303);
		}
		// the form's own writes landed, so the read below is of rows the same statements reached past.
		expect((await readForm(db, FORM_ID))?.name).toBe('Gala 2026');
		expect(await Promise.all(owned.map((id) => readForm(db, id)))).toEqual(before);
	});
});

/** a live donation-settings row a supporter's pending fundraiser owns, written past drizzle. */
async function fundraiserOwned(): Promise<string> {
	const id = 'frm_fundraiserowned';
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins, created_at, updated_at)
		 values (?, 'Supporter campaign: Run for the shelter', 'live', ?, 'USD', 500, 1000000, '[2500]', '[]', 0, 0)`,
			id,
			revenueAccountId
		)
	);
	await run(
		stmt(
			`insert into supporter (id, email, name, created_at)
			 values ('019fb600-0000-7000-8000-0000000000f1', 'maya@example.org', 'Maya Rivera', 0)`
		)
	);
	await run(
		stmt(
			`insert into supporter_page (id, supporter_id, slug, title, story, goal_minor, currency,
			                            form_id, status, created_at, updated_at)
			 values ('019fb600-0000-7000-8000-0000000000f2', '019fb600-0000-7000-8000-0000000000f1',
			         'run-for-the-shelter', 'Run for the shelter', 'I am running.', 50000, 'USD', ?,
			         'pending', 0, 0)`,
			id
		)
	);
	return id;
}

describe('/admin/forms/[id] — a supporter fundraiser’s own donation settings', () => {
	it('404s for the row, naming the fundraiser', async () => {
		const id = await fundraiserOwned();
		const response = await visit({ id });
		expect(response.status).toBe(404);
		expect(await response.json()).toBe(
			'This form belongs to the supporter campaign “Run for the shelter” and can’t be edited here.'
		);
	});

	it('refuses every save and the archive as the fundraiser’s, never as stale, and writes nothing', async () => {
		const id = await fundraiserOwned();
		const before = await readForm(db, id);
		for (const form of [SETTINGS_FORM, ORIGINS_FORM]) {
			const { failure } = await post(form, id, submission(form));
			expect(failure?.status, form).toBe(404);
			expect(failure?.message, form).toContain('the supporter campaign “Run for the shelter”');
		}
		const { failure } = await post(ARCHIVE_FORM, id, {});
		expect(failure?.status).toBe(404);
		expect(failure?.message).toContain('the supporter campaign “Run for the shelter”');
		expect(await readForm(db, id)).toEqual(before);
	});
});

describe('/admin/forms/[id] with no session', () => {
	it('sends a read and a save to sign in, and changes nothing', async () => {
		const before = await readForm(db, FORM_ID);

		// the page is outside the admin shell, so its own gate is the only one in front of it.
		const read = await request(new Request(`${ORIGIN}${EDITOR_PATH}`), { env: envOf(READY) });
		expect(read.status).toBe(303);
		expect(read.headers.get('location')).toMatch(/^\/login/);

		const { redirect } = await post(SETTINGS_FORM, FORM_ID, submission(SETTINGS_FORM), READY, {
			cookie: ''
		});
		expect(redirect?.location).toMatch(/^\/login/);
		expect(await readForm(db, FORM_ID)).toEqual(before);
	});
});

describe('/admin/forms/[id] load', () => {
	it('renders the stored form into the boxes it was typed in', async () => {
		const { id, values, currency } = await runLoad();
		expect(id).toBe(FORM_ID);
		expect(values).toMatchObject({
			name: 'General Fund',
			status: 'draft',
			// the row holds 500, 1000000 and [2500]; the boxes hold what an operator types, grouped
			// as the box draws it, which is major units with no cents where there are none — the two
			// are the same amounts read in the two directions `$lib/forms/amounts.ts` converts between.
			suggested_amounts: ['25'],
			min_minor: '5',
			max_minor: '10,000',
			allowed_origins: ['https://acme.org']
		});
		// the mark before every amount box is read off this.
		expect(currency).toBe('USD');
	});

	// a box opened blank over a stored benefit would wipe it at the next save of the amounts.
	it('opens the benefit boxes on the stored benefit', async () => {
		await run(
			stmt(
				`update form set benefit_description = 'two gala tickets', benefit_value_minor = 400
				 where id = ?`,
				FORM_ID
			)
		);

		expect((await boxes()).settingsBoxes).toMatchObject({
			benefit_description: 'two gala tickets',
			benefit_value_minor: '4'
		});
	});

	it('opens a form that suggests no amounts with one box to type in', async () => {
		// the same rule the sites are seeded under, for the same reason: a group whose only control
		// is Add has nothing to type into. the blank is not a value — `readSuggestedAmounts` in
		// `$lib/forms/amounts.ts` drops a row nobody typed into — so a form that stores no tiles is
		// unchanged by opening this screen and saving it.
		await run(stmt('update form set suggested_amounts = ? where id = ?', '[]', FORM_ID));
		expect((await boxes()).settingsBoxes.suggested_amounts).toEqual(['']);
		// and the record an archived form renders reads the row rather than the boxes: no amounts is
		// no amounts, not one blank.
		expect((await runLoad()).values.suggested_amounts).toEqual([]);
	});

	it('says a form is archived rather than pretending there is none', async () => {
		// `readForm` returns archived rows on purpose. a 404 here would tell an operator their form
		// does not exist, when what happened is that somebody retired it.
		await archiveInPlace();
		const { archived, status, editor: seeded, preview, snippet } = await runLoad();
		expect(archived).toBe(true);
		expect(status).toBe('archived');
		expect(preview).toBe(null);
		expect(snippet).toBe(null);
		// and there are no boxes at all: `updateForm*` refuses an archived row at its `where`, so a
		// box here would be one whose button never works.
		expect(seeded).toBe(null);
	});

	it('404s for an id no form carries, and says where the forms are', async () => {
		const response = await visit({ id: 'frm_nosuchformatall' });
		expect(response.status).toBe(404);
		expect(await response.json()).toBe(
			'No donation form is at this address. Forms lists the ones you have.'
		);
	});

	it('publishes the organisation blocker on a deployment nobody has filled anything in on', async () => {
		// this is the screen that sets a form live, and `publishedConfig` in
		// `$lib/server/forms/published-config.ts` refuses a config missing either identity field —
		// silently, as far as the operator's own site is concerned. what each line means is asserted
		// in `$lib/server/forms/readiness.spec.ts`; what this route owes is publishing the answer.
		await clearOrgProfile();
		expect(readinessLine(await runLoad(), 'organisation').severity).toBe('blocker');
	});

	it('publishes the processor blocker on a deployment holding no processor’s keys', async () => {
		const loaded = await runLoad({ vars: NOTHING_SET });
		expect(readinessLine(loaded, 'processor').severity).toBe('blocker');
	});

	it('publishes whether the viewer is the one who deployed the site', async () => {
		// the block is worded for who is reading: the deployer can fix every line, a member can only
		// ask them to.
		expect((await runLoad()).deployer).toBe(true);
		const member = await signInColleague();
		const response = await request(
			new Request(`${ORIGIN}${EDITOR_PATH}`, { headers: { cookie: member } }),
			{ env: envOf(READY) }
		);
		expect(response.status).toBe(200);
		expect(((await response.json()) as Loaded).deployer).toBe(false);
	});

	it('renders no block at all once every line is resolved', async () => {
		// the identity columns saved is a deployment with nothing to report, and this screen is about
		// one form rather than about configuration.
		expect((await runLoad()).readiness).toBe(null);
	});

	it('says nothing about readiness on an archived form', async () => {
		// an archived form cannot be published whatever those values hold — every `updateForm*` group
		// write refuses the row at its `where` and there is no screen that brings one back — so the
		// block would be about a state nobody reading this page can act on, on the one reading of it
		// that has no status box at all.
		await clearOrgProfile();
		await archiveInPlace();
		const { archived, readiness } = await runLoad();
		expect(archived).toBe(true);
		expect(readiness).toBe(null);
	});

	/**
	 * the deletion this screen turns on: the snippet is handed over whatever the deployment's
	 * Stripe slots hold.
	 *
	 * what the keys can charge is read on Payments, so a screen here that withheld it could only ever
	 * point somewhere it is not (./_app.admin.forms._index.tsx's header).
	 */
	it.each([
		['a deployment set up in full', READY],
		['a deployment set up with nothing', NOTHING_SET]
	] as const)('hands the snippet over on %s', async (_case, vars) => {
		const loaded = await runLoad({ vars });
		expect(loaded.snippet?.element).toContain(`form="${FORM_ID}"`);
		// and the editor is drawn in full beside it: configuring a form was never gated on the keys.
		expect(loaded.values.name).toBe('General Fund');
	});

	it('hands over the organization, the raised figure and a preview', async () => {
		// the methods Stripe would offer, held ahead of the read because this file's port answers none.
		await edgeCache().put(
			new Request(`${ORIGIN}/__offered-rails`),
			new Response(JSON.stringify(['card']), {
				headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
			})
		);
		await run(stmt('delete from org_profile'));
		expect(await runLoad()).toMatchObject({ orgName: null, orgColour: null });

		await run(
			stmt(`insert into org_profile (id, legal_name, tax_id, brand_colour, created_at, updated_at)
			 values ('default', 'Hope Shelter', '12-3456789', '#0f766e', 0, 0)`)
		);
		await noteGift(db, FORM_ID, { amountMinor: 125_000 });
		await noteGift(db, OTHER_FORM_ID, { amountMinor: 40_000 });

		const { orgName, orgColour, raised, preview } = await runLoad();
		expect(orgName).toBe('Hope Shelter');
		expect(orgColour).toBe('#0f766e');
		expect(raised).toBe('$1,250');
		expect(preview).toMatchObject({ kind: 'form', config: { formId: FORM_ID } });
	});

	it('suggests other forms’ sites with their names and keeps this form’s own sites separate', async () => {
		const { sites, ownSite } = await runLoad();
		expect(sites).toEqual([
			{ site: 'https://events.acme.org', forms: ['Events'] },
			{ site: 'https://give.acme.org', forms: ['Events'] }
		]);
		expect(ownSite).toBe(ORIGIN);
		expect((await boxes()).originsBoxes.allowed_origins).toEqual(['https://acme.org']);
	});

	it('seeds no blank chip when the form lists no site', async () => {
		await run(stmt('update form set allowed_origins = ? where id = ?', '[]', FORM_ID));
		expect((await boxes()).originsBoxes.allowed_origins).toEqual([]);
	});

	it('opens without an error on a form that lists no site', async () => {
		// a form seeded from a record reports no error until it is submitted, and the seam is what
		// gives it: a message reaches a form only through the result an action returned
		// (`$lib/admin/use-admin-form.ts`). so this screen publishes boxes and no error channel at
		// all — without that, a form that lists no site would open already refused by its own group rule,
		// over boxes nobody has touched.
		await run(stmt('update form set allowed_origins = ? where id = ?', '[]', FORM_ID));
		const seeded = await boxes();
		expect(Object.keys(seeded).sort()).toEqual(['originsBoxes', 'settingsBoxes']);
		expect(Object.keys(seeded.originsBoxes)).toEqual(['allowed_origins', 'new_site']);
	});

	it('publishes the list for an archived form too, which draws no boxes at all', async () => {
		// the read is in the same `Promise.all` as the row, so whether it was needed is not knowable
		// until after it has happened — and awaiting the row first would pay a second round trip on
		// every reading of the page that is not archived.
		await archiveInPlace();
		const loaded = await runLoad();
		expect(loaded.archived).toBe(true);
		// the other form's two: an archived form loads nowhere, so its own site is on no list
		// (`readSiteUses` in `$lib/server/forms/queries.ts`).
		expect(loaded.sites).toEqual([
			{ site: 'https://events.acme.org', forms: ['Events'] },
			{ site: 'https://give.acme.org', forms: ['Events'] }
		]);
	});
});

describe('/admin/forms/[id] — a card saves on its own', () => {
	it('writes every setting in one save and leaves the sites and the fund alone', async () => {
		await insertProgram('prg_onesavetest0001', 'Clean Water');
		const before = await readForm(db, FORM_ID);
		const { redirect } = await post(SETTINGS_FORM, FORM_ID, {
			...submission(SETTINGS_FORM),
			program_mode: 'pinned',
			program_id: 'prg_onesavetest0001',
			min_minor: '7'
		});

		expect(redirect?.status).toBe(303);
		expect(await readForm(db, FORM_ID)).toMatchObject({
			name: 'Gala 2026',
			status: 'live',
			minMinor: 700,
			maxMinor: 1_000_000,
			suggestedAmounts: [2500, 5000],
			programMode: 'pinned',
			programId: 'prg_onesavetest0001',
			// the fund is no box here: the column reads what the fixture row was inserted with.
			revenueAccountId,
			allowedOrigins: before?.allowedOrigins
		});
	});

	it('writes the benefit with the settings, and clears it when both boxes are blank', async () => {
		await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, {
				benefit_description: 'two gala tickets',
				benefit_value_minor: '4.00'
			})
		);
		expect(await readForm(db, FORM_ID)).toMatchObject({
			benefitDescription: 'two gala tickets',
			benefitValueMinor: 400
		});

		await post(SETTINGS_FORM, FORM_ID, submission(SETTINGS_FORM));
		expect(await readForm(db, FORM_ID)).toMatchObject({
			benefitDescription: null,
			benefitValueMinor: null
		});
	});

	it('writes the labels, the goal, the landing page and the colour, opens on them, and clears them blank', async () => {
		const { failure } = await post(SETTINGS_FORM, FORM_ID, {
			...submission(SETTINGS_FORM, {
				goal_minor: '12,500',
				landing_url: 'www.acme.org/thank-you',
				brand_colour: '#FF5A1F'
			}),
			'amount_labels[0]': '',
			'amount_labels[1]': 'Feeds a family for a week'
		});
		expect(failure).toBeUndefined();
		expect(await readForm(db, FORM_ID)).toMatchObject({
			amountLabels: [{ amountMinor: 5000, label: 'Feeds a family for a week' }],
			goalMinor: 1_250_000,
			landingUrl: 'https://www.acme.org/thank-you',
			brandColour: '#ff5a1f'
		});
		expect((await boxes()).settingsBoxes).toMatchObject({
			amount_labels: ['', 'Feeds a family for a week'],
			goal_minor: '12,500',
			landing_url: 'https://www.acme.org/thank-you',
			brand_colour: '#ff5a1f'
		});

		await post(SETTINGS_FORM, FORM_ID, submission(SETTINGS_FORM));
		expect(await readForm(db, FORM_ID)).toMatchObject({
			amountLabels: [],
			goalMinor: null,
			landingUrl: null,
			brandColour: null
		});
	});

	describe('its own payment methods and frequencies', () => {
		const SHOWN = chosen(['card', 'ach', 'venmo'], ['one_time', 'monthly']);
		const OWN = chosen(['ach', 'card'], ['one_time', 'monthly']);
		const own = (ticked: GivingChoice = OWN, shown = SHOWN, over: Record<string, string> = {}) =>
			submission(SETTINGS_FORM, {
				giving_choice: 'own',
				ways_to_give: boxesOf(ticked),
				ways_to_give_shown: boxesOf(shown),
				ways_to_give_order: ticked.map(({ method }) => method),
				...over
			});
		const stored = async () => (await readForm(db, FORM_ID))?.givingChoice;
		const BENEFIT = { benefit_description: 'two gala tickets', benefit_value_minor: '4.00' };

		beforeEach(async () => {
			await run(stmt('delete from giving_choice'));
		});

		it('are saved in their order, read back, and dropped when it follows the site again', async () => {
			expect((await runLoad()).giving?.own).toBeNull();

			await post(SETTINGS_FORM, FORM_ID, own(OWN, chosen(['card', 'ach'], FREQUENCIES)));
			expect((await runLoad()).giving?.own).toEqual(OWN);

			await post(SETTINGS_FORM, FORM_ID, submission(SETTINGS_FORM));
			expect((await runLoad()).giving?.own).toBeNull();
		});

		it('are first saved with the site’s frequencies where the screen drew none, and no method it did not draw', async () => {
			await post(SETTINGS_FORM, FORM_ID, own(OWN, chosen(['card', 'ach', 'venmo'])));
			expect(await stored()).toEqual(chosen(['ach', 'card'], FREQUENCIES));
		});

		it('keep what the screen did not draw, in its place', async () => {
			await post(
				SETTINGS_FORM,
				FORM_ID,
				own(chosen(['paypal', 'ach', 'card']), chosen(['card', 'ach', 'paypal'], FREQUENCIES))
			);
			await post(
				SETTINGS_FORM,
				FORM_ID,
				own(
					chosen(['paypal', 'ach', 'card']).map((way) =>
						way.method === 'card' ? way : { ...way, frequencies: [] }
					),
					chosen(['card', 'paypal'])
				)
			);
			expect(await stored()).toEqual([
				{ method: 'paypal', frequencies: [] },
				...chosen(['ach', 'card']).filter(({ method }) => method !== 'paypal')
			]);
		});

		it('are kept as they stand by a save that changed neither, whatever can be taken today', async () => {
			await post(SETTINGS_FORM, FORM_ID, own(chosen(['venmo'])));
			const { failure } = await post(
				SETTINGS_FORM,
				FORM_ID,
				own(chosen([]), chosen(['card']), { giving_choice: 'kept', name: 'Venmo appeal' })
			);
			expect(failure).toBeUndefined();
			expect(await readForm(db, FORM_ID)).toMatchObject({
				name: 'Venmo appeal',
				givingChoice: chosen(['venmo'])
			});
		});

		it('are refused, though kept, where this save adds a benefit none of them can be given with', async () => {
			const monthly = chosen(['card'], ['monthly']);
			await post(SETTINGS_FORM, FORM_ID, own(monthly));
			const { failure } = await post(
				SETTINGS_FORM,
				FORM_ID,
				own(monthly, SHOWN, { giving_choice: 'kept', ...BENEFIT })
			);
			expect(Object.keys(failure?.errors ?? {})).toEqual(['ways_to_give']);
			expect((await readForm(db, FORM_ID))?.benefitDescription).toBeNull();
		});

		it('are kept beside a benefit the form had already, whatever can be taken today', async () => {
			const cardAndFund = chosen(['card', 'daf']);
			await post(
				SETTINGS_FORM,
				FORM_ID,
				own(cardAndFund, chosen(['card', 'daf'], FREQUENCIES), BENEFIT)
			);
			const { failure } = await post(
				SETTINGS_FORM,
				FORM_ID,
				own(chosen(['daf']), chosen(['daf']), {
					...BENEFIT,
					giving_choice: 'kept',
					name: 'Gala dinner'
				})
			);
			expect(failure).toBeUndefined();
			expect(await readForm(db, FORM_ID)).toMatchObject({
				name: 'Gala dinner',
				givingChoice: cardAndFund
			});
		});

		it('are refused with nothing ticked, saving nothing', async () => {
			const before = await readForm(db, FORM_ID);
			const { failure } = await post(SETTINGS_FORM, FORM_ID, own(chosen([])));
			expect(failure?.status).toBe(400);
			expect(Object.keys(failure?.errors ?? {})).toEqual(['ways_to_give']);
			expect(await readForm(db, FORM_ID)).toEqual(before);
		});

		it('are refused where a benefit leaves none of them, saving nothing', async () => {
			const { failure } = await post(
				SETTINGS_FORM,
				FORM_ID,
				own(chosen(['card', 'ach'], ['monthly']), SHOWN, BENEFIT)
			);
			expect(Object.keys(failure?.errors ?? {})).toEqual(['ways_to_give']);
			expect(await stored()).toBeNull();
		});

		it('are refused where the site has turned every one of them off since', async () => {
			await saveGivingChoice(db, chosen(['paypal']));
			const { failure } = await post(SETTINGS_FORM, FORM_ID, own());
			expect(failure?.status).toBe(409);
			expect(await stored()).toBeNull();
		});

		it('are drawn from what the site keeps, in its order', async () => {
			const kept = (path: string, answer: readonly string[]) =>
				edgeCache().put(
					new Request(`${ORIGIN}${path}`),
					new Response(JSON.stringify(answer), { headers: { 'cache-control': 'max-age=60' } })
				);
			await kept('/__offered-rails', ['card', 'ach']);
			await kept('/__recurring-cadences', ['one_time', 'monthly', 'yearly']);
			onTestFinished(async () => {
				for (const path of ['/__offered-rails', '/__recurring-cadences']) {
					await edgeCache().delete(new Request(`${ORIGIN}${path}`));
				}
			});
			await saveGivingChoice(db, chosen(['paypal', 'ach', 'card'], ['one_time', 'yearly']));

			expect((await runLoad()).giving?.offered).toEqual([
				{ method: 'ach', frequencies: ['one_time', 'yearly'] },
				{ method: 'card', frequencies: ['one_time', 'yearly'] }
			]);
		});
	});

	it('refuses each bad box under its own name in one answer, and writes none of the rest', async () => {
		const before = await readForm(db, FORM_ID);
		const { failure } = await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, { name: '', min_minor: 'five', program_mode: 'pinned' })
		);

		expect(failure?.status).toBe(400);
		expect(Object.keys(failure?.errors ?? {}).sort()).toEqual(['min_minor', 'name', 'program_id']);
		expect(await readForm(db, FORM_ID)).toEqual(before);
	});

	it('writes amounts posted grouped the way the boxes draw them', async () => {
		const sent = await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, { max_minor: '10,000.00', suggested_amounts: ['1,000', '25'] })
		);

		expect(sent.redirect?.status).toBe(303);
		expect(await readForm(db, FORM_ID)).toMatchObject({
			maxMinor: 1_000_000,
			suggestedAmounts: [100_000, 2500]
		});
	});

	it('refuses a comma no box draws, saying where, and writes nothing', async () => {
		const before = await readForm(db, FORM_ID);
		const sent = await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, { max_minor: '25,50' })
		);

		expect(sent.failure?.errors.max_minor).toEqual([
			'must have 3 digits after each comma, and `,50` has 2, write 25.00 for $25.00'
		]);
		expect((await readForm(db, FORM_ID))?.maxMinor).toBe(before?.maxMinor);
	});

	it('writes the sites and leaves every other column alone', async () => {
		const before = await readForm(db, FORM_ID);
		await post(ORIGINS_FORM, FORM_ID, {
			allowed_origins: ['https://give.acme.org', 'https://events.acme.org']
		});

		const after = await readForm(db, FORM_ID);
		expect(after?.allowedOrigins).toEqual(['https://give.acme.org', 'https://events.acme.org']);
		expect(after?.name).toBe(before?.name);
		expect(after?.status).toBe(before?.status);
		expect(after?.minMinor).toBe(before?.minMinor);
		expect(after?.maxMinor).toBe(before?.maxMinor);
		expect(after?.suggestedAmounts).toEqual(before?.suggestedAmounts);
	});

	it('redirects each card back naming itself, so a reload does not re-post', async () => {
		const sections = [
			[SETTINGS_FORM, 'settings'],
			[ORIGINS_FORM, 'origins']
		] as const;
		for (const [form, section] of sections) {
			const { redirect } = await post(form, FORM_ID, submission(form));
			expect(redirect?.status, form).toBe(303);
			expect(redirect?.location, form).toBe(EDITOR_PATH);
			expect((await runLoad({ flash: held(redirect?.cookie) })).saved, form).toBe(section);
		}
	});

	it.each([SETTINGS_FORM, ORIGINS_FORM, ARCHIVE_FORM])(
		'retains only the selected status on return from %s',
		async (form) => {
			const { redirect } = await post(
				form,
				FORM_ID,
				form === ARCHIVE_FORM ? {} : submission(form),
				READY,
				{ query: '?status=inactive&confirm=archive&other=skip' }
			);
			expect(redirect?.location).toBe(`${EDITOR_PATH}?status=inactive`);
		}
	);
	it('drops unknown list filters on return to the record', async () => {
		const { redirect } = await post(SETTINGS_FORM, FORM_ID, submission(SETTINGS_FORM), READY, {
			query: '?status=other&next=/admin'
		});
		expect(redirect?.location).toBe(EDITOR_PATH);
	});

	it('tells a save once, and nothing at all on the reload after it', async () => {
		// the reason the marker is not in the address: a reload would confirm a save that happened
		// once, and a bookmark would confirm one from days ago. the clearing rides on the response
		// that publishes it, so a browser that applied it carries nothing on the next request.
		const { redirect } = await post(SETTINGS_FORM, FORM_ID, submission(SETTINGS_FORM));
		const landing = await visit({ flash: held(redirect?.cookie) });
		expect(((await landing.json()) as Loaded).saved).toBe('settings');
		expect(landing.headers.get('Set-Cookie')).toMatch(/max-age=0\b/i);
		expect((await runLoad()).saved).toBe(null);
	});
});

describe('/admin/forms/[id] — a card that cannot be saved', () => {
	it('refuses to write an archived form, whichever card asked, and changes nothing', async () => {
		// the page never draws a save for one, so this is a tab that was open when the form was
		// archived. both writes refuse it at the `where` — each sets columns and neither clears
		// `archived_at`, so a save that landed would leave a form the list hides forever and
		// `archiveForm` answers `false` about.
		await archiveInPlace();
		const before = await readForm(db, FORM_ID);

		for (const form of [SETTINGS_FORM, ORIGINS_FORM]) {
			const { failure } = await post(form, FORM_ID, submission(form));
			expect(failure?.status, form).toBe(400);
			// a banner rather than a field error: no box on this screen is what went wrong. and the
			// form is marked invalid whatever made it so — a rejection that still claimed to be valid
			// is one the client renders as a clean form over a 400, which is what `invalid()` is for.
			expect(failure?.message, form).toBeTypeOf('string');
			expect(failure?.valid, form).toBe(false);
			expect(failure?.errors, form).toEqual({});
		}
		expect(await readForm(db, FORM_ID)).toEqual(before);
	});

	it('writes nothing for a body with nothing in it', async () => {
		// the empty POST, pinned on the row rather than on what came back. what is worth pinning here
		// is that the refusal left the form alone — a save that got partway would leave an operator's
		// live form in a shape nobody submitted.
		await goLive();
		const before = await readForm(db, FORM_ID);

		const { failure } = await post(SETTINGS_FORM, FORM_ID, {});
		expect(failure?.status).toBe(400);
		expect(await readForm(db, FORM_ID)).toEqual(before);
	});

	it('leaves a live form live when the body never mentions its status', async () => {
		// the one thing "every stated box must arrive" buys on this route that nothing else would,
		// seen on the row. every other box on the card is refused by its own rule when the
		// schema generates it, but `status` is an enum — a generated one is its *first member*,
		// `draft` — so a body that parses in every other respect and never mentions the status would
		// save, and quietly unpublish a form that is taking money. `admin.forms.$id.spec.ts`
		// pins that the submission is refused; this pins what the refusal is protecting.
		await goLive();

		const { failure, redirect } = await post(SETTINGS_FORM, FORM_ID, without('status'));
		// asserted before the failure is read, because it is the shape the failure takes: a save that
		// went through redirects, and reading a status off `undefined` would report this as a
		// `TypeError` rather than as the form having been unpublished.
		expect(redirect).toBeUndefined();
		expect(failure?.status).toBe(400);
		expect(failure?.valid).toBe(false);

		// and the form is still the one the operator published. `name` too, because a save that wrote
		// would have renamed it to the submission's own value.
		const after = await readForm(db, FORM_ID);
		expect(after?.status).toBe('live');
		expect(after?.name).toBe('General Fund');
	});

	it('refuses an id no form carries the same way, rather than 500ing', async () => {
		const { failure } = await post(SETTINGS_FORM, 'frm_nosuchformatall', submission(SETTINGS_FORM));
		expect(failure?.status).toBe(400);
		expect(failure?.message).toBeTypeOf('string');
		expect(failure?.valid).toBe(false);
	});

	it('ignores a fund a body names, because the column is no box on this screen', async () => {
		// the account is not an input, so a hand-built body naming one is neither honoured nor
		// refused: it is a key the parser does not read, and the save leaves the column where it
		// stood. a rollup is the sharp case — `4100 Donations` is a real account no gift may name,
		// because its children already sum into it.
		const rollup = await first<{ id: string }>(
			stmt(`select id from account where is_postable = 0 and code = '4100'`)
		);

		const { redirect } = await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, { revenue_account_id: rollup?.id ?? '' })
		);
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.revenueAccountId).toBe(revenueAccountId);
	});
});

describe('/admin/forms/[id] — a save from a page drawn before another save', () => {
	/** what a save from a stale tab is refused with, up to the move it names. */
	const STALE = 'Nothing was saved: this form has changed since this page was opened.';

	it('refuses a name fix from a tab drawn while the form was a draft, and it stays live', async () => {
		// two tabs on one form. the first was drawn while it was a draft; the second publishes it.
		const tab = await runLoad();
		const published = await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, { name: 'General Fund' })
		);
		expect(published.redirect?.status).toBe(303);

		// the first tab fixes a typo, with its status box still reading what it was drawn with.
		const { failure, redirect } = await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, { name: 'General Fund 2026', status: 'draft' }),
			READY,
			{ version: String(tab.version) }
		);
		expect(redirect).toBeUndefined();
		expect(failure?.status).toBe(409);
		expect(failure?.valid).toBe(false);
		// a banner saying what to do, and no box blamed: every box on it holds a value the operator
		// may save once the page shows what moved.
		expect(failure?.errors).toEqual({});
		expect(failure?.message).toContain(STALE);
		expect(failure?.message).toContain('Reload the page');
		expect(failure?.typed).toMatchObject({ name: 'General Fund 2026', status: 'draft' });

		const after = await readForm(db, FORM_ID);
		expect(after?.status).toBe('live');
		expect(after?.name).toBe('General Fund');
	});

	it('refuses the sites from that tab too, and writes nothing', async () => {
		// one version is the row's, so a save of either card ages the other's.
		const tab = await runLoad();
		await post(SETTINGS_FORM, FORM_ID, submission(SETTINGS_FORM));
		const before = await readForm(db, FORM_ID);

		const { failure } = await post(
			ORIGINS_FORM,
			FORM_ID,
			submission(ORIGINS_FORM, { allowed_origins: [] }),
			READY,
			{ version: String(tab.version) }
		);
		expect(failure?.status).toBe(409);
		expect(failure?.message).toContain(STALE);
		expect(await readForm(db, FORM_ID)).toEqual(before);
	});

	it('still says an archived form is archived, rather than that the tab is behind', async () => {
		// both are a `where` the write missed; the archived one is the sentence an operator can act on.
		const tab = await runLoad();
		await archiveInPlace();
		const { failure } = await post(SETTINGS_FORM, FORM_ID, submission(SETTINGS_FORM), READY, {
			version: String(tab.version)
		});
		expect(failure?.status).toBe(400);
		expect(failure?.message).not.toContain(STALE);
	});

	it('refuses a body carrying no version, naming the box, and writes nothing', async () => {
		const before = await readForm(db, FORM_ID);
		const response = await request(
			new Request(`${ORIGIN}${EDITOR_PATH}`, {
				method: 'POST',
				headers: { cookie: session },
				body: (() => {
					const body = bodyOf(SETTINGS_FORM, '', submission(SETTINGS_FORM));
					body.delete(RECORD_VERSION);
					return body;
				})()
			}),
			{ env: envOf(READY) }
		);
		expect(response.status).toBe(400);
		expect(await response.text()).toContain(RECORD_VERSION);
		expect(await readForm(db, FORM_ID)).toEqual(before);
	});
});

describe('/admin/forms/[id] — Active while a blocker stands', () => {
	it('does not offer Active on the screen while the identity columns are blank', async () => {
		// the select renders `EDITABLE_FORM_STATUSES` filtered by this flag. a blocker means
		// `publishedConfig` serves nothing — `readFormConfig` (packages/form/src/config.ts) drops
		// every config without those three columns — so publishing here would produce a form that
		// renders nothing on the org's own site.
		await clearOrgProfile();
		const loaded = await runLoad();
		expect(loaded.liveOffered).toBe(false);
		expect(loaded.giftsBlocked).toBe(true);
	});

	it('offers Active once nothing stands', async () => {
		const loaded = await runLoad();
		expect(loaded.liveOffered).toBe(true);
		expect(loaded.giftsBlocked).toBe(false);
	});

	it('does not offer Active on a deployment holding no processor’s keys', async () => {
		// `publishedConfig` serves no form a donor could pay through, so a form made Active here would
		// take nothing. the snippet is still handed over: configuring a form is not gated on keys.
		const loaded = await runLoad({ vars: NOTHING_SET });
		expect(loaded.liveOffered).toBe(false);
		expect(loaded.snippet?.element).toContain(`form="${FORM_ID}"`);
	});

	it('keeps Active offered on a form that is already Active while a blocker stands', async () => {
		// a select seeded `live` with no Active option draws Inactive, so the next save of the card would
		// turn the form off and leave it off once the blocker clears.
		await goLive();
		expect((await runLoad({ vars: NOTHING_SET })).liveOffered).toBe(true);
		await clearOrgProfile();
		expect((await runLoad()).liveOffered).toBe(true);
	});

	it('does not offer Active while a processor’s payment notices are unset', async () => {
		// Active is withheld the same way it is while no processor can take a gift.
		// `formsReadiness` in $lib/server/forms/readiness.ts.
		const loaded = await runLoad({ vars: { ...READY, STRIPE_WEBHOOK_SECRET: '' } });
		expect(readinessLine(loaded, 'notices').severity).toBe('blocker');
		expect(readinessLine(loaded, 'processor').severity).toBe('blocker');
		expect(loaded.liveOffered).toBe(false);
	});

	it('withholds Active over a second processor’s unset notices, and still says forms take gifts', async () => {
		const loaded = await runLoad({
			vars: { ...READY, PAYPAL_CLIENT_ID: 'client', PAYPAL_CLIENT_SECRET: 'secret' }
		});
		expect(readinessLine(loaded, 'processor').severity).toBe('resolved');
		expect(readinessLine(loaded, 'notices').severity).toBe('blocker');
		expect(loaded.liveOffered).toBe(false);
		expect(loaded.giftsBlocked).toBe(false);
	});

	it('refuses a posted Active anyway, because a filtered option list is not a control', async () => {
		// a stale tab, a hand-built body, or a blocker that arrived between the page being drawn and
		// the button being pressed. the check is read in the action rather than carried from the
		// loader, so what it answers is the deployment as it stands at the moment of the write.
		await clearOrgProfile();
		const { failure, redirect } = await post(SETTINGS_FORM, FORM_ID, submission(SETTINGS_FORM));
		expect(redirect).toBeUndefined();
		expect(failure?.status).toBe(400);
		// keyed to the status box, because that is the one an operator can change — and the sentence
		// names the block above rather than a value, which the block already accounts for.
		expect(failure?.errors).toMatchObject({ status: [LIVE_WITHHELD] });
		expect((await readForm(db, FORM_ID))?.status).toBe('draft');
	});

	it('lets a form on its default site alone go Active', async () => {
		// where a form goes is not a second gate on Active: the default site is one every form is on.
		await run(stmt('update form set allowed_origins = ? where id = ?', '[]', FORM_ID));

		const { redirect } = await post(SETTINGS_FORM, FORM_ID, submission(SETTINGS_FORM));
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.status).toBe('live');
	});

	it('still saves the name as Inactive while the blocker stands', async () => {
		// the gate is Active and not the card: everything else about a form stays editable on a
		// deployment that cannot serve it, which is what makes the screen usable while somebody fills
		// the organisation's details in in another tab.
		await clearOrgProfile();
		const { redirect } = await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, { status: 'draft', name: 'Renamed while blocked' })
		);
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.name).toBe('Renamed while blocked');
	});

	it('renames a form that is already Active while a blocker stands, and it stays Active', async () => {
		// the box was seeded `live` and offered it, so the save posts `live` back. a blocker
		// withholds the move to Active; it never takes Active away from a form that has it.
		await goLive();
		const { redirect } = await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, { name: 'Renamed while blocked', status: 'live' }),
			NOTHING_SET
		);
		expect(redirect?.status).toBe(303);
		expect(await readForm(db, FORM_ID)).toMatchObject({
			name: 'Renamed while blocked',
			status: 'live'
		});
	});

	it('refuses a posted Active on a deployment holding no processor’s keys', async () => {
		const { failure, redirect } = await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, { status: 'live' }),
			NOTHING_SET
		);
		expect(redirect).toBeUndefined();
		expect(failure?.status).toBe(400);
		expect(failure?.errors).toMatchObject({ status: [LIVE_WITHHELD] });
		expect((await readForm(db, FORM_ID))?.status).toBe('draft');
	});

	it('accepts a posted Active once both blockers clear, and not before', async () => {
		await clearOrgProfile();
		const live = submission(SETTINGS_FORM, { status: 'live' });
		expect((await post(SETTINGS_FORM, FORM_ID, live, NOTHING_SET)).failure?.status).toBe(400);
		await saveIdentity();
		expect((await post(SETTINGS_FORM, FORM_ID, live, NOTHING_SET)).failure?.status).toBe(400);
		const { redirect } = await post(SETTINGS_FORM, FORM_ID, live);
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.status).toBe('live');
	});

	it('refuses a posted Active while only a processor’s payment notices are unset', async () => {
		const { failure, redirect } = await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, { status: 'live' }),
			{
				...READY,
				STRIPE_WEBHOOK_SECRET: ''
			}
		);
		expect(redirect).toBeUndefined();
		expect(failure?.status).toBe(400);
		expect(failure?.errors).toMatchObject({ status: [LIVE_WITHHELD] });
		expect((await readForm(db, FORM_ID))?.status).toBe('draft');
	});
});

describe('/admin/forms/[id] — a read a save makes that could not be answered', () => {
	it('answers a failed Active re-check with the card’s own sentence, keeping what was typed', async () => {
		const { failure } = await withoutTable('org_profile', () =>
			post(SETTINGS_FORM, FORM_ID, submission(SETTINGS_FORM))
		);
		expect(failure?.status).toBe(500);
		expect(failure?.message).toBe('Saving this form failed and nothing was changed. Try again.');
		expect(failure?.typed).toMatchObject({ name: 'Gala 2026', status: 'live' });
		expect((await readForm(db, FORM_ID))?.status).toBe('draft');
	});
});

describe('/admin/forms/[id] — the sites field', () => {
	it('selects a second listed site and leaves the first where it was', async () => {
		await post(ORIGINS_FORM, FORM_ID, {
			allowed_origins: ['https://acme.org', 'https://give.acme.org']
		});
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual([
			'https://acme.org',
			'https://give.acme.org'
		]);
	});

	it('lands two saves made from one mounted screen, with no reload between them', async () => {
		// the screen is drawn once and saved twice, which is an operator adding a site, saving,
		// and then removing another. the one thing on the body that ages is the version, and the
		// first save's redirect revalidates the loader, so the second carries the one that landing
		// published rather than the one the screen was first drawn with.
		const drawn = await runLoad();
		const first = await post(
			ORIGINS_FORM,
			FORM_ID,
			{ allowed_origins: ['https://acme.org', 'https://give.acme.org'] },
			READY,
			{ version: String(drawn.version) }
		);
		expect(first.redirect?.status).toBe(303);

		const landing = await runLoad({ flash: held(first.redirect?.cookie) });
		const second = await post(
			ORIGINS_FORM,
			FORM_ID,
			{ allowed_origins: ['https://give.acme.org'] },
			READY,
			{ version: String(landing.version) }
		);
		expect(second.failure).toBeUndefined();
		expect(second.redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual(['https://give.acme.org']);
	});

	it('takes every listed site off a form, which leaves it on its default site', async () => {
		// the default site is stored on no form, so nothing posted here can take it off.
		//
		// the card with nothing selected submits no `allowed_origins` at all, which is the body this
		// posts beside the empty site input.
		const { failure, redirect } = await post(ORIGINS_FORM, FORM_ID, { new_site: '' });
		expect(failure).toBeUndefined();
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual([]);
	});

	it('names the pinned address as the default site, and stores it on no form', async () => {
		const vars = { ...READY, BETTER_AUTH_URL: 'https://donate.example.org' };
		const { ownSite, snippet } = await runLoad({ vars });
		expect(ownSite).toBe('https://donate.example.org');
		expect(snippet?.runtime).toContain('src="https://donate.example.org/embed.js"');

		const { redirect } = await post(
			ORIGINS_FORM,
			FORM_ID,
			{ allowed_origins: ['https://acme.org'], new_site: 'donate.example.org' },
			vars
		);
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual(['https://acme.org']);
	});

	it('saves a site no form was on yet, which other forms then suggest', async () => {
		const { redirect } = await post(ORIGINS_FORM, FORM_ID, {
			allowed_origins: ['https://acme.org', 'https://new.example.org']
		});
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual([
			'https://acme.org',
			'https://new.example.org'
		]);
		expect((await runLoad({ id: OTHER_FORM_ID })).sites).toContainEqual({
			site: 'https://new.example.org',
			forms: ['General Fund']
		});
	});

	it('saves the origin of an address typed just before Save', async () => {
		const { redirect } = await post(ORIGINS_FORM, FORM_ID, {
			allowed_origins: ['https://acme.org'],
			new_site: 'www.charity.org/donate'
		});
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual([
			'https://acme.org',
			'https://www.charity.org'
		]);
	});

	it('adds a typed site that is already selected once, not twice', async () => {
		const { redirect } = await post(ORIGINS_FORM, FORM_ID, {
			allowed_origins: ['https://acme.org'],
			new_site: 'ACME.org'
		});
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual(['https://acme.org']);
	});

	it('skips the deployment’s own address when typed', async () => {
		const { redirect } = await post(ORIGINS_FORM, FORM_ID, {
			allowed_origins: ['https://acme.org'],
			new_site: ORIGIN
		});
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual(['https://acme.org']);
	});

	it('refuses a typed site it cannot read, under the site input, and saves nothing', async () => {
		const { failure, redirect } = await post(ORIGINS_FORM, FORM_ID, {
			allowed_origins: ['https://acme.org', 'https://give.acme.org'],
			new_site: 'http://example.org'
		});
		expect(redirect).toBeUndefined();
		expect(failure?.status).toBe(400);
		expect(failure?.errors.new_site).toEqual(['Use the address that starts with https://']);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual(['https://acme.org']);
	});

	it('takes a site off this form and no other', async () => {
		await post(ORIGINS_FORM, FORM_ID, { allowed_origins: ['https://give.acme.org'] });
		const { redirect } = await post(ORIGINS_FORM, FORM_ID, {});
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual([]);
		expect((await readForm(db, OTHER_FORM_ID))?.allowedOrigins).toEqual([
			'https://give.acme.org',
			'https://events.acme.org'
		]);
	});

	it('stores a padded site trimmed', async () => {
		// the check reads through `readOriginList`, which is the same trim and dedupe the parse does.
		const { redirect } = await post(ORIGINS_FORM, FORM_ID, {
			allowed_origins: ['  https://acme.org  ']
		});
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual(['https://acme.org']);
	});

	it('registers the deployment’s own address and every form’s sites for wallets after a save', async () => {
		const { redirect } = await post(ORIGINS_FORM, FORM_ID, {
			allowed_origins: ['https://acme.org', 'https://new.example.org']
		});
		expect(redirect?.status).toBe(303);
		expect(wallets.registered).toEqual([
			new URL(ORIGIN).hostname,
			'acme.org',
			'events.acme.org',
			'give.acme.org',
			'new.example.org'
		]);
	});

	it('registers nothing on a deployment holding no Stripe key, and still saves', async () => {
		const { redirect } = await post(
			ORIGINS_FORM,
			FORM_ID,
			{ allowed_origins: ['https://new.example.org'] },
			{ ...READY, STRIPE_SECRET_KEY: '', STRIPE_PUBLISHABLE_KEY: '' }
		);
		expect(redirect?.status).toBe(303);
		expect(wallets.registered).toEqual([]);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual(['https://new.example.org']);
	});

	it('still saves when Stripe cannot be read, and logs what it could not do', async () => {
		wallets.stripe = refusing('stripe', 'unreachable', 'Stripe did not answer');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { failure, redirect } = await post(ORIGINS_FORM, FORM_ID, {
			allowed_origins: ['https://new.example.org']
		});
		expect(failure).toBeUndefined();
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual(['https://new.example.org']);
		expect(logged).toHaveBeenCalledWith(expect.any(String), 'Stripe did not answer');
	});

	it('keeps the save and warns about the one site Stripe refuses to register', async () => {
		const stripe = wallets.stripe;
		wallets.stripe = {
			...stripe,
			async registerWalletDomain(host) {
				if (host === 'appeal.example.org') {
					return { ok: false, reason: 'unreachable', detail: 'Registration failed' };
				}
				return stripe.registerWalletDomain(host);
			}
		};
		const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { redirect } = await post(ORIGINS_FORM, FORM_ID, {
			allowed_origins: ['https://appeal.example.org']
		});
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual(['https://appeal.example.org']);
		expect(warned).toHaveBeenCalledWith(
			expect.stringContaining('appeal.example.org'),
			'Registration failed'
		);
		expect(wallets.registered).toEqual([
			new URL(ORIGIN).hostname,
			'events.acme.org',
			'give.acme.org'
		]);
	});

	it('saves a member’s selection of sites some form is on, and registers every form’s sites', async () => {
		// a member may select any site a form already uses.
		const member = await signInColleague();
		const { redirect } = await post(
			ORIGINS_FORM,
			FORM_ID,
			{ allowed_origins: ['https://acme.org', 'https://give.acme.org'] },
			READY,
			{ cookie: member }
		);
		expect(redirect?.status).toBe(303);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual([
			'https://acme.org',
			'https://give.acme.org'
		]);
		expect(wallets.registered).toEqual([
			new URL(ORIGIN).hostname,
			'acme.org',
			'events.acme.org',
			'give.acme.org'
		]);
	});

	it('answers a member’s typed site no form is on with the not-found, and writes nothing', async () => {
		// a member can only pick, so the body is one the screen could not have sent them.
		const member = await signInColleague();
		const answered = await post(
			ORIGINS_FORM,
			FORM_ID,
			{ allowed_origins: ['https://acme.org'], new_site: 'www.new.example.org' },
			READY,
			{ cookie: member }
		);
		expect(answered.status).toBe(404);
		expect(answered.sentence).toBe('Only whoever set up this site can add a new site to a form.');
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual(['https://acme.org']);
		expect(wallets.registered).toEqual([]);
	});

	it('refuses a member’s different port on a known host without changing the form', async () => {
		const member = await signInColleague();
		const answered = await post(
			ORIGINS_FORM,
			FORM_ID,
			{ allowed_origins: ['https://give.acme.org:8443'] },
			READY,
			{ cookie: member }
		);
		expect(answered.status).toBe(404);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual(['https://acme.org']);
		expect(wallets.registered).toEqual([]);
	});

	it('answers a member’s selected site no form is on with the not-found, and writes nothing', async () => {
		// only the deployer adds a site, so a new one selected by a member is a hand-built body.
		const member = await signInColleague();
		const answered = await post(
			ORIGINS_FORM,
			FORM_ID,
			{ allowed_origins: ['https://acme.org', 'https://new.example.org'] },
			READY,
			{ cookie: member }
		);
		expect(answered.status).toBe(404);
		expect((await readForm(db, FORM_ID))?.allowedOrigins).toEqual(['https://acme.org']);
		expect(wallets.registered).toEqual([]);
	});
});

describe('/admin/forms/[id] load — what just landed', () => {
	it('reports no save at all for a marker no card answers to', async () => {
		// `archived` is in this list deliberately: it rides in the same marker as the saves, so
		// nothing but keeping it outside `SAVED_SECTIONS` stops an archive being told as a save.
		expect((await runLoad()).saved).toBe(null);
		for (const marker of ['snippet', 'archived', 'settings ']) {
			const flash = await markerFor(SAVED_FLASH, EDITOR_PATH, marker);
			expect((await runLoad({ flash })).saved, marker).toBe(null);
		}
	});

	it('tells a form the list just made apart from a save', async () => {
		const flash = await markerFor(SAVED_FLASH, EDITOR_PATH, 'created');
		expect(await runLoad({ flash })).toMatchObject({ created: true, saved: null });
		expect((await runLoad()).created).toBe(false);
	});
});

describe('/admin/forms/[id] load — the archive confirmation', () => {
	it('asks first, and the asking is a state of the URL rather than of the client', async () => {
		// archiving cannot be undone — this version has no screen that brings a form back — so it is
		// two steps. the first is a link, which is why the flag is read off the URL: a confirmation
		// held in the browser is one nobody can share, reload or back out of.
		expect((await runLoad()).confirmArchive).toBe(false);
		expect((await runLoad({ query: '?confirm=archive' })).confirmArchive).toBe(true);
	});

	it('ignores a `confirm` that names something else', async () => {
		// the value is checked rather than the key being present, so the panel that appears is always
		// the one the link asked for.
		expect((await runLoad({ query: '?confirm=delete' })).confirmArchive).toBe(false);
	});

	it('does not offer to confirm an archive of a form that is already archived', async () => {
		// there is nothing to confirm, and a panel asking would be one whose button comes back
		// refused. the page draws neither for an archived form; this is the loader agreeing.
		await archiveInPlace();
		expect((await runLoad({ query: '?confirm=archive' })).confirmArchive).toBe(false);
	});
});

describe('/admin/forms/[id] archive', () => {
	it('sets the status and the timestamp together, and never deletes the row', async () => {
		// a pasted snippet outlives the form: it sits in someone else's HTML on a site we cannot
		// reach, so a hard delete breaks a live donation page with no way to find out.
		await post(ARCHIVE_FORM, FORM_ID, {});
		expect((await readForm(db, FORM_ID))?.status).toBe('archived');
		const row = await first<{ at: number | null }>(
			stmt('select archived_at as at from form where id = ?', FORM_ID)
		);
		expect(row?.at).toBeTypeOf('number');
	});

	it('redirects back to the form, which now reads as archived', async () => {
		const { redirect } = await post(ARCHIVE_FORM, FORM_ID, {});
		expect(redirect?.status).toBe(303);
		expect(redirect?.location).toBe(EDITOR_PATH);

		// and the page that lands says so, once. the banner is about the whole form rather than a
		// button, but it is delivered on the same terms as a save's: the reload after it reports
		// nothing, and the form itself is re-read from its row either way.
		expect((await runLoad({ flash: held(redirect?.cookie) })).archivedJustNow).toBe(true);
		expect((await runLoad()).archivedJustNow).toBe(false);
	});

	it('reports the archive as an archive and never as a save', async () => {
		// the two share one marker, so the only thing keeping an archive from being told as a save is
		// `archived` being outside the list of cards.
		const { redirect } = await post(ARCHIVE_FORM, FORM_ID, {});
		const loaded = await runLoad({ flash: held(redirect?.cookie) });
		expect(loaded.archivedJustNow).toBe(true);
		expect(loaded.saved).toBe(null);
	});

	it('refuses a second archive rather than overwriting when it happened', async () => {
		await post(ARCHIVE_FORM, FORM_ID, {});
		const firstRow = await first<{ at: number }>(
			stmt('select archived_at as at from form where id = ?', FORM_ID)
		);

		const { failure } = await post(ARCHIVE_FORM, FORM_ID, {});
		expect(failure?.status).toBe(400);
		// a banner and nothing else: archiving is a fieldless submission, so there is no box for a
		// message to sit under. it comes back under the archive's own id, which is what keeps a page
		// reading one channel for both from rendering a refused archive as a complaint about an
		// input.
		expect(failure?.message).toBeTypeOf('string');
		expect(failure?.errors).toEqual({});

		const second = await first<{ at: number }>(
			stmt('select archived_at as at from form where id = ?', FORM_ID)
		);
		expect(second?.at).toBe(firstRow?.at);
	});

	it('reads no form field off the request body, so nothing on it can aim it elsewhere', async () => {
		// the id comes from the route. a body naming another form is ignored, which is what keeps a
		// stale tab from retiring a form nobody was looking at — the one box this submission carries
		// says which of this screen's forms it is and nothing about which row it acts on.
		await run(
			stmt(
				`insert into form (id, name, status, revenue_account_id, currency, created_at, updated_at)
			 values ('frm_secondformtest1', 'Building Fund', 'draft', ?, 'USD', 0, 0)`,
				revenueAccountId
			)
		);

		await post(ARCHIVE_FORM, FORM_ID, {
			form_id: 'frm_secondformtest1',
			id: 'frm_secondformtest1'
		});
		expect((await readForm(db, 'frm_secondformtest1'))?.status).toBe('draft');
		expect((await readForm(db, FORM_ID))?.status).toBe('archived');
	});
});

describe('/admin/forms/[id] — the cause a form records against', () => {
	const WATER = 'prg_cleanwatertest01';
	const GALA = 'prg_galatest000001';

	it('offers the causes this deployment still has, and none of the retired ones', async () => {
		await insertProgram(WATER, 'Clean Water');
		await insertProgram(GALA, 'Gala 2024', true);

		const loaded = await runLoad();
		expect(loaded.programs).toEqual([{ value: WATER, label: 'Clean Water' }]);
		// nothing to append: this form is pinned to nothing, so there is no retired cause it holds.
		expect(loaded.retiredProgram).toBeNull();
	});

	it('carries the retired cause a form is already pinned to, beside the active list', async () => {
		// a picker drawn without it would show a blank where the operator's own answer is, and the
		// next save of any other setting would go through with the pin silently gone.
		await insertProgram(WATER, 'Clean Water');
		await insertProgram(GALA, 'Gala 2024', true);
		await pinInPlace(GALA);

		const loaded = await runLoad();
		expect(loaded.retiredProgram).toEqual({ value: GALA, label: 'Gala 2024' });
		expect(loaded.programs.map((cause) => cause.value)).not.toContain(GALA);
		expect(loaded.editor?.settingsBoxes).toMatchObject({
			program_mode: 'pinned',
			program_id: GALA
		});
	});

	it('refuses a pin to a cause this deployment has retired, under the program box', async () => {
		// a page whose select was drawn while the cause was still offered, and a body nothing on this
		// screen drew. no schema can say it — what is still offered is a table, and the schema runs
		// in a browser too — so the write is the only thing that answers.
		await insertProgram(GALA, 'Gala 2024', true);
		const { failure } = await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, { program_mode: 'pinned', program_id: GALA })
		);
		expect(failure?.status).toBe(400);
		expect(failure?.errors.program_id?.at(-1)).toBe('Choose an active program.');
		// one write holds every setting, so the name beside the refused program moved nowhere either.
		expect(await readForm(db, FORM_ID)).toMatchObject({
			programMode: 'none',
			programId: null,
			name: 'General Fund'
		});
	});

	it('refuses a body that never mentions the mode, rather than quietly unpinning the form', async () => {
		// an enum absent is otherwise its first member, which here is `none` — a form silently taken
		// off the cause its gifts were being recorded against.
		await insertProgram(WATER, 'Clean Water');
		await pinInPlace(WATER);

		const { failure } = await post(SETTINGS_FORM, FORM_ID, {
			...without('program_mode'),
			program_id: WATER
		});
		expect(failure?.status).toBe(400);
		expect(failure?.valid).toBe(false);
		expect(await readForm(db, FORM_ID)).toMatchObject({ programMode: 'pinned', programId: WATER });
	});

	it('holds nothing to save once a pin is dropped, though the select still submits the old id', async () => {
		// the select is in the tree in every mode and hidden in two of them
		// (`$lib/admin/forms/program-fields.tsx`), so a form taken off a pin posts the id it was
		// pinned to and would post it again unpressed. read raw against the seed the write blanked,
		// that id is a change nobody made: the save lands and the button goes on offering itself over
		// a card with nothing in it.
		await insertProgram(WATER, 'Clean Water');
		await pinInPlace(WATER);

		const { redirect } = await post(
			SETTINGS_FORM,
			FORM_ID,
			submission(SETTINGS_FORM, { program_mode: 'choice', program_id: WATER })
		);
		const loaded = await runLoad({ flash: held(redirect?.cookie) });
		expect(loaded.saved).toBe('settings');
		expect(loaded.editor?.settingsBoxes).toMatchObject({ program_mode: 'choice', program_id: '' });

		// the same body a second time, from boxes nobody touched: the two sides are one submission
		// once the id is read off the mode.
		expect(
			programChanged(loaded.editor?.settingsBoxes ?? {}, {
				program_mode: 'choice',
				program_id: WATER
			})
		).toBe(false);
	});

	it('names the cause on the record an archived form draws', async () => {
		// the one screen that still says where a retired form's gifts went, so it renders the name
		// rather than the id the column holds.
		await insertProgram(WATER, 'Clean Water');
		await pinInPlace(WATER);
		await archiveInPlace();

		const loaded = await runLoad();
		expect(loaded.editor).toBeNull();
		expect(loaded.programMode).toBe('pinned');
		expect(loaded.pinnedProgram).toBe('Clean Water');
	});
});
