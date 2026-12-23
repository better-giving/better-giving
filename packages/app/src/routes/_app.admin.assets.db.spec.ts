import { beforeAll, describe, expect, it } from 'vitest';
import { imageSrc } from '$lib/page/image-src';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { pngHeader } from '$lib/server/images/headers.testing';
import { putLogo } from '$lib/server/org/logo.testing';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { signInAsMember } from '../staff-session.testing';
import { finishSetup } from '../webhook-routes.testing';
import * as layout from './_app';
import * as assets from './_app.admin.assets';

// mounted with the layout, whose middleware is the session gate a loader called alone would skip.

const ORIGIN = 'https://give.example';
const PASSWORD = 'a-very-long-random-staff-password';
const ADDRESS = '/admin/assets';

let db: Db;
let request: RouteRequester;
let bindings: Env;
let member: string;

beforeAll(async () => {
	db = createDb(client);
	bindings = await finishSetup(PASSWORD);
	request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/assets', module: assets }
	]);
	member = await signInAsMember(db, { env: bindings, password: PASSWORD, origin: ORIGIN });
});

const open = (env: Env = bindings, address = `${ORIGIN}${ADDRESS}`) =>
	request(new Request(address, { headers: { cookie: member } }), { env });

describe('/admin/assets load', () => {
	it('answers a member with the site’s address, and no logo where none is saved', async () => {
		await run(stmt('update org_profile set logo_image_id = null'));

		const response = await open();

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ origin: ORIGIN, logo: null });
	});

	it('gives the saved logo at this site’s own address, so a canvas holding it can be read back', async () => {
		const id = await putLogo(
			db,
			{ contentType: 'image/png', width: 100, height: 100 },
			pngHeader(100, 100)
		);

		expect(await (await open()).json()).toMatchObject({ logo: imageSrc(id) });
		expect(imageSrc(id)).toMatch(/^\/image\//);
	});

	it('gives the https address when the request reached the server over http', async () => {
		// a TLS-terminating proxy hands the server a plain http request, and a code is printed once.
		const response = await open(bindings, `http://${new URL(ORIGIN).host}${ADDRESS}`);

		expect(await response.json()).toMatchObject({ origin: ORIGIN });
	});

	it('gives the pinned address over the one the page was opened on', async () => {
		const pinned = { ...bindings, BETTER_AUTH_URL: 'https://donate.example.org' };

		expect(await (await open(pinned)).json()).toMatchObject({
			origin: 'https://donate.example.org'
		});
	});
});
