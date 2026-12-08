import { providerForRequest } from '$lib/server/auth/provider';
import { discoveryDocument } from '$lib/server/auth/provider-plugins';
import type { Route } from './+types/[.]well-known.openid-configuration';

// the OpenID provider's discovery document, at the site root where an OpenID client looks for it.
// a hosted site's only (`providerForRequest` in $lib/server/auth/provider.ts); 404 everywhere else.

export async function loader({ context, url }: Route.LoaderArgs) {
	const provider = await providerForRequest(context, url);
	if (provider === null) throw new Response(null, { status: 404 });
	const served = await provider.auth.api.getOpenIdConfig();
	return Response.json(discoveryDocument(served, provider.issuer));
}
