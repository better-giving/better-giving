import { providerForRequest } from '$lib/server/auth/provider';
import type { Route } from './+types/oauth2.token';

// where Better Giving exchanges a code for an ID token, server to server. 404 where the site
// serves no provider (`providerForRequest` in $lib/server/auth/provider.ts).
//
// the body is read here, once, and the client is checked before better-auth's `oAuth2token` is
// asked: another client id is `invalid_client` here, since better-auth would look it up in an
// `oauthApplication` table this site does not have, and any grant but `authorization_code` is
// `unsupported_grant_type`, which keeps better-auth's refresh grant unserved. the secret is checked
// by better-auth against the stored hash, the code is spent by any exchange better-auth reads it
// for, whatever its outcome, and the PKCE verifier is required.
//
// every answer is `no-store`, and an `invalid_client` answered to HTTP Basic names the scheme in
// `WWW-Authenticate` (RFC 6749 §5.2), better-auth's own refusals included.

/** a token endpoint's refusal (RFC 6749 §5.2). */
function refusal(status: number, error: string, description: string): Response {
	return Response.json({ error, error_description: description }, { status });
}

/** `response` with the headers RFC 6749 §5.1 and §5.2 ask of every token answer. */
async function sealed(response: Response, basic: boolean): Promise<Response> {
	const headers = new Headers(response.headers);
	headers.set('cache-control', 'no-store');
	if (basic && response.status === 401) {
		const body: unknown = await response
			.clone()
			.json()
			.catch(() => null);
		if ((body as { error?: unknown } | null)?.error === 'invalid_client') {
			headers.set('www-authenticate', 'Basic realm="oauth2"');
		}
	}
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers
	});
}

/** the `client_id:client_secret` pair HTTP Basic carries, or `null` where it carries none. */
function basicCredentials(header: string | null): { id: string; secret: string } | null {
	if (header === null || !header.startsWith('Basic ')) return null;
	try {
		const decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8');
		const colon = decoded.indexOf(':');
		if (colon === -1) return null;
		return {
			id: decodeURIComponent(decoded.slice(0, colon)),
			secret: decodeURIComponent(decoded.slice(colon + 1))
		};
	} catch {
		return null;
	}
}

async function readFields(request: Request): Promise<Record<string, string> | null> {
	const type = request.headers.get('content-type') ?? '';
	if (type.startsWith('application/x-www-form-urlencoded')) {
		return Object.fromEntries(new URLSearchParams(await request.text()));
	}
	if (type.startsWith('application/json')) {
		const body: unknown = await request.json().catch(() => null);
		if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
		const fields: Record<string, string> = {};
		for (const [name, value] of Object.entries(body)) {
			if (typeof value === 'string') fields[name] = value;
		}
		return fields;
	}
	return null;
}

export async function action({ context, request, url }: Route.ActionArgs) {
	const provider = await providerForRequest(context, url);
	if (provider === null) throw new Response(null, { status: 404 });
	const basic = basicCredentials(request.headers.get('authorization'));
	return sealed(await exchange(provider, request, basic), basic !== null);
}

async function exchange(
	{ auth, client }: NonNullable<Awaited<ReturnType<typeof providerForRequest>>>,
	request: Request,
	basic: { id: string; secret: string } | null
): Promise<Response> {
	const fields = await readFields(request);
	if (fields === null) return refusal(400, 'invalid_request', 'the body is not a form or JSON');

	if (basic !== null && fields.client_id !== undefined && fields.client_id !== basic.id) {
		return refusal(401, 'invalid_client', 'client_id in the body does not match the header');
	}
	const clientId = basic?.id ?? fields.client_id;
	const clientSecret = basic?.secret ?? fields.client_secret;
	if (clientId !== client.clientId || !clientSecret) {
		return refusal(401, 'invalid_client', 'this site has no such client');
	}
	if (fields.grant_type !== 'authorization_code') {
		return refusal(400, 'unsupported_grant_type', 'only authorization_code is served');
	}

	return auth.api.oAuth2token({
		body: { ...fields, client_id: clientId, client_secret: clientSecret },
		headers: request.headers,
		asResponse: true
	});
}
