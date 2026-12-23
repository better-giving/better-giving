import { PRE_UPGRADE_RESERVATION } from '@better-giving/form/embed/reservation';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuth } from '$lib/server/auth';
import { resolveAuthSecret } from '$lib/server/auth/signing-key';
import { createDb, type Db } from '$lib/server/db/client';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import { archiveForm, readForm, readForms } from '$lib/server/forms/queries';
import { ensureDonationPage } from '$lib/server/pages/donation-page';
import { noteGift, refund } from '$lib/server/pages/settled-gifts.testing';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { finishSetup, signInAsMember } from '../webhook-routes.testing';
import * as layout from './_app';
import * as forms from './_app.admin.forms._index';
import { client, first, run, stmt } from '$lib/server/db/database.testing';

// a db spec rather than a node one because every case here reads or writes a row. what this route
// writes is a new form and an active one's Disable; every other change to a form is made on its own
// page, which has specs of its own.
//
// the chain is mounted rather than the loader called, which is ../route-request.testing.ts's
// pattern: the session gate is a `middleware` on ./_app.tsx and the handle is on the request
// context, so a loader called on its own is a loader with the gate above it never run.
//
// the Stripe keys ride in a per-request `env` rather than in a value a case builds, and they are
// here for one assertion: this screen hands out a snippet whatever is in those slots. what a key
// can charge is read on Payments, and no other screen in /admin asks.

/** the origin every request in this file arrives on. not loopback, so the cookie is `__Host-`. */
const ORIGIN = 'https://donations.example.workers.dev';

/** the address this screen answers on, which is also the address a marker is written for. */
const LIST = '/admin/forms';

/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
const PASSWORD = 'a-long-enough-password';

/**
 * the form these cases run against, written by this file.
 *
 * a deployment ships with no forms — nothing in `migrations/` seeds one — so the fixture makes the
 * row it needs. the id lives here and nowhere else: the route may not name a form id, and asserting
 * against a copy of one would be that same mistake a layer over.
 */
const FORM_ID = 'frm_adminformstest1';

let db: Db;
let request: RouteRequester;
/** the bindings of a deployment whose four set-up jobs are done. */
let bindings: Env;
let session: string;

/**
 * a postable revenue account, read out of the table. `form` carries the composite postable foreign
 * key, so a made-up id fails on the INSERT — and the ids are reference data belonging to
 * `migrations/0000_initial_schema.sql`.
 */
let revenueAccountId: string;

beforeAll(async () => {
	db = createDb(client);
	// the pathless layout carries no path of its own, which is what makes the gate cover a screen
	// without adding a segment to its address.
	request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/forms', module: forms }
	]);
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

beforeEach(async () => {
	// before the forms, because a gift and a page point there and nothing carries an ON DELETE.
	for (const table of [
		'zapier_delivery',
		'quickbooks_sync',
		'ledger_entry',
		'entry_group',
		'payment',
		'line_item',
		'gift_match',
		'donation',
		'contact',
		'page',
		'form',
		'program'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, created_at, updated_at)
		 values (?, 'General Fund', 'draft', ?, 'USD', 0, 0)`,
			FORM_ID,
			revenueAccountId
		)
	);
	bindings = await finishSetup(PASSWORD);
});

/**
 * a live donation-settings row owned by a page of `type`, written past drizzle so the fixture is not
 * the query under test. created after the fixture form, so an oldest-first list would show it last.
 */
async function pageOwned(type: 'donation_page' | 'campaign', formId: string): Promise<void> {
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, created_at, updated_at)
		 values (?, 'Page settings', 'live', ?, 'USD', 1, 1)`,
			formId,
			revenueAccountId
		)
	);
	const campaign = type === 'campaign';
	await run(
		stmt(
			`insert into page (id, type, name, slug, form_id, content, published, first_published_at, created_at, updated_at)
		 values (?, ?, ?, ?, ?, '{}', 1, 0, 0, 0)`,
			`pge_${formId}`,
			type,
			campaign ? 'Winter coats' : null,
			campaign ? 'winter-coats' : null,
			formId
		)
	);
}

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

/**
 * the states a deployment's processor slots can be in. the names are this file's own, so a case
 * says which deployment it is standing in rather than spelling three variables per visit.
 *
 * the snippet is handed out in every one of them. `giftsBlocked` is the one reading of those slots
 * this list publishes. `keys-unset` takes the three back off the
 * set-up deployment's bindings, so each is stated as unset rather than left to whatever those
 * bindings hold.
 */
type StripeSlots =
	| 'keys-unset'
	| 'publishable-slot-wrong'
	| 'secret-slot-wrong'
	| 'configured'
	| 'paypal-notices-unset';

const STRIPE_KEYS: Record<StripeSlots, Record<string, string | undefined>> = {
	'keys-unset': {
		STRIPE_PUBLISHABLE_KEY: undefined,
		STRIPE_SECRET_KEY: undefined,
		STRIPE_WEBHOOK_SECRET: undefined
	},
	// a secret key in the slot the donation form is handed, which is the one value that leaves the
	// deployment.
	'publishable-slot-wrong': {
		STRIPE_PUBLISHABLE_KEY: 'sk_test_wrongslot',
		STRIPE_SECRET_KEY: 'sk_test_secret',
		STRIPE_WEBHOOK_SECRET: 'whsec_signing'
	},
	// the signing secret in the secret-key slot: a value that cannot create a charge.
	'secret-slot-wrong': {
		STRIPE_PUBLISHABLE_KEY: 'pk_test_publishable',
		STRIPE_SECRET_KEY: 'whsec_wrongslot',
		STRIPE_WEBHOOK_SECRET: 'whsec_signing'
	},
	configured: {
		STRIPE_PUBLISHABLE_KEY: 'pk_test_publishable',
		STRIPE_SECRET_KEY: 'sk_test_secret',
		STRIPE_WEBHOOK_SECRET: 'whsec_signing'
	},
	// Stripe takes gifts, and PayPal's notice value is missing beside it.
	'paypal-notices-unset': {
		STRIPE_PUBLISHABLE_KEY: 'pk_test_publishable',
		STRIPE_SECRET_KEY: 'sk_test_secret',
		STRIPE_WEBHOOK_SECRET: 'whsec_signing',
		PAYPAL_CLIENT_ID: 'client',
		PAYPAL_CLIENT_SECRET: 'secret'
	}
};

/** what the screen is handed, off one request through the chain the deployment serves it under. */
type Loaded = {
	creating: { newId: string; programs: { value: string; label: string }[] } | null;
	disabling: { id: string; name: string } | null;
	undisabled: { id: string; refusal: string } | null;
	landed: { id: string } | null;
	embedding: {
		id: string;
		name: string;
		runtime: string;
		element: string;
	} | null;
	forms: {
		id: string;
		name: string;
		status: string;
		raisedMinor: number;
		gifts: number;
	}[];
	giftsBlocked: boolean;
};

/**
 * one visit to the list, carrying the session and whatever the browser holds beside it.
 *
 * `search` is the whole address bar past the path — the list asks its own question there, so a
 * case that opens the embed card visits the same address a press on the card's control navigates
 * to rather than calling anything of its own.
 */
function visit(reason: StripeSlots = 'configured', flash = '', search = ''): Promise<Response> {
	const cookie = [session, flash].filter((value) => value !== '').join('; ');
	return request(new Request(`${ORIGIN}${LIST}${search}`, { headers: { cookie } }), {
		env: { ...bindings, ...STRIPE_KEYS[reason] } as Env
	});
}

async function payload(response: Response): Promise<Loaded> {
	expect(response.status).toBe(200);
	return (await response.json()) as Loaded;
}

/** the loader's answer to a plain visit, or to one carrying a marker or a question. */
async function runLoad(
	reason: StripeSlots = 'configured',
	flash = '',
	search = ''
): Promise<Loaded> {
	return payload(await visit(reason, flash, search));
}

/** the address a record's snippet press navigates to, built the way the screen builds it. */
function embedQuestion(id: string): string {
	return `?embed=${encodeURIComponent(id)}`;
}

/**
 * what the browser is still holding after a response, which is how a one-shot marker is spent.
 *
 * the clearing rides on the response that publishes the marker, so what is left is an expired
 * cookie and the next request carries nothing.
 */
function stillHeld(response: Response, was: string): string {
	const header = response.headers.get('Set-Cookie');
	if (header === null) return was;
	return /max-age=0\b/i.test(header) ? '' : (header.split(';')[0] ?? '');
}

describe('/admin/forms load — the snippet', () => {
	/**
	 * the deletion this screen turns on: a snippet is handed out whatever this deployment's Stripe
	 * slots hold, including the two that cannot take a donor's money.
	 *
	 * a case per state rather than one per status word, because what a slot holds is what a
	 * deployment holds. what a key can charge is read on Payments, so a screen here that withheld
	 * the snippet could only ever point at a screen it is not.
	 */
	it.each(['keys-unset', 'publishable-slot-wrong', 'secret-slot-wrong', 'configured'] as const)(
		'hands every snippet over on %s',
		async (reason) => {
			const { embedding, forms: listed } = await runLoad(reason, '', embedQuestion(FORM_ID));
			expect(listed.map((f) => f.id)).toEqual([FORM_ID]);
			expect(embedding?.element).toContain(`form="${FORM_ID}"`);
		}
	);
});

describe('/admin/forms load', () => {
	it('lists each form by the id that is in its own row', async () => {
		// never a hardcoded id in the route. a `frm_…` written into the route file would show one form
		// on a deployment that had two, and nothing on a deployment whose operator has not made one
		// yet.
		expect((await runLoad()).forms.map((f) => f.id)).toEqual([FORM_ID]);
	});

	it('gives each form its own gifts, and nothing to one that has none', async () => {
		const quiet = 'frm_adminformstest2';
		await run(
			stmt(
				`insert into form (id, name, status, revenue_account_id, currency, created_at, updated_at)
			 values (?, 'Winter coats', 'live', ?, 'USD', 0, 0)`,
				quiet,
				revenueAccountId
			)
		);
		await noteGift(db, FORM_ID, { amountMinor: 10_000 });
		const { txn } = await noteGift(db, FORM_ID, { amountMinor: 5_000 });
		await refund(db, txn, 1_000);

		const listed = (await runLoad()).forms;
		expect(listed.find((form) => form.id === FORM_ID)).toMatchObject({
			raisedMinor: 14_000,
			gifts: 2
		});
		expect(listed.find((form) => form.id === quiet)).toMatchObject({ raisedMinor: 0, gifts: 0 });
	});

	it('hands the status over as the column holds it, for the page to put words to', async () => {
		// the word an operator reads is `FORM_STATUS_LABELS` in `$lib/forms/statuses.ts`, which a
		// component may import — so the label is not built here. what crosses is the value, and a
		// status the page has no word for is a type error rather than a blank on a screen.
		expect((await runLoad()).forms[0]?.status).toBe('draft');
		await run(stmt(`update form set status = 'live' where id = ?`, FORM_ID));
		expect((await runLoad()).forms[0]?.status).toBe('live');
	});

	it('publishes nothing the page does not render', async () => {
		// the projection is the whole guard: `revenue_account_id`, the timestamps and the three other
		// JSON columns are none of this page's business, and a column added to `form` later must not
		// reach the browser just because it was selected.
		//
		// the two absences worth naming: what a donor may pay by and how often a gift may repeat.
		// neither is a fact about a form — every form offers `OFFERED_PAYMENT_METHODS` in
		// `$lib/forms/offered-rails.ts` and the cadences `$lib/server/forms/offered-cadences.ts` reads
		// off the processor's account — so a per-form key for either would answer a question no form
		// answers. stated as the whole key set rather than as two absences, so it is refused whatever
		// puts one back.
		//
		// the snippet is one of those absences now and is the reason this key set shrank: no record on
		// the list draws it, and it crossed the wire once per form for a card drawn over one.
		const [form] = (await runLoad()).forms;
		expect(Object.keys(form ?? {}).sort()).toEqual([
			'gifts',
			'id',
			'name',
			'raisedMinor',
			'status'
		]);
	});

	it('publishes the forms, the questions its address asks, what just landed and whether gifts are blocked', async () => {
		// the whole contract this screen publishes. the status ledger is not rendered here, so no
		// readiness lines cross: `giftsBlocked` is the one boolean the status word reads, from
		// `takesNoGifts` over `formsReadiness`. a set-up deployment blocks nothing.
		const loaded = await runLoad();
		expect(Object.keys(loaded).sort()).toEqual([
			'creating',
			'disabling',
			'embedding',
			'forms',
			'giftsBlocked',
			'landed',
			'undisabled'
		]);
		expect(loaded.giftsBlocked).toBe(false);
	});

	it('lists the forms on a deployment with no organisation details saved at all', async () => {
		// what a fresh deployment is: no `org_profile` row. `readOrgProfile` answers null, which is
		// a blocker and not a failed load, so the list still draws and a live form on it is not
		// taking gifts.
		await run(stmt('delete from org_profile'));
		const loaded = await runLoad();
		expect(loaded.forms.map((f) => f.id)).toEqual([FORM_ID]);
		expect(loaded.giftsBlocked).toBe(true);
	});

	it('says forms take gifts while one processor works and another’s notices are unset', async () => {
		expect((await runLoad('paypal-notices-unset')).giftsBlocked).toBe(false);
		expect((await runLoad('keys-unset')).giftsBlocked).toBe(true);
	});

	it('hands back an empty list on a deployment that has no forms yet', async () => {
		// the state every fresh deployment is in: nothing in `migrations/` seeds a form, so the first
		// one is made by a human. an empty list is a page with an empty-state sentence on it.
		await run(stmt('delete from form'));
		expect((await runLoad()).forms).toEqual([]);
	});
});

describe('/admin/forms load — a page’s own donation settings', () => {
	it.each(['donation_page', 'campaign'] as const)(
		'leaves out the row a %s owns, and lists the form beside it',
		async (type) => {
			// the page's settings are edited in its editor, so a row here would be a second screen
			// writing them.
			await pageOwned(type, 'frm_pageownedlist01');
			expect((await runLoad()).forms.map((f) => f.id)).toEqual([FORM_ID]);
		}
	);
});

const NEW_ID = 'frm_0123456789abcdef';
const WATER = '019fb700-0000-7000-8000-000000000201';

async function insertProgram(id: string, name: string, archived = false): Promise<void> {
	await run(
		stmt(
			`insert into program (id, name, status, created_at, updated_at, archived_at)
		 values (?, ?, ?, 0, 0, ?)`,
			id,
			name,
			archived ? 'archived' : 'active',
			archived ? 1 : null
		)
	);
}

/** one press of a form on this screen, at the address the dialog asking it stands on. */
function press(search: string, fields: Record<string, string>, as = session): Promise<Response> {
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	return request(
		new Request(`${ORIGIN}${LIST}${search}`, { method: 'POST', headers: { cookie: as }, body }),
		{ env: { ...bindings, ...STRIPE_KEYS.configured } as Env }
	);
}

const create = (over: Record<string, string> = {}, as = session) =>
	press(
		'?new',
		{
			__form_id__: 'form-create',
			new_id: NEW_ID,
			program_id: '',
			name: 'in example.org',
			...over
		},
		as
	);

const disable = (id: string, as = session) =>
	press(`?disable=${id}`, { __form_id__: 'form-disable', form_id: id }, as);

type Refusal = { error?: Record<string, string[]>; initialValue?: Record<string, unknown> };

async function refusal(answer: Response, status: number): Promise<Refusal> {
	expect(answer.status).toBe(status);
	return ((await answer.json()) as { form: { result: Refusal } }).form.result;
}

/** `during` with the `form` table out of reach, so every read and write of it fails. */
async function withoutForms<T>(during: () => Promise<T>): Promise<T> {
	await run(stmt('alter table form rename to form_hidden'));
	try {
		return await during();
	} finally {
		await run(stmt('alter table form_hidden rename to form'));
	}
}

const activate = (id = FORM_ID) => run(stmt(`update form set status = 'live' where id = ?`, id));

describe('Create donation form', () => {
	it('is asked on its own address, with the programs still offered', async () => {
		await insertProgram(WATER, 'Clean Water');
		await insertProgram('019fb700-0000-7000-8000-000000000202', 'Legacy appeal', true);

		expect((await runLoad()).creating).toBeNull();
		const { creating } = await runLoad('configured', '', '?new');
		expect(creating?.newId).toMatch(/^frm_/);
		expect(creating?.programs).toEqual([{ value: WATER, label: 'Clean Water' }]);
	});

	it('makes an active form with the defaults under the id the page minted, and opens its editor', async () => {
		await insertProgram(WATER, 'Clean Water');
		const newId = (await runLoad('configured', '', '?new')).creating?.newId ?? '';

		const answer = await create({ program_id: WATER, new_id: newId });

		expect(answer.status).toBe(303);
		expect(answer.headers.get('location')).toBe(`${LIST}/${newId}`);
		// the editor it opens reads this marker for its toast.
		const held = answer.headers.get('Set-Cookie')?.split(';')[0] ?? '';
		const opened = new Request(`${ORIGIN}${LIST}/${newId}`, { headers: { cookie: held } });
		expect((await takeFlash(opened, SAVED_FLASH))?.marker).toBe('created');
		expect(await readForm(db, newId)).toMatchObject({
			name: 'in example.org',
			status: 'live',
			programMode: 'pinned',
			programId: WATER,
			minMinor: 100,
			allowedOrigins: []
		});
	});

	it('makes the form on a deployment that cannot take gifts, and the list says so', async () => {
		await run(stmt('delete from org_profile'));
		expect((await create()).status).toBe(303);
		const { forms: listed, giftsBlocked } = await runLoad();
		expect(listed.find((form) => form.id === NEW_ID)?.status).toBe('live');
		expect(giftsBlocked).toBe(true);
	});

	it('makes one form of two presses', async () => {
		expect((await create()).status).toBe(303);
		expect((await create()).status).toBe(303);
		expect((await readForms(db)).map((form) => form.id)).toEqual([FORM_ID, NEW_ID]);
	});

	it('keeps the program chosen when the tag is refused, and writes nothing', async () => {
		await insertProgram(WATER, 'Clean Water');
		const result = await refusal(await create({ name: '  ', program_id: WATER }), 400);
		expect(Object.keys(result.error ?? {})).toEqual(['name']);
		expect(result.initialValue).toMatchObject({ program_id: WATER });
		expect(await readForm(db, NEW_ID)).toBeNull();
	});

	it('refuses a program no longer offered at its box, and keeps the tag', async () => {
		await insertProgram(WATER, 'Clean Water', true);
		const result = await refusal(await create({ program_id: WATER }), 400);
		expect(result.error).toEqual({ program_id: ['Choose an active program.'] });
		expect(result.initialValue).toMatchObject({ name: 'in example.org' });
		expect(await readForm(db, NEW_ID)).toBeNull();
	});

	it('refuses a press that carried no id, in words over the form', async () => {
		const result = await refusal(await create({ new_id: '' }), 400);
		expect(result.error?.['']?.[0]).toContain('Reload it');
		expect((await readForms(db)).map((form) => form.id)).toEqual([FORM_ID]);
	});

	it('keeps what was typed when the write fails, and says nothing was saved', async () => {
		const result = await refusal(await withoutForms(() => create()), 500);
		expect(result.error?.['']?.[0]).toContain('nothing was saved');
		expect(result.initialValue).toMatchObject({ name: 'in example.org', new_id: NEW_ID });
	});
});

describe('Disable', () => {
	it('asks about an active form without writing, and says why about any other', async () => {
		await activate();
		expect(await runLoad('configured', '', `?disable=${FORM_ID}`)).toMatchObject({
			disabling: { id: FORM_ID, name: 'General Fund' },
			undisabled: null
		});
		// the question is a page somebody opened, so opening it leaves the form as it was.
		expect((await readForm(db, FORM_ID))?.status).toBe('live');

		await create();
		await archiveForm(db, NEW_ID);
		const { formId } = await ensureDonationPage(db);
		await run(stmt(`update form set status = 'draft' where id = ?`, FORM_ID));
		const gone = 'this form has been archived, or it no longer exists.';
		for (const [id, why] of [
			[FORM_ID, 'this form is already inactive.'],
			[formId, 'belongs to your Home page'],
			[NEW_ID, gone],
			['frm_nosuchform', gone]
		] as const) {
			expect(await runLoad('configured', '', `?disable=${id}`), id).toMatchObject({
				disabling: null,
				undisabled: { id, refusal: expect.stringContaining(why) }
			});
		}
	});

	it('turns the form off, keeps it on the list, and says so once', async () => {
		await activate();
		const answer = await disable(FORM_ID);
		expect(answer.status).toBe(303);
		expect(answer.headers.get('location')).toBe(LIST);

		const held = answer.headers.get('Set-Cookie')?.split(';')[0] ?? '';
		const landed = await visit('configured', held);
		const loaded = await payload(landed);
		expect(loaded.landed).toEqual({ id: FORM_ID });
		// the list is the way back to the page that turns a form on again.
		expect(loaded.forms.map(({ id, status }) => [id, status])).toEqual([[FORM_ID, 'draft']]);
		expect((await runLoad('configured', stillHeld(landed, held))).landed).toBeNull();
	});

	it('refuses a form that is gone, archived or owned by a page, in words', async () => {
		await archiveForm(db, FORM_ID);
		const { formId } = await ensureDonationPage(db);

		for (const id of ['frm_nosuchform', FORM_ID]) {
			const result = await refusal(await disable(id), 400);
			expect(result.error?.['']?.[0], id).toContain('Nothing was disabled');
		}
		const owned = await refusal(await disable(formId), 404);
		expect(owned.error?.['']?.[0]).toContain('belongs to your Home page');
		expect((await readForm(db, formId))?.status).toBe('live');
	});

	it('says so when the write fails, and leaves the form active', async () => {
		await activate();
		const result = await refusal(await withoutForms(() => disable(FORM_ID)), 500);
		expect(result.error?.['']?.[0]).toContain('nothing was changed');
		expect((await readForm(db, FORM_ID))?.status).toBe('live');
	});

	it('keeps the marker for the next load when the list can’t be read', async () => {
		await activate();
		const held = (await disable(FORM_ID)).headers.get('Set-Cookie')?.split(';')[0] ?? '';
		const failed = await withoutForms(() => visit('configured', held));
		expect(failed.status).toBe(500);
		expect(stillHeld(failed, held)).toBe(held);
	});
});

it('lets a member create a form and disable it', async () => {
	const member = await signInAsMember(db);
	expect((await create({}, member)).status).toBe(303);
	expect((await readForm(db, NEW_ID))?.status).toBe('live');
	expect((await disable(NEW_ID, member)).status).toBe(303);
	expect((await readForm(db, NEW_ID))?.status).toBe('draft');
});

it('sends a create and a disable with no session to sign in, and writes nothing', async () => {
	await activate();
	const made = await press('?new', { __form_id__: 'form-create', new_id: NEW_ID, name: 'x' }, '');
	const disabled = await disable(FORM_ID, '');
	for (const answer of [made, disabled]) {
		expect(answer.headers.get('location')).toMatch(/^\/login/);
	}
	expect((await readForms(db)).map(({ id, status }) => [id, status])).toEqual([[FORM_ID, 'live']]);
});

it('leaves a marker the editor is waiting on where it is', async () => {
	// a cookie set at `/admin/forms` is sent to `/admin/forms/<id>` as well, so this list must not
	// take the editor's: the confirmation would be spent before the page that draws it.
	const sent = await redirectWithFlash(
		new Request(`${ORIGIN}${LIST}`),
		SAVED_FLASH,
		`${LIST}/${FORM_ID}`,
		'created'
	);
	const held = sent.headers.get('Set-Cookie')?.split(';')[0] ?? '';
	const landed = await visit('configured', held);
	expect((await payload(landed)).landed).toBeNull();
	expect(stillHeld(landed, held)).toBe(held);
});

describe('/admin/forms load — the form the address asks to embed', () => {
	it('resolves the asked-for form into the card the modal draws', async () => {
		// the question is on the address because a snippet an operator is about to paste is a thing
		// they reload, share and back out of — the same shape the removal on ./_app.admin.members.tsx
		// asks its question in. the id is resolved against the list already read rather than read a
		// second time, so what the card names is a form this screen is showing.
		const { embedding } = await runLoad('configured', '', embedQuestion(FORM_ID));
		expect(embedding?.id).toBe(FORM_ID);
		expect(embedding?.name).toBe('General Fund');
		expect(Object.keys(embedding ?? {}).sort()).toEqual(['element', 'id', 'name', 'runtime']);
	});

	it('hands the card the two placements, built against this request’s own origin', async () => {
		// no hostname is committed to this repo — a fork inheriting a hardcoded one would inherit a
		// pointer at a domain it does not own. so with no address pinned the host is the request's.
		//
		// the reservation is spelled by the module that owns it rather than copied in here: what this
		// case is about is the origin and the split, and a second copy of the block would be one more
		// place the snippet drifts. packages/form/src/embed/snippet.spec.ts is where the halves are
		// held, including that joining them is the block that was handed over whole before.
		const { embedding } = await runLoad('configured', '', embedQuestion(FORM_ID));
		expect(embedding?.runtime).toBe(
			`<script src="${ORIGIN}/embed.js" async></script>\n${PRE_UPGRADE_RESERVATION}`
		);
		expect(embedding?.element).toBe(`<bg-donate-form form="${FORM_ID}"></bg-donate-form>`);
	});

	it('names the pinned address in the snippet, whichever host is read', async () => {
		const response = await request(
			new Request(`${ORIGIN}${LIST}${embedQuestion(FORM_ID)}`, { headers: { cookie: session } }),
			{ env: { ...bindings, BETTER_AUTH_URL: 'https://donate.example.org' } as Env }
		);
		const { embedding } = await payload(response);
		expect(embedding?.runtime).toContain('src="https://donate.example.org/embed.js"');
	});

	it('asks about nothing on a plain visit', async () => {
		expect((await runLoad()).embedding).toBe(null);
	});

	it('reports nothing for an id no form on this list answers to', async () => {
		// the id is matched against the list rather than printed, because a card titled with an id nothing answers to would be a snippet for a form that does
		// not exist. the live case is a form archived between the press and the landing — `readForms`
		// leaves an archived row off the list, so the card closes rather than handing over a snippet
		// for a form staff have retired.
		for (const id of ['', 'frm_nosuchform']) {
			expect((await runLoad('configured', '', embedQuestion(id))).embedding, id || '(empty)').toBe(
				null
			);
		}

		await run(
			stmt('update form set archived_at = 1, status = ? where id = ?', 'archived', FORM_ID)
		);
		expect((await runLoad('configured', '', embedQuestion(FORM_ID))).embedding).toBe(null);
	});
});
