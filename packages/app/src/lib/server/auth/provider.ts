import type { RouterContextProvider } from 'react-router';
import { database, platform } from '../../../context';
import { sponsorApiKey } from '../payments/factory';
import { publishedOrigin, readAuthEnv, readPin } from './env';
import { createAuth } from './index';
import { readPlatformClient } from './platform-client';
import { resolveAuthSecret } from './signing-key';

// a hosted site as the OpenID provider Better Giving signs its members in through. the routes are
// `src/routes/[.]well-known.openid-configuration.ts` and `src/routes/oauth2.*.ts`; each asks
// `providerForRequest` below and answers 404 where it is `null`, so a self-hosted site serves
// none of it. better-auth's router stays unmounted: each route calls one `auth.api` endpoint
// with what it has already checked.

/**
 * the auth instance a provider route answers with, or `null` where this site serves no provider:
 * not hosted (`sponsorApiKey`, the test payments turns the sponsor rail on by), or no client
 * provisioned.
 */
export async function providerForRequest(context: Readonly<RouterContextProvider>, url: URL) {
	const { env } = context.get(platform);
	if (sponsorApiKey(env) === null) return null;
	const db = context.get(database);
	const client = await readPlatformClient(db);
	if (client === null) return null;

	const authEnv = readAuthEnv(env);
	const key = await resolveAuthSecret(db, authEnv);
	if (!key.ok) throw new Error(key.cause);
	const issuer = publishedOrigin(url, readPin(authEnv));
	const auth = createAuth(db, authEnv, {
		secret: key.secret,
		requestOrigin: url.origin,
		provider: { client, issuer }
	});
	return { auth, client, issuer };
}
