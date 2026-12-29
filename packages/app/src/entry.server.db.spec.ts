import { ADMIN_USERNAME } from '@better-giving/operator/admin-password';
import type { Config } from '@react-router/dev/config';
import {
	createRequestHandler,
	isRouteErrorResponse,
	type ServerBuild,
	UNSAFE_withComponentProps,
	UNSAFE_withErrorBoundaryProps
} from 'react-router';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import routerConfig from '../react-router.config';
import { createAuth } from '$lib/server/auth';
import { resolveAuthSecret } from '$lib/server/auth/signing-key';
import type { ConfigEnv } from '$lib/server/config/env';
import { createDb } from '$lib/server/db/client';
import { edgeCache } from '$lib/server/edge-cache.testing';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { defaultCampaign } from '$lib/page/defaults';
import { ensureDonationPage } from '$lib/server/pages/donation-page';
import { NEW_FORM } from '$lib/forms/new-form';
import { parseFormInput } from '$lib/server/forms/form-input';
import { ownedFormInsert } from '$lib/server/forms/queries';
import { page, supporterPage } from '$lib/server/db/schema';
import {
	emptySupporterTables,
	pendingPage,
	STARTED_AT
} from '$lib/server/supporters/fundraiser.testing';
import { signInWithLink } from '$lib/server/supporters/links';
import { startSupporterSession } from '$lib/server/supporters/session';
import * as entryServer from './entry.server';
import { requestContext } from './request-context';
import * as root from './root';
import * as layout from './routes/_app';
import * as dashboard from './routes/_app.admin._index';
import * as supporterLayout from './routes/_supporter';
import * as editFundraiser from './routes/_supporter.fundraise.pages.$id._index';
import * as allowScreen from './routes/admin.connector.allow';
import * as campaignPage from './routes/$slug';
import * as donorPage from './routes/_index';
import * as fundraiserPage from './routes/f.$slug';
import * as stripeWebhook from './routes/api.stripe.webhook';
import * as publicApi from './routes/api.v1';
import * as servedConfig from './routes/api.v1.forms.$id.config';
import * as donations from './routes/api.v1.forms.$id.donations';
import * as startFundraiser from './routes/fundraise._index';
import * as giftPage from './routes/gift.$token';
import * as login from './routes/login';
import * as photoLink from './routes/photo.$token';
import * as previewPage from './routes/preview.$pageId';
import * as programPage from './routes/programs.$id';
import { insertProgram } from './program-routes.testing';
import { finishSetup } from './webhook-routes.testing';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// the headers every answer this deployment draws a document for carries, and the ones it does not.
//
// a db spec over a whole request rather than over `handleRequest`, because which answers are
// documents is react router's decision and not this app's: a resource route's `Response` and a
// `.data` answer never reach ./entry.server.tsx at all, so the only way to hold "a json answer
// carries no policy" is to send the request through the same `createRequestHandler` ./server/app.ts
// calls. the build it is handed is assembled here from the real modules — entry, root and each
// route — because the one `virtual:react-router/server-build` names is written by the vite plugin
// and this pool runs no build (../vitest.config.ts).
//
// the route ids and paths below are what `@react-router/fs-routes` resolves those files to; which
// file is served at which address is ./routes.spec.ts's, against the app's own route config.
//
// `allowedActionOrigins` is read off ../react-router.config.ts rather than left out, because the
// vite plugin copies it into the build and the cross-origin cases below hold whatever it says.

/** the one `www` host a donor page frames beyond the processors': a pressed play's player. */
const YOUTUBE_PLAYER = 'https://www.youtube-nocookie.com';

/** the origin every request in this file arrives on. not loopback, so the cookie is `__Host-`. */
const ORIGIN = 'https://give.example';

/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
const PASSWORD = 'a-long-enough-password';

/** the spec env's with the staff credential set, so a session can be signed in. */
const DEPLOYED = { ...env, ADMIN_PASSWORD: PASSWORD };

type RouteModule = NonNullable<ServerBuild['routes'][string]>['module'];

interface Mounted {
	readonly id: string;
	readonly parentId?: string;
	readonly path?: string;
	readonly index?: true;
	readonly module: object;
}

/**
 * a route module as the vite plugin compiles it: the default export and the error boundary are
 * wrapped in the adapters that hand them `loaderData`, `params` and `error` as props. without them
 * a screen renders with no props at all.
 */
function compiled(module: object): RouteModule {
	const exports = module as {
		readonly default?: Parameters<typeof UNSAFE_withComponentProps>[0];
		readonly ErrorBoundary?: Parameters<typeof UNSAFE_withErrorBoundaryProps>[0];
	};
	return {
		...module,
		...(exports.default && { default: UNSAFE_withComponentProps(exports.default) }),
		...(exports.ErrorBoundary && {
			ErrorBoundary: UNSAFE_withErrorBoundaryProps(exports.ErrorBoundary)
		})
	} as RouteModule;
}

/**
 * a server build over the given route modules, with a client manifest that names a module url for
 * each so `<Scripts>` emits what it emits in the deployment.
 *
 * the cast in `compiled` is the one ./route-request.testing.ts describes: a typed route module is
 * narrower than the manifest's slot, and it is sound exactly when the module is mounted at the path
 * its file name spells.
 */
function buildOf(mounted: readonly Mounted[]): ServerBuild {
	const { allowedActionOrigins }: Config = routerConfig;
	const routes: ServerBuild['routes'] = {};
	const clientRoutes: ServerBuild['assets']['routes'] = {};
	for (const route of mounted) {
		const module = compiled(route.module);
		// left off rather than set to `undefined`, under `exactOptionalPropertyTypes`.
		const shape = {
			id: route.id,
			...(route.parentId !== undefined && { parentId: route.parentId }),
			...(route.path !== undefined && { path: route.path }),
			...(route.index && { index: true })
		};
		routes[route.id] = { ...shape, module };
		clientRoutes[route.id] = {
			...shape,
			hasAction: 'action' in module,
			hasLoader: 'loader' in module,
			hasClientAction: false,
			hasClientLoader: false,
			hasClientMiddleware: false,
			hasErrorBoundary: 'ErrorBoundary' in module,
			module: `/assets/${route.id.replace(/\W/g, '_')}.js`,
			clientActionModule: undefined,
			clientLoaderModule: undefined,
			clientMiddlewareModule: undefined,
			hydrateFallbackModule: undefined,
			imports: [],
			css: []
		};
	}
	return {
		entry: { module: entryServer },
		routes,
		assets: {
			entry: { module: '/assets/entry.client.js', imports: [] },
			routes: clientRoutes,
			url: '/assets/manifest.js',
			version: 'spec'
		},
		...(allowedActionOrigins !== undefined && { allowedActionOrigins }),
		publicPath: '/',
		assetsBuildDirectory: 'build/client',
		future: {},
		ssr: true,
		isSpaMode: false,
		prerender: [],
		routeDiscovery: { mode: 'lazy', manifestPath: '/__manifest' }
	};
}

const handle = createRequestHandler(
	buildOf([
		{ id: 'root', path: '', module: root },
		{ id: 'routes/_app', parentId: 'root', module: layout },
		{
			id: 'routes/_app.admin._index',
			parentId: 'routes/_app',
			path: 'admin',
			index: true,
			module: dashboard
		},
		{
			id: 'routes/admin.connector.allow',
			parentId: 'root',
			path: 'admin/connector/allow',
			module: allowScreen
		},
		{ id: 'routes/login', parentId: 'root', path: 'login', module: login },
		{ id: 'routes/photo.$token', parentId: 'root', path: 'photo/:token', module: photoLink },
		{ id: 'routes/_index', parentId: 'root', index: true, module: donorPage },
		{
			id: 'routes/preview.$pageId',
			parentId: 'root',
			path: 'preview/:pageId',
			module: previewPage
		},
		{ id: 'routes/_supporter', parentId: 'root', module: supporterLayout },
		{
			id: 'routes/fundraise._index',
			parentId: 'root',
			path: 'fundraise',
			index: true,
			module: startFundraiser
		},
		{
			id: 'routes/_supporter.fundraise.pages.$id._index',
			parentId: 'routes/_supporter',
			path: 'fundraise/pages/:id',
			module: editFundraiser
		},
		{ id: 'routes/gift.$token', parentId: 'root', path: 'gift/:token', module: giftPage },
		{ id: 'routes/programs.$id', parentId: 'root', path: 'programs/:id', module: programPage },
		{ id: 'routes/$slug', parentId: 'root', path: ':slug', module: campaignPage },
		{ id: 'routes/f.$slug', parentId: 'root', path: 'f/:slug', module: fundraiserPage },
		{ id: 'routes/api.v1', parentId: 'root', path: 'api/v1', module: publicApi },
		{
			id: 'routes/api.v1.forms.$id.config',
			parentId: 'routes/api.v1',
			path: 'forms/:id/config',
			module: servedConfig
		},
		{
			id: 'routes/api.v1.forms.$id.donations',
			parentId: 'routes/api.v1',
			path: 'forms/:id/donations',
			module: donations
		},
		{
			id: 'routes/api.stripe.webhook',
			parentId: 'root',
			path: 'api/stripe/webhook',
			module: stripeWebhook
		}
	]),
	'production'
);

/**
 * a request sent to the deployment, whose vars are `bindings` — the spec env's with the staff
 * credential, unless a case brings a deployment of its own — with `vars` laid over them.
 */
function send(
	path: string,
	init?: RequestInit,
	vars: ConfigEnv = {},
	bindings: Env = DEPLOYED as unknown as Env
): Promise<Response> {
	return handle(
		new Request(`${ORIGIN}${path}`, init),
		requestContext({ env: { ...bindings, ...vars }, deferred: createDeferredWork(), client })
	);
}

/** a signed-in staff session, as the cookie header a browser would send with it. */
async function signIn(): Promise<string> {
	const db = createDb(client);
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
	return headers
		.getSetCookie()
		.map((value) => value.split(';', 1)[0])
		.join('; ');
}

let session: string;

beforeAll(async () => {
	session = await signIn();
});

/** a policy as its directives, each name mapped to its source list. */
function directives(policy: string | null): Map<string, readonly string[]> {
	expect(policy).not.toBeNull();
	const parsed = new Map<string, readonly string[]>();
	for (const directive of (policy ?? '').split(';')) {
		const [name, ...sources] = directive.trim().split(/\s+/);
		if (name) parsed.set(name, sources);
	}
	return parsed;
}

/** the nonce the policy's `script-src` names. */
function policyNonce(policy: Map<string, readonly string[]>): string {
	const nonces = (policy.get('script-src') ?? []).flatMap((source) => {
		const found = /^'nonce-([^']+)'$/.exec(source);
		return found?.[1] === undefined ? [] : [found[1]];
	});
	expect(nonces).toHaveLength(1);
	return nonces[0] ?? '';
}

/** every `<script>` opening tag in a document. */
function scriptTags(html: string): string[] {
	return html.match(/<script\b[^>]*>/g) ?? [];
}

/**
 * every `<link>` tag a document draws in its head from the routes' `links`, which the client
 * hydrates: a module preload `<Scripts>` draws is a resource react hoists and does not compare.
 */
function linkTags(html: string): string[] {
	return (html.match(/<link\b[^>]*>/g) ?? []).filter((tag) => !tag.includes('rel="modulepreload"'));
}

/**
 * what every document carries whichever policy it is drawn under: the directives no route widens,
 * where its forms may be answered from, the framing header, and the policy's nonce on every script the document draws. no link the
 * routes declare carries it: a browser hides a nonce's value from the page, and the client, which
 * is never handed one, would hydrate every such link as a mismatch.
 */
async function expectLocked(
	response: Response,
	policy: Map<string, readonly string[]>,
	nonce: string,
	formAction: readonly string[] = ["'self'"]
): Promise<void> {
	expect(policy.get('object-src')).toEqual(["'none'"]);
	expect(policy.get('base-uri')).toEqual(["'none'"]);
	expect(policy.get('form-action')).toEqual(formAction);
	expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
	expect(response.headers.get('x-frame-options')).toBe('DENY');

	const html = await response.text();
	const scripts = scriptTags(html);
	expect(scripts.length).toBeGreaterThan(0);
	for (const tag of scripts) expect(tag).toContain(` nonce="${nonce}"`);
	const links = linkTags(html);
	expect(links.length).toBeGreaterThan(0);
	for (const tag of links) expect(tag).not.toContain(nonce);
}

/** a document answer's policy and framing headers, held to the dashboard's strict set. */
async function expectStrictDocument(
	response: Response,
	formAction?: readonly string[]
): Promise<void> {
	expect(response.status).toBe(200);
	expect(response.headers.get('content-type')).toMatch(/^text\/html/);

	const policy = directives(response.headers.get('content-security-policy'));
	const nonce = policyNonce(policy);
	expect(policy.get('default-src')).toEqual(["'self'"]);
	expect(policy.get('script-src')).toEqual(["'self'", `'nonce-${nonce}'`]);
	expect(policy.get('img-src')).toEqual(["'self'", 'data:']);
	expect(policy.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
	expect(policy.has('frame-src')).toBe(false);
	expect(youTubeSources(policy)).toEqual([]);
	expect(response.headers.get('referrer-policy')).toBe('same-origin');
	await expectLocked(response, policy, nonce, formAction);
}

/** every directive's sources that name a youtube host, as `directive source`. */
function youTubeSources(policy: Map<string, readonly string[]>): string[] {
	return [...policy].flatMap(([name, sources]) =>
		sources
			.filter((source) => /youtube|youtu\.be/i.test(source))
			.map((source) => `${name} ${source}`)
	);
}

describe('a dashboard document', () => {
	// the donor page's cases below are drawn on a deployment that has saved no profile.
	afterAll(async () => {
		await run(stmt('delete from org_profile'));
	});

	it('carries the strict policy, and its nonce is the one on every script it draws', async () => {
		// the dashboard is served only once set-up is finished (./routes/_app.tsx), and the gate's
		// own document is not the one this case is about.
		const finished = await finishSetup(PASSWORD);
		await expectStrictDocument(
			await send('/admin', { headers: { cookie: session } }, {}, finished)
		);
	});
});

// the gate throws ahead of the layout's loader, so react router hands the error to the layout's
// boundary with no frame to draw (react-router/docs/how-to/middleware.md, "next() and Error
// Handling"). a boundary that rethrows there fails the server render: react router logs that
// failure as an error of its own and renders again from whichever boundary it last saw, and a
// second failure is its bare-text 500.
describe('a dashboard document whose gate cannot sign anyone in', () => {
	/** a deployment whose sign-in pin names no address (`requirePin` in $lib/server/auth/pin.ts). */
	const UNPINNABLE = { ...DEPLOYED, BETTER_AUTH_URL: 'not an address' } as unknown as Env;

	it('is the unframed error page, naming the variable to fix', async () => {
		const response = await send('/admin', {}, {}, UNPINNABLE);
		const body = await response.text();

		expect(response.status).toBe(500);
		expect(response.headers.get('content-type')).toMatch(/^text\/html/);
		expect(body.replace(/<[^>]+>/g, '')).toContain('BETTER_AUTH_URL names no http(s) origin');
		// the frame is drawn from the layout's reading, which never ran.
		expect(body).not.toContain('ds-shell-sidebar');
	});

	it('logs the cause once, and no failed render', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		await (await send('/admin', {}, {}, UNPINNABLE)).text();

		const firsts = logged.mock.calls.map(([first]) => first);
		expect(firsts.filter((first) => String(first).startsWith('the sign-in pin'))).toHaveLength(1);
		expect(firsts.filter((first) => isRouteErrorResponse(first))).toEqual([]);
	});
});

describe('two documents', () => {
	it('are given different nonces', async () => {
		const nonces = await Promise.all(
			[send('/login'), send('/login')].map(async (answer) =>
				policyNonce(directives((await answer).headers.get('content-security-policy')))
			)
		);
		expect(nonces[0]).not.toBe(nonces[1]);
	});
});

describe('a sign-in document', () => {
	it('carries the strict policy, and its nonce is the one on every script it draws', async () => {
		await expectStrictDocument(await send('/login'));
	});

	it('names no paypal origin whatever `PAYPAL_API_URL` is', async () => {
		await expectStrictDocument(
			await send('/login', undefined, { PAYPAL_API_URL: 'https://api-m.payments.example' })
		);
	});
});

describe('the connector’s Allow document', () => {
	it('may post its answer on to the connector, and widens nothing else', async () => {
		await expectStrictDocument(
			await send('/admin/connector/allow?state=st-123', { headers: { cookie: session } }),
			["'self'", 'https://app.connect.better.giving']
		);
	});
});

describe('the donor page', () => {
	// a deployment whose organisation is set up and holds no processor keys: the page draws its
	// refusal, under the same route and so the same policy as a page it can draw. one with no
	// organisation details is sent on to the dashboard instead (./routes/_index.db.spec.ts).
	const answer = () => send('/');
	beforeAll(async () => {
		await writeOrgRow(client, { tax_id: '12-3456789' });
	});
	afterAll(async () => {
		await run(stmt('delete from org_profile'));
	});

	it('allows the processors the card loads, and scripts only by origin or by the nonce', async () => {
		const response = await answer();
		expect(response.status).toBe(404);
		expect(response.headers.get('content-type')).toMatch(/^text\/html/);

		const policy = directives(response.headers.get('content-security-policy'));
		const nonce = policyNonce(policy);
		expect(policy.get('default-src')).toEqual(["'self'"]);
		expect(policy.get('script-src')).toEqual([
			"'self'",
			`'nonce-${nonce}'`,
			'https://js.stripe.com',
			'https://*.js.stripe.com',
			'https://www.paypal.com',
			'https://c.paypal.com',
			'https://cdn.givechariot.com',
			'https://challenges.cloudflare.com'
		]);
		expect(policy.get('connect-src')).toEqual([
			"'self'",
			'https://api.stripe.com',
			'https://www.paypal.com',
			'https://api-m.paypal.com',
			'https://c.paypal.com'
		]);
		expect(policy.get('frame-src')).toEqual([
			'https://js.stripe.com',
			'https://*.js.stripe.com',
			'https://hooks.stripe.com',
			'https://www.paypal.com',
			'https://history.paypal.com',
			'https://account.venmo.com',
			'https://secure.dafpay.com',
			'https://challenges.cloudflare.com',
			'https://www.youtube-nocookie.com'
		]);
		expect(policy.get('img-src')).toEqual([
			"'self'",
			'data:',
			'https://www.paypalobjects.com',
			'https://cdn.givechariot.com',
			'https://nowpayments.io'
		]);
		expect(policy.get('font-src')).toEqual(["'self'", 'https://cdn.givechariot.com']);
		expect(policy.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
		expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
		await expectLocked(response, policy, nonce);
	});

	describe('on a deployment whose `PAYPAL_API_URL` is another origin', () => {
		// a host whose first label is `api-m.`, so `paypalSdkUrl` maps it to its `www.` sibling.
		const vars = { PAYPAL_API_URL: 'https://api-m.payments.example' };
		const policyOf = async () =>
			directives((await send('/', undefined, vars)).headers.get('content-security-policy'));

		it("loads paypal's script and frames from the sibling that address maps to", async () => {
			const policy = await policyOf();
			for (const name of ['script-src', 'frame-src']) {
				expect(policy.get(name)).toContain('https://www.payments.example');
				expect(policy.get(name)).not.toContain('https://www.paypal.com');
			}
		});

		it('reaches that address and its sibling, and neither default', async () => {
			const connect = (await policyOf()).get('connect-src');
			expect(connect).toEqual([
				"'self'",
				'https://api.stripe.com',
				'https://www.payments.example',
				'https://api-m.payments.example',
				'https://c.paypal.com'
			]);
		});

		it('keeps every other paypal and venmo origin', async () => {
			const policy = await policyOf();
			expect(policy.get('script-src')).toContain('https://c.paypal.com');
			expect(policy.get('frame-src')).toEqual(
				expect.arrayContaining(['https://history.paypal.com', 'https://account.venmo.com'])
			);
			expect(policy.get('img-src')).toContain('https://www.paypalobjects.com');
		});
	});

	it('reads a blank `PAYPAL_API_URL` as unset', async () => {
		const response = await send('/', undefined, { PAYPAL_API_URL: ' ' });
		expect(directives(response.headers.get('content-security-policy')).get('connect-src')).toEqual([
			"'self'",
			'https://api.stripe.com',
			'https://www.paypal.com',
			'https://api-m.paypal.com',
			'https://c.paypal.com'
		]);
	});

	it('names no paypal address on a deployment whose `PAYPAL_API_URL` is not an origin', async () => {
		// the served config offers paypal nowhere on such a deployment, so the page reaches for none.
		const response = await send('/', undefined, {
			PAYPAL_API_URL: 'https://api-m.payments.example/v2'
		});
		const policy = directives(response.headers.get('content-security-policy'));
		expect(policy.get('connect-src')).toEqual([
			"'self'",
			'https://api.stripe.com',
			'https://c.paypal.com'
		]);
		for (const name of ['script-src', 'frame-src']) {
			const wwwHosts = (policy.get(name) ?? []).filter((source) =>
				source.startsWith('https://www.')
			);
			expect(wwwHosts.filter((source) => source !== YOUTUBE_PLAYER)).toEqual([]);
		}
	});

	it('frames the no-cookie youtube player a pressed play puts up, and names youtube nowhere else', async () => {
		const policy = directives((await answer()).headers.get('content-security-policy'));
		expect(youTubeSources(policy)).toEqual(['frame-src https://www.youtube-nocookie.com']);
	});

	it('lets no inline script run but by the nonce', async () => {
		const policy = directives((await answer()).headers.get('content-security-policy'));
		expect(policy.get('script-src')).not.toContain("'unsafe-inline'");
		expect(policy.get('script-src')).not.toContain("'unsafe-eval'");
		expect(policy.has('script-src-elem')).toBe(false);
		expect(policy.has('script-src-attr')).toBe(false);
	});
});

/** a deployment's Stripe keys, so a served config takes a gift and a page draws its form. */
const STRIPE_KEYS = {
	STRIPE_SECRET_KEY: 'sk_test_abc',
	STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
	STRIPE_WEBHOOK_SECRET: 'whsec_abc'
};

/**
 * every donor-facing page mounts the form element, whose `/embed.js` and the runtime it injects
 * are this deployment's own files, so `'self'` in `script-src` is what loads them; the processors
 * the runtime injects are allowed by origin. the Donation page is the case above; the previews and
 * the program pages are below.
 */
describe('a campaign’s address and a supporter’s fundraiser', () => {
	const paths: Record<'a campaign' | 'a fundraiser', string | null> = {
		'a campaign': null,
		'a fundraiser': null
	};

	// a deployment able to draw both pages, its served cadences and rails kept for the editor's
	// preview's reasons below: a live campaign, and a fundraiser its supporter has opened the link for.
	beforeAll(async () => {
		await emptySupporterTables();
		await writeOrgRow(client, { tax_id: '12-3456789' });
		for (const [path, kept] of [
			['/__recurring-cadences', ['one_time']],
			['/__offered-rails', ['card']]
		] as const) {
			await edgeCache().put(
				new Request(`${ORIGIN}${path}`),
				new Response(JSON.stringify(kept), {
					headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
				})
			);
		}
		const db = createDb(client);
		// a live campaign and the live settings row it owns, as publish leaves them
		const settings = parseFormInput({ ...NEW_FORM, name: 'Winter coat drive', status: 'live' });
		if (!settings.ok) throw new Error('the fixture settings did not parse');
		const owned = ownedFormInsert(db, settings.value);
		await db.batch([
			owned.statement,
			db.insert(page).values({
				type: 'campaign',
				name: 'Winter coat drive',
				slug: 'winter-coat-drive',
				formId: owned.id,
				content: JSON.stringify(defaultCampaign()),
				published: true,
				firstPublishedAt: new Date()
			})
		]);
		paths['a campaign'] = '/winter-coat-drive';
		const { slug, token } = await pendingPage(db);
		// opened at the start's own instant, so the link is still one that opens
		if (!(await signInWithLink(db, new Request(ORIGIN), token, STARTED_AT)).ok) {
			throw new Error('the fixture fundraiser’s link did not open');
		}
		paths['a fundraiser'] = `/f/${slug}`;
	});
	afterAll(emptySupporterTables);

	it.each(['a campaign', 'a fundraiser'] as const)(
		'draws %s’s gift form under the donor page’s policy, loading its loader from this origin',
		async (drawn) => {
			const path = paths[drawn];
			if (path === null) throw new Error(`the fixtures set no address for ${drawn}`);
			const response = await send(path, undefined, STRIPE_KEYS);
			expect(response.status).toBe(200);
			expect(response.headers.get('content-type')).toMatch(/^text\/html/);
			const policy = directives(response.headers.get('content-security-policy'));
			const nonce = policyNonce(policy);
			expect(policy.get('script-src')?.slice(0, 3)).toEqual([
				"'self'",
				`'nonce-${nonce}'`,
				'https://js.stripe.com'
			]);
			expect(policy.get('connect-src')?.[0]).toBe("'self'");
			const html = await response.text();
			expect(html).toContain('<div data-gift-form-reserve=""');
			expect(scriptTags(html).filter((tag) => tag.includes('src="/embed.js"'))).toHaveLength(1);
		}
	);
});

describe('the editor’s preview of a page', () => {
	let pageId: string;

	// a deployment able to draw the page. the profile goes again after, because the donor page's
	// cases above are drawn on a deployment that has saved none.
	beforeAll(async () => {
		await writeOrgRow(client, { tax_id: '12-3456789' });
		// the served cadences and rails, put in front of the loader so it never sends the fixture key
		// to Stripe, and so the rails an earlier case's keyless deployment kept are not what it reads
		// ($lib/server/forms/cadence-cache.ts, rail-cache.ts).
		for (const [path, kept] of [
			['/__recurring-cadences', ['one_time']],
			['/__offered-rails', ['card']]
		] as const) {
			await edgeCache().put(
				new Request(`${ORIGIN}${path}`),
				new Response(JSON.stringify(kept), {
					headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
				})
			);
		}
		pageId = (await ensureDonationPage(createDb(client))).id;
	});
	afterAll(async () => {
		await run(stmt('delete from org_profile'));
	});

	/** the page's preview, asked for with a staff session. */
	function answer(): Promise<Response> {
		return send(
			`/preview/${pageId}`,
			{ headers: { cookie: session } },
			{
				STRIPE_SECRET_KEY: 'sk_test_abc',
				STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
				STRIPE_WEBHOOK_SECRET: 'whsec_abc'
			}
		);
	}

	it('may be framed by no one, since it opens in a tab of its own', async () => {
		const response = await answer();
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toMatch(/^text\/html/);
		const policy = directives(response.headers.get('content-security-policy'));
		expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
		expect(response.headers.get('x-frame-options')).toBe('DENY');
	});

	it('is drawn under the donor page’s policy, so the box it shows loads as a donor’s does', async () => {
		const policy = directives((await answer()).headers.get('content-security-policy'));
		expect(policy.get('script-src')).toContain('https://js.stripe.com');
		expect(policy.get('frame-src')).toContain('https://hooks.stripe.com');
		expect(youTubeSources(policy)).toEqual(['frame-src https://www.youtube-nocookie.com']);
		expect(policy.get('object-src')).toEqual(["'none'"]);
		expect(policy.get('form-action')).toEqual(["'self'"]);
	});

	it('is kept by no cache, since it is a draft read under a session', async () => {
		expect((await answer()).headers.get('cache-control')).toBe('no-store');
	});
});

describe('a program’s page', () => {
	const PROGRAM_ID = '019fb600-0000-7000-8000-0000000000f1';

	// a deployment able to draw the page, for the editor's preview's reasons above.
	beforeAll(async () => {
		await writeOrgRow(client, { tax_id: '12-3456789' });
		for (const [path, kept] of [
			['/__recurring-cadences', ['one_time']],
			['/__offered-rails', ['card']]
		] as const) {
			await edgeCache().put(
				new Request(`${ORIGIN}${path}`),
				new Response(JSON.stringify(kept), {
					headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
				})
			);
		}
		await insertProgram({ id: PROGRAM_ID, name: 'Winter coats' });
	});
	afterAll(async () => {
		// archived rather than deleted: the Donation page's settings row followed it, and still names it.
		await run(stmt("update program set status = 'archived', archived_at = 0"));
		await run(stmt('delete from org_profile'));
	});

	it('may be framed by no one', async () => {
		const response = await send(`/programs/${PROGRAM_ID}`, undefined, STRIPE_KEYS);
		expect(response.status).toBe(200);
		const policy = directives(response.headers.get('content-security-policy'));
		expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
		expect(response.headers.get('x-frame-options')).toBe('DENY');
	});

	it.each([
		['its own address', `/programs/${PROGRAM_ID}`, 200],
		['its closed screen', '/programs/019fb600-0000-7000-8000-0000000000f2', 404]
	])('is kept by no cache at %s', async (_, path, status) => {
		const response = await send(path, undefined, STRIPE_KEYS);
		expect(response.status).toBe(status);
		expect(response.headers.get('cache-control')).toBe('no-store');
	});
});

/** the source turnstile's script and frame load from, and no other policy names. */
const TURNSTILE = 'https://challenges.cloudflare.com';

/** a deployment whose spam check is turnstile: both keys set, as `challengeKind` reads them. */
const TURNSTILE_KEYS = {
	TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
	TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA'
};

describe('the start of a fundraiser', () => {
	it('loads turnstile where it is the check, and nothing else the donor page allows', async () => {
		const response = await send('/fundraise', undefined, TURNSTILE_KEYS);
		expect(response.status).toBe(200);
		const policy = directives(response.headers.get('content-security-policy'));
		const nonce = policyNonce(policy);
		expect(policy.get('script-src')).toEqual(["'self'", `'nonce-${nonce}'`, TURNSTILE]);
		expect(policy.get('frame-src')).toEqual([TURNSTILE]);
		expect(policy.has('connect-src')).toBe(false);
		expect(response.headers.get('referrer-policy')).toBe('same-origin');
		await expectLocked(response, policy, nonce);
	});

	it('loads nothing from another origin where ALTCHA is the check', async () => {
		const policy = directives(
			(
				await send('/fundraise', undefined, {
					TURNSTILE_SITE_KEY: TURNSTILE_KEYS.TURNSTILE_SITE_KEY
				})
			).headers.get('content-security-policy')
		);
		expect(policy.get('script-src')).toEqual(["'self'", `'nonce-${policyNonce(policy)}'`]);
		expect(policy.has('frame-src')).toBe(false);
	});

	it('draws the chosen photo’s `blob:` preview, whichever the check', async () => {
		for (const vars of [{}, TURNSTILE_KEYS]) {
			const policy = directives(
				(await send('/fundraise', undefined, vars)).headers.get('content-security-policy')
			);
			expect(policy.get('img-src')).toEqual(["'self'", 'data:', 'blob:']);
		}
	});
});

describe('a screen of the supporter’s dashboard', () => {
	let path: string;
	let cookie: string;

	beforeAll(async () => {
		await emptySupporterTables();
		const db = createDb(client);
		const { pageId } = await pendingPage(db);
		const [row] = await db
			.select({ supporterId: supporterPage.supporterId })
			.from(supporterPage)
			.where(eq(supporterPage.id, pageId));
		if (!row) throw new Error('the fixture fundraiser was not written');
		path = `/fundraise/pages/${pageId}`;
		cookie = (
			await startSupporterSession(db, new Request(ORIGIN), row.supporterId, new Date())
		).split(';', 1)[0] as string;
	});
	afterAll(emptySupporterTables);

	// Create campaign, one move away with no new document, is the screen that draws the check.
	it('draws the chosen photo’s `blob:` preview, and loads turnstile for the check the dashboard draws', async () => {
		const response = await send(path, { headers: { cookie } }, TURNSTILE_KEYS);
		expect(response.status).toBe(200);
		const policy = directives(response.headers.get('content-security-policy'));
		const nonce = policyNonce(policy);
		expect(policy.get('img-src')).toEqual(["'self'", 'data:', 'blob:']);
		expect(policy.get('script-src')).toEqual(["'self'", `'nonce-${nonce}'`, TURNSTILE]);
		expect(policy.get('frame-src')).toEqual([TURNSTILE]);
		expect(policy.has('connect-src')).toBe(false);
		expect(response.headers.get('referrer-policy')).toBe('same-origin');
		await expectLocked(response, policy, nonce);
	});
});

describe('the chat’s photo link', () => {
	it('draws the chosen photo’s `blob:` preview, and loads turnstile nowhere', async () => {
		const response = await send('/photo/expired-token', undefined, TURNSTILE_KEYS);
		expect(response.status).toBe(200);
		const policy = directives(response.headers.get('content-security-policy'));
		const nonce = policyNonce(policy);
		expect(policy.get('img-src')).toEqual(["'self'", 'data:', 'blob:']);
		expect(policy.get('script-src')).toEqual(["'self'", `'nonce-${nonce}'`]);
		expect(policy.has('frame-src')).toBe(false);
		expect(response.headers.get('referrer-policy')).toBe('same-origin');
		await expectLocked(response, policy, nonce);
	});
});

describe('the donor’s gift page', () => {
	const CONTACT_ID = '019fba00-0000-7000-8000-0000000000e1';
	const DONATION_ID = '019fba00-0000-7000-8000-0000000000e2';
	const TOKEN = '0000abcdefghjkmnpqrstvwxyz0123e3';

	// one gift in the books with its match row, and the profile its page is drawn under; all of it
	// goes again after, since the cases above are drawn on a deployment that has saved none.
	beforeAll(async () => {
		await writeOrgRow(client, { tax_id: '12-3456789' });
		await run(
			stmt(
				`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
				 values (?, 'individual', 'Maya Reyes', 'maya.reyes@example.com', 0, 0)`,
				CONTACT_ID
			)
		);
		await run(
			stmt(
				`insert into donation (id, contact_id, total_minor, currency, fee_minor, received_at, created_at)
				 values (?, ?, 15000, 'USD', 0, 0, 0)`,
				DONATION_ID,
				CONTACT_ID
			)
		);
		await run(
			stmt(
				`insert into payment (id, donation_id, amount_minor, currency, direction, method, status, occurred_at, created_at)
				 values ('019fba00-0000-7000-8000-0000000000e4', ?, 15000, 'USD', 'inbound', 'card', 'succeeded', 0, 0)`,
				DONATION_ID
			)
		);
		await run(
			stmt(
				`insert into gift_match (id, donation_id, token, created_at)
				 values ('019fba00-0000-7000-8000-0000000000e5', ?, ?, 0)`,
				DONATION_ID,
				TOKEN
			)
		);
	});
	afterAll(async () => {
		for (const table of ['gift_match', 'payment', 'donation', 'contact', 'org_profile']) {
			await run(stmt(`delete from ${table}`));
		}
	});

	// the address is the capability, so no copy of it is kept and no other site's request carries it.
	// `no-referrer` would do that too, and have a browser post the page's forms with `Origin: null`,
	// which the posts below show refused.
	it.each([
		{ what: 'the page', token: TOKEN, status: 200 },
		{ what: 'the 404', token: 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz', status: 404 }
	])(
		'is kept by no cache and sends its referrer to no other site, on $what',
		async ({ token, status }) => {
			const response = await send(`/gift/${token}`);
			expect(response.status).toBe(status);
			expect(response.headers.get('content-type')).toMatch(/^text\/html/);
			expect(response.headers.get('cache-control')).toBe('no-store');
			expect(response.headers.get('referrer-policy')).toBe('same-origin');
		}
	);

	// the page's forms post through react router's `.data` address once it has hydrated, an answer
	// ./entry.server.tsx never draws, so the route's own `headers` is all that carries the pair.
	it.each([
		{ what: 'accepted', fields: { intent: 'filed' } },
		{ what: 'refused', fields: { intent: 'employer', employer: ' ' } }
	])(
		'is kept by no cache and sends its referrer to no other site, on a post $what',
		async ({ fields }) => {
			const body = new FormData();
			for (const [name, value] of Object.entries(fields)) body.set(name, value);
			const response = await send(`/gift/${TOKEN}.data`, {
				method: 'POST',
				headers: { origin: ORIGIN },
				body
			});
			expect(response.headers.get('content-type')).toBe('text/x-script');
			expect(response.headers.get('cache-control')).toBe('no-store');
			expect(response.headers.get('referrer-policy')).toBe('same-origin');
		}
	);

	// a browser without script posts to the page's own address and draws the document it answers.
	it('takes a post made without script from its own origin alone', async () => {
		const pressed = (origin: string) =>
			send(`/gift/${TOKEN}`, {
				method: 'POST',
				headers: { origin },
				body: new URLSearchParams({ intent: 'filed' })
			});
		expect((await pressed(ORIGIN)).status).toBe(200);
		expect((await pressed('null')).status).toBe(400);
	});
});

/** every header ./document-policy.ts sets on a document, none of which an endpoint's answer carries. */
const DOCUMENT_ONLY = ['content-security-policy', 'x-frame-options', 'referrer-policy'];

describe('an answer that is not a document', () => {
	// each is a resource route, whose `Response` react router hands back without calling
	// ./entry.server.tsx: the public api is read from integrators' pages and the webhook by a
	// processor, and a policy on either governs nothing.
	it('from the public api carries no policy', async () => {
		const response = await send('/api/v1/forms/frm_nosuchform/config', {
			headers: { origin: 'https://acme.org' }
		});
		expect(response.headers.get('content-type')).toMatch(/json/);
		for (const name of DOCUMENT_ONLY) expect(response.headers.has(name)).toBe(false);
	});

	it('from a processor webhook carries no policy', async () => {
		const response = await send('/api/stripe/webhook', { method: 'POST', body: '{}' });
		expect(response.status).toBeGreaterThanOrEqual(400);
		expect(response.headers.get('content-type') ?? '').not.toMatch(/html/);
		for (const name of DOCUMENT_ONLY) expect(response.headers.has(name)).toBe(false);
	});
});

/**
 * the deployer's correct password, posted the way the form posts it with `origin` set to `from`.
 * the body is one the action would sign in on, so a refusal is the framework's and not the form's.
 */
function postSignIn(from: string): Promise<Response> {
	const body = new FormData();
	body.set('identifier', ADMIN_USERNAME);
	body.set('password', PASSWORD);
	return send('/login', { method: 'POST', headers: { origin: from }, body });
}

describe('a sign-in posted from another origin', () => {
	// react router's own check, ahead of every middleware and the action, is the only cross-origin
	// refusal in front of `/login`: no better-auth request check runs on a direct `auth.api.*` call
	// ($lib/server/auth/index.ts). these hold that it is still there — a route turned into a
	// resource route, or an `allowedActionOrigins` naming the host, fails them.
	it('is refused with a 400 and no session', async () => {
		const answer = await postSignIn('https://evil.example');
		expect(answer.status).toBe(400);
		expect(answer.headers.getSetCookie()).toEqual([]);
	});

	it('is refused when the origin is opaque', async () => {
		const answer = await postSignIn('null');
		expect(answer.status).toBe(400);
		expect(answer.headers.getSetCookie()).toEqual([]);
	});

	it("reaches the action when the origin is the deployment's own", async () => {
		const answer = await postSignIn(ORIGIN);
		expect(answer.status).toBe(303);
		expect(answer.headers.getSetCookie().some((value) => value.includes('session'))).toBe(true);
	});
});

describe('a gift posted from the website a form is embedded in', () => {
	// react router runs its origin check on a route with a page and on no resource route. a donations
	// route given a page, or a check widened to resource routes, would turn every embedded gift away.
	it('reaches the action', async () => {
		const response = await send('/api/v1/forms/frm_nosuchform/donations', {
			method: 'POST',
			headers: { origin: 'https://acme.org', 'content-type': 'application/json' },
			body: '{}'
		});
		expect(response.headers.get('content-type')).toMatch(/json/);
		expect(await response.text()).toContain('form_not_found');
	});
});
