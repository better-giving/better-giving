import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { findLiveKey, issueCode, redeemCode, setupKeyInsert } from '$lib/server/connector/keys';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { createDb, type Db } from '$lib/server/db/client';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { deployedBindings, signInAsDeployer, signInAsMember } from '../staff-session.testing';
import * as layout from './_app';
import * as screen from './_app.admin.integrations.connector';

// the AI page's server half, against a real database, through the protected layout
// (../route-request.testing.ts). what a revoked connection is refused with, and who the list says
// allowed one, is ./connector.v1.db.spec.ts's.

const ORIGIN = 'https://give.example';
const SCREEN = '/admin/integrations/connector';
const PASSWORD = 'a-very-long-random-staff-password';
const DEPLOYMENT = { env: deployedBindings(PASSWORD), password: PASSWORD, origin: ORIGIN };

let db: Db;
let request: RouteRequester;
let deployer: string;

beforeAll(() => {
	db = createDb(client);
	request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/integrations/connector', module: screen }
	]);
});

beforeEach(async () => {
	for (const table of [
		'connector_key',
		'auth_member_invitation',
		'auth_session',
		'auth_user',
		'org_profile'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	// the one row set-up is read off; the rest is bindings.
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, created_at, updated_at)
		 values ('default', 'Riverbank Trust', '12-3456789', 0, 0)`)
	);
	deployer = await signInAsDeployer(db, DEPLOYMENT);
});

function post(cookie: string, body: FormData): Promise<Response> {
	return request(
		new Request(`${ORIGIN}${SCREEN}`, {
			method: 'POST',
			headers: { cookie, origin: ORIGIN },
			body
		}),
		{ env: DEPLOYMENT.env }
	);
}

async function visit(cookie: string) {
	const response = await request(new Request(`${ORIGIN}${SCREEN}`, { headers: { cookie } }), {
		env: DEPLOYMENT.env
	});
	return (await response.json()) as {
		connections: { app: string | null; name: string | null }[];
		revoked: boolean;
	};
}

/** a revoke of the connection `id`, or one naming none. */
function revoke(id?: string): FormData {
	const body = new FormData();
	body.set('__form_id__', 'connection-revoke');
	if (id !== undefined) body.set('connection_id', id);
	return body;
}

describe('a member’s session', () => {
	it('gets not-found for the page and for a revoke, which ends nothing', async () => {
		const member = await signInAsMember(db, DEPLOYMENT);
		const connection = setupKeyInsert(db, new Date());
		await connection.statement;

		const read = await request(new Request(`${ORIGIN}${SCREEN}`, { headers: { cookie: member } }), {
			env: DEPLOYMENT.env
		});
		expect(read.status).toBe(404);
		expect((await post(member, revoke(connection.id))).status).toBe(404);
		expect(await findLiveKey(db, connection.key)).not.toBeNull();
	});
});

describe('GET /admin/integrations/connector', () => {
	it('names the assistant each connection is from, and none for one that says none', async () => {
		for (const [at, app] of [
			[1, 'gemini'],
			[2, null]
		] as const) {
			await redeemCode(db, await issueCode(db, 'staff', app, new Date(at)), new Date(at));
		}

		expect((await visit(deployer)).connections).toMatchObject([
			{ app: null, name: null },
			{ app: 'gemini', name: 'Gemini' }
		]);
	});
});

describe('POST /admin/integrations/connector — revoking a connection', () => {
	it('answers a connection that had already ended as it does one it ends', async () => {
		const connection = setupKeyInsert(db, new Date());
		await connection.statement;

		for (const press of ['first', 'again']) {
			const answer = await post(deployer, revoke(connection.id));
			expect([press, answer.status, answer.headers.get('location')]).toEqual([press, 303, SCREEN]);
			expect(await findLiveKey(db, connection.key)).toBeNull();
		}
	});

	it('says a revoke landed on the list it lands on, and on no load after', async () => {
		const answer = await post(deployer, revoke('a-connection'));
		const flash = answer.headers.getSetCookie().map((value) => value.split(';', 1)[0]);

		expect((await visit(`${deployer}; ${flash.join('; ')}`)).revoked).toBe(true);
		expect((await visit(deployer)).revoked).toBe(false);
	});

	it('answers a revoke the database refused on the form, with the key still live', async () => {
		const connection = setupKeyInsert(db, new Date());
		await connection.statement;
		await run(
			stmt(`create trigger refuse_revoke before update of revoked_at on connector_key
			 begin select raise(abort, 'refused'); end`)
		);
		onTestFinished(async () => {
			await run(stmt('drop trigger refuse_revoke'));
		});
		vi.spyOn(console, 'error').mockImplementation(() => {});

		const answer = await post(deployer, revoke(connection.id));

		expect(answer.status).toBe(500);
		expect(await answer.json()).toMatchObject({ form: { id: 'connection-revoke' } });
		expect(await findLiveKey(db, connection.key)).not.toBeNull();
	});

	it('refuses a revoke that names no connection', async () => {
		expect((await post(deployer, revoke())).status).toBe(400);
	});
});
