import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { deployedBindings, signInAsDeployer, signInAsMember } from '../staff-session.testing';
import * as layout from './_app';
import * as screen from './_app.admin.settings_.organisation';
import { client, first, run, stmt } from '$lib/server/db/database.testing';

// the Organization screen's server half, against a real database, through the protected
// layout — who is signed in is what every answer here turns on, and the session gate is that
// layout's middleware (../route-request.testing.ts).

const ORIGIN = 'https://give.example';
const SCREEN = '/admin/settings/organisation';
const PASSWORD = 'a-very-long-random-staff-password';

const DEPLOYMENT = { env: deployedBindings(PASSWORD), password: PASSWORD, origin: ORIGIN };

const STALE_SAVE =
	'The organization’s details changed since this page was opened. Reload it and save again.';

let db: Db;
let request: RouteRequester;
let deployer: string;

beforeAll(() => {
	db = createDb(client);
	request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/settings/organisation', module: screen }
	]);
});

beforeEach(async () => {
	for (const table of ['auth_member_invitation', 'auth_session', 'auth_user', 'org_profile']) {
		await run(stmt(`delete from ${table}`));
	}
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, address_line1, city, country, created_at, updated_at)
		 values ('default', 'Riverbank Trust', '12-3456789', '1 Main St', 'Springfield', 'US', 0, 0)`)
	);
	deployer = await signInAsDeployer(db, DEPLOYMENT);
});

function get(cookie: string): Promise<Response> {
	return request(new Request(`${ORIGIN}${SCREEN}`, { headers: { cookie } }), {
		env: DEPLOYMENT.env
	});
}

function post(
	cookie: string,
	boxes: Record<string, string>,
	form = 'settings-details'
): Promise<Response> {
	const body = new FormData();
	body.set('__form_id__', form);
	for (const [name, value] of Object.entries(boxes)) body.set(name, value);
	return request(
		new Request(`${ORIGIN}${SCREEN}`, {
			method: 'POST',
			headers: { cookie, origin: ORIGIN },
			body
		}),
		{ env: DEPLOYMENT.env }
	);
}

/** the profile row as stored, every column a save could move. */
async function storedProfile() {
	return first<Record<string, unknown>>(
		stmt(
			`select legal_name, tax_id, address_line1, address_line2, city, region, postal_code, country,
			 brand_colour, social_links, logo_image_id, receipt_message, website
			 from org_profile`
		)
	);
}

/** the version the screen was drawn from, as the loader publishes it. */
async function drawnVersion(): Promise<string> {
	const read = (await (await get(deployer)).json()) as { version: number };
	return String(read.version);
}

/** the messages a rejection carries, keyed as conform keys them: `''` for the form's own. */
async function refusal(response: Response): Promise<Record<string, string[]>> {
	return ((await response.json()) as { form: { result: { error: Record<string, string[]> } } }).form
		.result.error;
}

/** every box the details form states, filled in as a receipt needs. */
const DETAILS = {
	legal_name: 'Hope Foundation',
	tax_id: '123456789',
	address_line1: '1 Main St',
	address_line2: '',
	city: 'Springfield',
	region: '',
	postal_code: '',
	country: 'US',
	brand_colour: ''
};

const SOCIAL = {
	website: '',
	facebook: '',
	linkedin: '',
	x: '',
	instagram: '',
	youtube: '',
	tiktok: '',
	discord: ''
};

async function saveDetails(boxes: Record<string, string>, version?: string) {
	return post(deployer, {
		...DETAILS,
		...boxes,
		__version__: version ?? (await drawnVersion())
	});
}

async function saveSocial(boxes: Partial<typeof SOCIAL>) {
	return post(
		deployer,
		{ ...SOCIAL, ...boxes, __version__: await drawnVersion() },
		'settings-social'
	);
}

async function saveMessage(typed: string) {
	return post(
		deployer,
		{ receipt_message: typed, __version__: await drawnVersion() },
		'settings-receipt-message'
	);
}

describe('a member’s session', () => {
	it('gets not-found for the page, which the deployer is served', async () => {
		const member = await signInAsMember(db, DEPLOYMENT);

		expect((await get(deployer)).status).toBe(200);
		expect((await get(member)).status).toBe(404);
	});

	it('gets not-found for the save, and the profile stays as it was', async () => {
		const member = await signInAsMember(db, DEPLOYMENT);
		const before = await storedProfile();

		const saved = await post(member, { ...DETAILS, __version__: '0' });

		expect(saved.status).toBe(404);
		expect(await storedProfile()).toEqual(before);
	});
});

it('names Organization when its details cannot be read', async () => {
	await run(stmt('alter table org_profile rename to org_profile_hidden'));
	try {
		const failed = await get(deployer);
		expect(failed.status).toBe(500);
		expect(await failed.json()).toContain('Organization could not be loaded.');
	} finally {
		await run(stmt('alter table org_profile_hidden rename to org_profile'));
	}
});

describe('saving the organization’s details', () => {
	it('stores the details as a receipt prints them', async () => {
		const response = await saveDetails({});

		expect(response.status).toBe(303);
		expect(response.headers.get('location')).toBe(SCREEN);
		expect(await storedProfile()).toMatchObject({
			legal_name: 'Hope Foundation',
			tax_id: '12-3456789',
			address_line1: '1 Main St',
			address_line2: null
		});
	});

	it('stores the brand color with them, and clears it when its box is emptied', async () => {
		await saveDetails({ brand_colour: '#1F6FEB' });
		expect((await storedProfile())?.brand_colour).toBe('#1f6feb');

		await saveDetails({});
		expect((await storedProfile())?.brand_colour).toBeNull();
	});

	it('refuses a brand color that is not one, under its box', async () => {
		const response = await saveDetails({ brand_colour: 'red' });

		expect(response.status).toBe(400);
		expect(Object.keys(await refusal(response))).toEqual(['brand_colour']);
		expect((await storedProfile())?.legal_name).toBe('Riverbank Trust');
	});

	it('refuses details missing what a receipt cannot be printed without, naming every box', async () => {
		const response = await saveDetails({ tax_id: '', address_line1: '', city: '', country: '' });

		expect(response.status).toBe(400);
		expect(Object.keys(await refusal(response))).toEqual(
			expect.arrayContaining(['tax_id', 'address_line1', 'city', 'country'])
		);
		expect((await storedProfile())?.legal_name).toBe('Riverbank Trust');
	});

	it('refuses an EIN that is not nine digits, in the words the shared EIN rule uses', async () => {
		const response = await saveDetails({ tax_id: '12-34' });

		expect((await refusal(response)).tax_id).toEqual([
			'Nine digits, written `12-3456789`. The dash is optional.'
		]);
	});

	it('refuses a page drawn before another save, and keeps what that save stored', async () => {
		const drawn = await drawnVersion();
		await run(stmt(`update org_profile set legal_name = 'Riverbank Trust Ltd', updated_at = 5`));

		const response = await saveDetails({}, drawn);

		expect(response.status).toBe(409);
		expect(await refusal(response)).toEqual({ '': [STALE_SAVE] });
		expect((await storedProfile())?.legal_name).toBe('Riverbank Trust Ltd');
	});

	it('refuses a second press of a page already saved from, and keeps the first save’s details', async () => {
		const drawn = await drawnVersion();

		expect((await saveDetails({ legal_name: 'First Name Trust' }, drawn)).status).toBe(303);
		const second = await saveDetails({ legal_name: 'Second Name Trust' }, drawn);

		expect(second.status).toBe(409);
		expect(await refusal(second)).toEqual({ '': [STALE_SAVE] });
		expect((await storedProfile())?.legal_name).toBe('First Name Trust');
	});

	it('makes the profile on a deployment that has none', async () => {
		await run(stmt('delete from org_profile'));

		const response = await saveDetails({});

		expect(response.status).toBe(303);
		expect(await storedProfile()).toMatchObject({ legal_name: 'Hope Foundation' });
	});

	it('answers a write the database refuses with the form’s own refusal rather than an error page', async () => {
		const version = await drawnVersion();
		await run(
			stmt(`create trigger refuse_profile before update on org_profile
			 begin select raise(abort, 'profile refused'); end`)
		);
		try {
			const response = await saveDetails({ tax_id: '12-3456789' }, version);

			expect(response.status).toBe(500);
			expect(await refusal(response)).toEqual({
				'': ['Saving this failed and nothing was changed. Try again.']
			});
		} finally {
			await run(stmt('drop trigger refuse_profile'));
		}
	});
});

describe('saving the receipt message', () => {
	it('stores it with its line breaks and leaves every other column', async () => {
		const before = await storedProfile();

		// a posted textarea ends its lines with two characters.
		const response = await saveMessage('  Forty families eat here.\r\n\r\nCome in March.\r\n');

		expect(response.status).toBe(303);
		expect(await storedProfile()).toEqual({
			...before,
			receipt_message: 'Forty families eat here.\n\nCome in March.'
		});
	});

	it('goes back to the standard thank-you when its box is emptied', async () => {
		await saveMessage('Come in March.');
		await saveMessage('  ');

		expect((await storedProfile())?.receipt_message).toBeNull();
	});

	it('takes 500 characters, and refuses more, saying how much to cut', async () => {
		expect((await saveMessage('a'.repeat(500))).status).toBe(303);

		const response = await saveMessage('b'.repeat(512));

		expect(response.status).toBe(400);
		expect((await refusal(response)).receipt_message).toEqual(['Cut 12 characters.']);
		expect((await storedProfile())?.receipt_message).toBe('a'.repeat(500));
	});
});

describe('saving the website and social media', () => {
	it('stores the website and each platform’s link and leaves every other column', async () => {
		const before = await storedProfile();

		const response = await saveSocial({
			website: 'www.hope.example',
			youtube: 'youtu.be/abc',
			discord: 'discord.gg/hope'
		});

		expect(response.status).toBe(303);
		const stored = await storedProfile();
		expect(stored?.website).toBe('https://www.hope.example');
		expect(JSON.parse(String(stored?.social_links))).toEqual([
			{ platform: 'youtube', href: 'https://youtu.be/abc' },
			{ platform: 'discord', href: 'https://discord.gg/hope' }
		]);
		const rest = { website: null, social_links: null };
		expect({ ...stored, ...rest }).toEqual({ ...before, ...rest });
	});

	it('stores no website and no links when every box is emptied', async () => {
		await run(
			stmt(
				`update org_profile set website = 'https://hope.example', social_links = '[{"platform":"x","href":"https://x.com/h"}]'`
			)
		);

		await saveSocial({});

		expect(await storedProfile()).toMatchObject({ website: null, social_links: '[]' });
	});

	it('is refused before the organization is saved, naming what to save first', async () => {
		await run(stmt('delete from org_profile'));

		const response = await saveSocial({ x: 'x.com/hope' });

		expect(response.status).toBe(409);
		expect(await refusal(response)).toEqual({
			'': ['Save the Organization section first, then save this again.']
		});
		expect(await storedProfile()).toBeNull();
	});

	it('refuses each wrong address under the box it was typed in', async () => {
		const response = await saveSocial({ website: 'our site', facebook: 'https://example.org' });

		expect(response.status).toBe(400);
		expect(await refusal(response)).toEqual({
			website: ['Enter a web address, like example.org.'],
			facebook: ['https://example.org is not an address on Facebook.']
		});
	});
});

type Drawn = {
	details: Record<string, string>;
	message: Record<string, string>;
	social: Record<string, string>;
	logo: { id: string; src: string } | null;
	saved: string | null;
};

async function drawn(cookie: string = deployer): Promise<Drawn> {
	const response = await get(cookie);
	expect(response.status).toBe(200);
	return (await response.json()) as Drawn;
}

describe('what the screen is drawn from', () => {
	it('seeds every box each block states, an empty one as empty', async () => {
		await run(
			stmt(
				`update org_profile set brand_colour = '#1f6feb', receipt_message = 'Come in March.',
				 website = 'https://riverbank.example',
				 social_links = '[{"platform":"x","href":"https://x.com/riverbank"}]'`
			)
		);

		const read = await drawn();

		expect(read.details).toEqual({
			legal_name: 'Riverbank Trust',
			tax_id: '12-3456789',
			address_line1: '1 Main St',
			address_line2: '',
			city: 'Springfield',
			region: '',
			postal_code: '',
			country: 'US',
			brand_colour: '#1f6feb'
		});
		expect(read.message).toEqual({ receipt_message: 'Come in March.' });
		// each box draws the scheme itself.
		expect(read.social).toEqual({
			...SOCIAL,
			website: 'riverbank.example',
			x: 'x.com/riverbank'
		});
	});

	it('seeds empty boxes and no logo on a deployment with no profile', async () => {
		await run(stmt('delete from org_profile'));

		const read = await drawn();

		expect(read.details.legal_name).toBe('');
		expect(read.social).toEqual(SOCIAL);
		expect(read.logo).toBeNull();
	});

	it.each([
		['details', () => saveDetails({})],
		['message', () => saveMessage('Come in March.')],
		['social', () => saveSocial({})]
	])('names the %s save that just landed, once, on the page it lands on', async (block, save) => {
		const saved = await save();
		const cookie = `${deployer}; ${saved.headers.get('set-cookie')?.split(';', 1)[0]}`;

		const landed = await get(cookie);

		expect(await landed.json()).toMatchObject({ saved: block });
		expect(landed.headers.getSetCookie().join()).toMatch(/admin_saved=;.*Max-Age=0/);
	});
});
