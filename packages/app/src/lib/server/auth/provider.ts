import type { RouterContextProvider } from 'react-router';
import { database, platform } from '../../../context';
import { sponsorApiKey } from '../payments/factory';
import { publishedOrigin, readAuthEnv, readPin } from './env';
import { createAuth } from './index';
import { readPlatformClient } from './platform-client';

// a hosted site as the OpenID provider Better Giving signs its members in through. the routes are
// `src/routes/[.]well-known.openid-configuration.ts` and `src/routes/oauth2.*.ts`; each asks
// `providerForRequest` below and answers 404 where it is `null`, so a self-hosted site serves
// none of it. better-auth's router stays unmounted: each route answers through `auth.api` with
// what it has already checked.

/** the answer every provider route gives a hosted site with no `BETTER_AUTH_SECRET`. */
export const PROVIDER_NEEDS_SECRET =
	'This site signs Better Giving sign-ins only with `BETTER_AUTH_SECRET` set. Set it in .env ' +
	'(`openssl rand -base64 32`) and restart the server; it also signs everyone out once.';

/**
 * the auth instance a provider route answers with, or `null` where this site serves no provider:
 * not hosted (`sponsorApiKey`, the test payments turns the sponsor rail on by), or no client
 * provisioned. a hosted site with no `BETTER_AUTH_SECRET` is answered 503 with
 * `PROVIDER_NEEDS_SECRET`: the ID-token keys in `auth_jwks` are encrypted under the signing key,
 * and the `auth_signing_key` row it otherwise falls back to travels with every copy of the
 * database file.
 */
export async function providerForRequest(context: Readonly<RouterContextProvider>, url: URL) {
	const { env } = context.get(platform);
	if (sponsorApiKey(env) === null) return null;
	const db = context.get(database);
	const client = await readPlatformClient(db);
	if (client === null) return null;

	const authEnv = readAuthEnv(env);
	const secret = authEnv.BETTER_AUTH_SECRET?.trim();
	if (!secret) {
		console.error(PROVIDER_NEEDS_SECRET);
		throw new Response(PROVIDER_NEEDS_SECRET, { status: 503 });
	}
	const issuer = publishedOrigin(url, readPin(authEnv));
	const auth = createAuth(db, authEnv, {
		secret,
		requestOrigin: url.origin,
		provider: { client, issuer }
	});
	return { auth, client, issuer };
}
