import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WRITE_FAILED } from '$lib/admin/settings/settings-card';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { createDb, type Db } from '$lib/server/db/client';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { deployedBindings, signInAsDeployer, signInAsMember } from '../staff-session.testing';
import * as layout from './_app';
import * as screen from './_app.admin.settings_.supporter-campaigns';

// the Supporter campaigns tab's server half, against a real database, through the protected layout
// whose middleware is the session gate (../route-request.testing.ts). what the setting does to
// /fundraise is ./fundraise.journey.db.spec.ts's.

const ORIGIN = 'https://give.example';
const SCREEN = '/admin/settings/supporter-campaigns';

const PASSWORD = 'a-very-long-random-staff-password';
const DEPLOYMENT = { env: deployedBindings(PASSWORD), password: PASSWORD, origin: ORIGIN };

let db: Db;
let request: RouteRequester;
let deployer: string;

beforeAll(() => {
	db = createDb(client);
	request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/settings/supporter-campaigns', module: screen }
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

function post(cookie: string, ticked: boolean): Promise<Response> {
	const body = new FormData();
	body.set('__form_id__', 'settings-supporter-campaigns');
	if (ticked) body.set('enabled', 'on');
	return request(
		new Request(`${ORIGIN}${SCREEN}`, {
			method: 'POST',
			headers: { cookie, origin: ORIGIN },
			body
		}),
		{ env: DEPLOYMENT.env }
	);
}

/** what the screen draws for the deployer. */
const drawn = async (cookie = deployer) => (await get(cookie)).json();

const storedSetting = () =>
	first(stmt('select supporter_fundraisers_enabled as enabled from org_profile'));

/** the words the form's own refusal carries. */
async function refusal(response: Response): Promise<string[] | undefined> {
	return ((await response.json()) as { form: { result: { error: Record<string, string[]> } } }).form
		.result.error[''];
}

describe('a member’s session', () => {
	it('gets not-found for the page, which the deployer is served', async () => {
		const member = await signInAsMember(db, DEPLOYMENT);

		expect((await get(deployer)).status).toBe(200);
		expect((await get(member)).status).toBe(404);
	});

	it('gets not-found for the save, and the setting stays', async () => {
		const member = await signInAsMember(db, DEPLOYMENT);
		const before = await storedSetting();

		expect((await post(member, false)).status).toBe(404);
		expect(await storedSetting()).toEqual(before);
	});
});

describe('saving whether supporters may start campaigns', () => {
	it('turns it off with the box unticked and on again with it ticked', async () => {
		expect(await drawn()).toMatchObject({ enabled: true, saved: null });

		const off = await post(deployer, false);
		expect([off.status, off.headers.get('location')]).toEqual([303, SCREEN]);
		expect(await drawn()).toMatchObject({ enabled: false });

		expect((await post(deployer, true)).status).toBe(303);
		expect(await drawn()).toMatchObject({ enabled: true });
	});

	it('says a landed save once, on the load it redirects to', async () => {
		const saved = await post(deployer, false);
		const flash = saved.headers.get('set-cookie')?.split(';')[0] ?? '';

		const landed = await get(`${deployer}; ${flash}`);
		expect(await landed.json()).toMatchObject({ saved: 'supporter-campaigns' });
		expect(landed.headers.get('set-cookie')).toContain('Max-Age=0');
	});

	it('refuses before the organization is saved, and says where to go first', async () => {
		await run(stmt('delete from org_profile'));

		const refused = await post(deployer, false);

		expect(refused.status).toBe(409);
		expect(await refusal(refused)).toEqual([
			'Save the Organization section first, then turn supporter campaigns off.'
		]);
	});

	it('says a save the database refused, and keeps what was stored', async () => {
		const before = await storedSetting();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		await run(
			stmt(`create trigger org_profile_refuses before update on org_profile
			 begin select raise(abort, 'refused by the test'); end`)
		);
		let refused: Response;
		try {
			refused = await post(deployer, false);
		} finally {
			await run(stmt('drop trigger org_profile_refuses'));
		}

		expect(refused.status).toBe(500);
		expect(await refusal(refused)).toEqual([WRITE_FAILED]);
		expect(logged).toHaveBeenCalled();
		logged.mockRestore();
		expect(await storedSetting()).toEqual(before);
	});
});
