import { providerForRequest } from '$lib/server/auth/provider';
import type { Route } from './+types/oauth2.jwks';

// the public keys a hosted site signs ID tokens with, named by its discovery document's
// `jwks_uri`. the first ask mints the key pair (better-auth's jwt plugin). 404 where the site
// serves no provider (`providerForRequest` in $lib/server/auth/provider.ts).

export async function loader({ context, url }: Route.LoaderArgs) {
	const provider = await providerForRequest(context, url);
	if (provider === null) throw new Response(null, { status: 404 });
	return provider.auth.api.getJwks({ asResponse: true });
}
