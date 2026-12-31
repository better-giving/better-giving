import { data, redirect, type MiddlewareFunction } from 'react-router';
import { auth as authForRequest, database, platform, staff } from '../../../context';
import { readAuthEnv } from './env';
import { createAuth } from './index';
import { LOGIN_PATH, NEXT_PARAM, safeNext } from './next';
import { cookiesSecure } from '../runtime/cookie-scheme';
import { hasStaffMarker, staffMarkerCookie } from '../../staff-marker';
import { requirePin } from './pin';
import { resolveAuthSecret, SIGNING_KEY_UNREADABLE } from './signing-key';

/**
 * what react router hands a server `middleware`, taken off the framework's own type rather than
 * restated: a route module's generated `Route.MiddlewareFunction` is the same shape with the
 * route's params filled in, and a shape written out here would be a second copy to keep true.
 *
 * the declared return is `Promise<Response>` rather than the framework's `Response | void`. a
 * server middleware that swallows the response would leave the request with nothing to answer
 * with, and stating it here is what lets a caller — this module's spec included — hold the
 * response without narrowing a case the gate does not have.
 */
type GateArgs = Parameters<MiddlewareFunction<Response>>[0];
type GateNext = Parameters<MiddlewareFunction<Response>>[1];

/**
 * the gate in front of every screen behind the login, as a route `middleware`.
 *
 * it is mounted on the protected layout — `src/routes/_app.tsx` exports it — and on each screen
 * behind the login drawn outside that layout: the previews (`src/routes/preview.$pageId.tsx` and
 * `src/routes/admin.supporter-pages.$id.preview.tsx`), a donation form's page
 * (`src/routes/admin.forms.$id.tsx`) and the connector's Allow screen
 * (`src/routes/admin.connector.allow.tsx`); never on the root. middleware on the root runs for every
 * route, the payment processor's callback included, and the signature is computed over that
 * request's body exactly as sent (CLAUDE.md).
 *
 * a `middleware` rather than a check each loader repeats, and that is the whole shape of it: a
 * loader written without the check would be served to anyone, and nothing would report it. what
 * decides whether a route is behind this gate is where it sits in the route tree, which
 * `src/routes.spec.ts` holds every route to — every route is under this layout, one of those
 * screens, or on the public allow-list with the reason typed beside it.
 *
 * it resolves the session once and hands it down with `context.set(staff, …)`, so no loader
 * beneath resolves one of its own. `src/routes.spec.ts` refuses a route under the layout that
 * reaches for `createAuth`, `resolveAuthSecret`, `getSession` or `staffSession`.
 *
 * **this is where the signing key is resolved for the dashboard.** it comes from
 * `BETTER_AUTH_SECRET`, and only without one from a row, which costs a read (./signing-key.ts).
 * mounting the gate on the layout keeps the public api, the processor's callback and an address no
 * route answers from resolving it. the sign-in, join, password and QuickBooks connection routes
 * resolve their own, and `src/routes/image.$id.ts` asks for a staff session because a photo sent for
 * review opens to staff.
 */
export async function staffGate(
	{ context, request, url }: GateArgs,
	next: GateNext
): Promise<Response> {
	// ahead of the key and session reads: a refused write costs no D1 read, and it is refused
	// whoever is signed in, because the browser that sends it is the signed-in one.
	refuseWriteFromAnotherOrigin(request);

	const { auth, headers, session } = await staffSession(context, request, url);
	if (!session) {
		// one percent-encoded parameter, so a `?` in the destination cannot read as the login's own
		// query. what may be returned to is `safeNext`'s decision at the other end (./next.ts),
		// because the parameter that arrives at the login is whatever a caller put in a url and
		// never only what was minted here. no destination is no parameter, and the login lands on
		// `/admin`, the dashboard.
		const destination = returnTo(request, url);
		throw redirect(
			destination === null
				? LOGIN_PATH
				: `${LOGIN_PATH}?${NEXT_PARAM}=${encodeURIComponent(destination)}`,
			303
		);
	}

	context.set(staff, session.user);
	// the instance goes down with the session, for the one route beneath that still has to ask
	// auth for something: signing out (src/routes/_app.admin.sign-out.ts). see src/context.ts.
	context.set(authForRequest, auth);

	const response = await next();
	for (const cookie of headers.getSetCookie()) response.headers.append('set-cookie', cookie);
	// a session that was signed in before the returning-staff marker existed, or whose marker has
	// lapsed, is still staff's browser: it gets the marker here, from a header read on a request
	// that has already resolved its session ($lib/staff-marker.ts).
	if (!hasStaffMarker(request.headers)) {
		response.headers.append('set-cookie', staffMarkerCookie(cookiesSecure(request)));
	}
	return response;
}

function isRead(request: Request): boolean {
	return request.method === 'GET' || request.method === 'HEAD';
}

/**
 * where a request turned away for want of a session returns once the operator has signed in, or
 * `null` for the dashboard, which the login lands on.
 *
 * a read returns to its own address: the whole request target and not just its path, because a
 * deep link into /admin names a tab or a filter in its query as often as not. `url` and never
 * `request.url` — after the first navigation the browser asks react router for a screen at
 * `<path>.data` with routing parameters of its own, and `url` is that request normalised back to
 * the address the operator was going to.
 *
 * a write never returns to its own address. it was posted to an action — `/admin/images` answers
 * no GET at all, and the Campaigns list's (src/routes/_app.admin.campaigns._index.tsx) is addressed
 * `?index` — and landing there after signing in is
 * an error page where the operator's screen was. it returns to the page the press was made from,
 * read off `Referer`, which the dashboard's documents send whole to their own origin
 * (`Referrer-Policy: same-origin`, src/document-policy.ts). that page is honoured only when it is
 * on this deployment's origin and passes `safeNext`; anything else is the dashboard. `Referer` picks
 * where to land and authorizes nothing (CLAUDE.md → Bans → Boundaries).
 */
function returnTo(request: Request, url: URL): string | null {
	if (isRead(request)) return `${url.pathname}${url.search}`;

	const pressedOn = URL.parse(request.headers.get('referer') ?? '');
	if (pressedOn === null || pressedOn.origin !== url.origin) return null;
	return safeNext(`${pressedOn.pathname}${pressedOn.search}`);
}

/**
 * every write behind the login, and every write to the sign-in routes in front of it
 * (`src/routes/login.tsx`, `join.tsx`, `reset.tsx` and `forgot.tsx`), comes from a page on this
 * origin, or it is refused. those four sit outside this gate, so each action calls this itself,
 * after it has charged the sign-in bucket.
 *
 * a write is any method but GET and HEAD, and it is refused when `Sec-Fetch-Site` is present and
 * is anything but `same-origin`. `same-site` is the case that matters: a deployment on the
 * organisation's own domain shares a site with the organisation's website, the page the snippet
 * is pasted into, and the session cookie's `sameSite: 'lax'` (./index.ts) rides along on a POST
 * from any page on that site.
 *
 * a route with a page is already covered there: react-router refuses a document or `.data` action
 * whose `Origin` is not the request's scheme and host (`throwIfPotentialCSRFAttack`, called from its
 * server runtime's `handleDocumentRequest` and `singleFetchAction`), and a sibling subdomain is
 * another host. a resource route is not — react-router runs that check on no endpoint, nor on a
 * POST with no `Origin` at all. so what this adds is the endpoints beneath the gate, the ones with
 * an action and no page: `src/routes/_app.admin.sign-out.ts` and `_app.admin.images.ts`. a script
 * stored in the website's own CMS could otherwise sign an operator out or upload into their
 * deployment.
 *
 * the browser sets the header and a page's script cannot (it is a forbidden request header,
 * https://fetch.spec.whatwg.org/#forbidden-request-header), and the check only ever refuses.
 * nothing here grants a request anything, so it is not an authorization control on `Origin`
 * (CLAUDE.md → Bans → Boundaries).
 *
 * a request with no `Sec-Fetch-Site` goes on to the checks behind this one — an older browser,
 * or a client that is not a browser at all and so holds no operator's cookie unless it was given
 * one. against a same-site page in a browser that old, `lax` is the only line and it does not
 * hold. GET and HEAD pass whatever the header says, because following a link into /admin from
 * anywhere is a GET.
 */
export function refuseWriteFromAnotherOrigin(request: Request): void {
	if (isRead(request)) return;
	const site = request.headers.get('sec-fetch-site');
	if (site === null || site === 'same-origin') return;
	throw new Response(
		`\`Sec-Fetch-Site: ${site}\` on a ${request.method}: a write to this deployment's sign-in or dashboard is accepted only from a page on its own origin (\`same-origin\`). submit it from the screen on this deployment that owns it.`,
		{ status: 403 }
	);
}

export async function staffSession(context: GateArgs['context'], request: Request, url: URL) {
	const { env } = context.get(platform);
	// the request's own handle, seeded above the router (src/request-context.ts) and taken off the
	// context here like every other surface takes it. built from the binding here instead, this
	// would be a second module naming `DB` — and the surfaces outside this layout, which is most
	// of them, would each be a third (CLAUDE.md, src/context.ts).
	const db = context.get(database);
	const authEnv = readAuthEnv(env);

	const signingKey = await resolveAuthSecret(db, authEnv);
	if (!signingKey.ok) {
		// 500 rather than a redirect to the login: nothing the caller sent is wrong, and a
		// deployment that cannot sign a cookie cannot sign one at the login either. the key is read
		// before any session, so the caller is as likely anonymous as staff: the cause, which can
		// quote the database's own error, goes to the logs, and the response is the shared reply.
		console.error('the dashboard has no signing key:', signingKey.cause);
		throw data(SIGNING_KEY_UNREADABLE, { status: 500 });
	}
	// the same 500 for the same reason, and before `createAuth`, which throws a bare error on it.
	requirePin(authEnv);

	// the origin is passed rather than configured: `createAuth` derives the trusted-origin list
	// and the cookie `Secure` policy from it, so a deployment answers correctly on workers.dev and
	// on a custom domain without a deploy-time variable naming either.
	const auth = createAuth(db, authEnv, {
		secret: signingKey.secret,
		requestOrigin: url.origin
	});

	// `returnHeaders` because better-auth rolls the session forward on read — past `updateAge`
	// (./index.ts) `getSession` writes a fresh expiry and a fresh cookie — and nothing copies that
	// cookie onto the response for us. dropped, an operator is signed out seven days after signing
	// in however much they used the app in between.
	const { headers, response: session } = await auth.api.getSession({
		headers: request.headers,
		returnHeaders: true
	});

	return { headers, session, auth };
}
