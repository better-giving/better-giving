import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, isRouteErrorResponse, type LoaderFunction } from 'react-router';
import { beforeAll, describe, expect, it } from 'vitest';
import {
	CONNECT_LINK_LIFETIME_MS,
	mintConnectLink,
	readConnectState
} from '$lib/server/accounting/connect-link';
import { SIGNING_KEY_UNREADABLE } from '$lib/server/auth/signing-key';
import { withSigningKeyUnreadable } from '$lib/server/auth/signing-key.testing';
import { INTUIT_AUTHORIZE_URL, QUICKBOOKS_PRODUCTION_URL } from '$lib/server/accounting/quickbooks';
import { requestContext } from '../request-context';
import * as connect from './quickbooks.connect';
import type { Route } from './+types/quickbooks.connect';
import { client } from '$lib/server/db/database.testing';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// the guarded way into Intuit's consent screen, answered in process.
//
// a db spec because the signing key the address is checked against is normally a row
// ($lib/server/auth/signing-key.ts) and the route resolves it the way the deployment does. what is
// asserted is the pair of answers this route has: a browser sent on to Intuit with a `state` it
// will be asked for on the way back, or a page saying the address is no longer good.
//
// the loader is run through react router's own matcher rather than called, so a refusal's status is
// read off the context the framework builds rather than off the shape `data()` returns — the same
// reason ./login.db.spec.ts gives.

/** this deployment's signing key, set as the variable so a case can mint an address with it. */
const SECRET = 'a-signing-key-as-long-as-a-real-one-would-be';
const OWN = 'https://give.example.workers.dev';
/** the second hostname the same deployment answers on, and the one an operator pinned it to. */
const PINNED = 'https://donate.example.org';
/** the clock, because an address minted at a fixed date is expired by the time a case opens it. */
const NOW = new Date();

/** Intuit's app credentials as this deployment holds them, so the env is never what refuses. */
const INTUIT = {
	BETTER_AUTH_SECRET: SECRET,
	QUICKBOOKS_CLIENT_ID: 'ABCintuitClientId',
	QUICKBOOKS_CLIENT_SECRET: 'intuit-client-secret',
	QUICKBOOKS_API_URL: QUICKBOOKS_PRODUCTION_URL
};

/**
 * where Intuit's consent screen is, taken off the adapter rather than spelled.
 *
 * no Intuit address is written a second time anywhere in this repository
 * ($lib/server/accounting/sole-importer.spec.ts), and what this case is about is the route sending
 * the browser to the address the port builds — the address itself is that module's to pin.
 */
const INTUIT_CONSENT_ORIGIN = new URL(INTUIT_AUTHORIZE_URL).origin;

/** a return address shared by many deployments, which forwards each browser on to its own. */
const SHARED = 'https://give.example.net/quickbooks/callback';

const ROUTE_ID = 'quickbooks-connect';
const handler = createStaticHandler([
	{ id: ROUTE_ID, path: 'quickbooks/connect', loader: connect.loader as unknown as LoaderFunction }
]);

/** the spec env with this deployment's values. */
function envWith(values: Record<string, string | undefined>): Env {
	return { ...env, ...values } as Env;
}

type LoaderData = Route.ComponentProps['loaderData'];

type Answered =
	| { readonly redirect: Response }
	| { readonly status: number; readonly data: LoaderData; readonly headers: Headers };

let link: string;

beforeAll(async () => {
	link = await mintConnectLink({ secret: SECRET, origin: OWN, now: NOW });
});

/** one address, opened. a redirect short-circuits the framework and comes back as the response. */
async function open(
	address: string,
	vars: Record<string, string | undefined> = INTUIT
): Promise<Answered> {
	const answered = await handler.query(new Request(address), {
		requestContext: requestContext({ env: envWith(vars), deferred: createDeferredWork(), client })
	});
	if (answered instanceof Response) return { redirect: answered };
	return {
		status: answered.statusCode,
		data: answered.loaderData[ROUTE_ID] as LoaderData,
		headers: answered.loaderHeaders[ROUTE_ID] ?? new Headers()
	};
}

/** the page drawn from what the loader handed it; the cast is the props react router injects. */
function markup(loaderData: LoaderData): string {
	return renderToStaticMarkup(
		createElement(connect.default, { loaderData } as unknown as Route.ComponentProps)
	);
}

/** an address whose expiry was pushed out without the signature being re-made. */
function altered(address: string): string {
	const url = new URL(address);
	url.searchParams.set('exp', String(NOW.getTime() + CONNECT_LINK_LIFETIME_MS * 10));
	return url.toString();
}

describe('GET /quickbooks/connect', () => {
	it('sends the browser to Intuit with a state it will be asked for on the way back', async () => {
		const answered = await open(link);
		if (!('redirect' in answered)) throw new Error(`no redirect: ${answered.status}`);

		const sent = new URL(answered.redirect.headers.get('location') ?? '');
		expect(sent.origin).toBe(INTUIT_CONSENT_ORIGIN);
		expect(sent.searchParams.get('client_id')).toBe(INTUIT.QUICKBOOKS_CLIENT_ID);
		expect(sent.searchParams.get('redirect_uri')).toBe(`${OWN}/quickbooks/callback`);

		const cookie = answered.redirect.headers.get('set-cookie') ?? '';
		expect(cookie).toContain(`=${sent.searchParams.get('state')};`);
		expect(cookie).toContain('HttpOnly');
		// read with the callback's own check, so a state signed with the wrong key or expired fails here.
		const state = sent.searchParams.get('state') ?? '';
		expect(await readConnectState({ secret: SECRET, label: null, state, now: new Date() })).toBe(
			true
		);
	});

	// the same value the callback exchanges against, and Intuit compares the two byte for byte —
	// so a deployment answering on a second hostname sends the address it registered rather than
	// whichever one this browser opened.
	it('sends the address this deployment is pinned to as the one to come back to', async () => {
		const answered = await open(link, { ...INTUIT, BETTER_AUTH_URL: PINNED });
		if (!('redirect' in answered)) throw new Error(`no redirect: ${answered.status}`);

		const sent = new URL(answered.redirect.headers.get('location') ?? '');
		expect(sent.searchParams.get('redirect_uri')).toBe(`${PINNED}/quickbooks/callback`);
	});

	// a shared return address forwards the browser on by the label at the front of `state`, so the
	// label goes out on it and the address sent is the shared one rather than this deployment's.
	it('sends the shared return address and a state led by this deployment’s label', async () => {
		const answered = await open(link, {
			...INTUIT,
			QUICKBOOKS_REDIRECT_URI: SHARED,
			QUICKBOOKS_SITE_LABEL: 'hope-house'
		});
		if (!('redirect' in answered)) throw new Error(`no redirect: ${answered.status}`);

		const sent = new URL(answered.redirect.headers.get('location') ?? '');
		expect(sent.searchParams.get('redirect_uri')).toBe(SHARED);
		const state = sent.searchParams.get('state') ?? '';
		expect(state).toMatch(/^hope-house\./);
		const cookie = answered.redirect.headers.get('set-cookie') ?? '';
		expect(cookie).toContain(`=${state};`);
		expect(
			await readConnectState({ secret: SECRET, label: 'hope-house', state, now: new Date() })
		).toBe(true);
	});

	it('sends a deployment holding only half of the shared return back to Books', async () => {
		const answered = await open(link, { ...INTUIT, QUICKBOOKS_REDIRECT_URI: SHARED });
		if ('redirect' in answered) throw new Error('a half-set shared return redirected');

		expect(answered.status).toBe(409);
		expect(answered.data.refusal).toBe('setup');
		expect(answered.headers.get('set-cookie')).toBeNull();
	});

	it('sends a deployment whose site label is not a DNS label back to Books', async () => {
		const answered = await open(link, {
			...INTUIT,
			QUICKBOOKS_REDIRECT_URI: SHARED,
			QUICKBOOKS_SITE_LABEL: 'Hope.House'
		});
		if ('redirect' in answered) throw new Error('a malformed site label redirected');

		expect(answered.status).toBe(409);
		expect(answered.data.refusal).toBe('setup');
		expect(answered.headers.get('set-cookie')).toBeNull();
	});

	it('refuses an address whose expiry was pushed out', async () => {
		const answered = await open(altered(link));
		if ('redirect' in answered) throw new Error('an altered address was honoured');

		expect(answered.status).toBe(403);
		expect(answered.data.refusal).toBe('link');
		expect(answered.headers.get('set-cookie')).toBeNull();
		const page = markup(answered.data);
		expect(page).toContain('This link has expired');
		expect(page).toContain('Start again from Books.');
	});

	it('refuses an address carrying no signature at all', async () => {
		const bare = new URL(link);
		bare.searchParams.delete('sig');
		const answered = await open(bare.toString());
		if ('redirect' in answered) throw new Error('an unsigned address was honoured');

		expect(answered.status).toBe(403);
	});

	// an address with nothing of the link on it is refused before the signing key is read, so a
	// stranger probing the path costs no database read and cannot reach the 500 below.
	it('refuses an address carrying none of the link without reading the signing key', async () => {
		await withSigningKeyUnreadable(async (logged) => {
			const answered = await open(`${OWN}/quickbooks/connect`, {
				...INTUIT,
				BETTER_AUTH_SECRET: undefined
			});
			if ('redirect' in answered) throw new Error('a bare address was honoured');

			expect(answered.status).toBe(403);
			expect(answered.data.refusal).toBe('link');
			expect(logged).not.toHaveBeenCalled();
		});
	});

	it('sends a deployment that no longer holds an Intuit client id back to Books', async () => {
		const answered = await open(link, { ...INTUIT, QUICKBOOKS_CLIENT_ID: undefined });
		if ('redirect' in answered) throw new Error('a deployment with no client id redirected');

		expect(answered.status).toBe(409);
		expect(answered.data.refusal).toBe('setup');
		const page = markup(answered.data);
		expect(page).toContain('Some of the server’s Intuit settings are missing or in the wrong form');
		expect(page).toContain('href="/admin/books#quickbooks"');
	});

	/**
	 * whoever opens the address holds no session, so the database's own error text stays in the
	 * logs and the browser is told a fixed sentence. the key is read off the row here, which is the
	 * path that can fail with the driver's words in it.
	 */
	it('answers a signing key it cannot read with a fixed sentence, and logs the cause', async () => {
		await withSigningKeyUnreadable(async (logged) => {
			const answered = await handler.query(new Request(link), {
				requestContext: requestContext({
					env: envWith({ ...INTUIT, BETTER_AUTH_SECRET: undefined }),
					deferred: createDeferredWork(),
					client
				})
			});
			if (answered instanceof Response) throw new Error('a deployment with no key redirected');

			expect(answered.statusCode).toBe(500);
			const error = answered.errors?.[ROUTE_ID];
			expect(isRouteErrorResponse(error) && error.data).toBe(SIGNING_KEY_UNREADABLE);
			const [prefix, cause] = logged.mock.calls[0] ?? [];
			expect(prefix).toBe('a QuickBooks connect address could not be checked — no signing key:');
			expect(String(cause ?? '').trim()).not.toBe('');
		});
	});
});
