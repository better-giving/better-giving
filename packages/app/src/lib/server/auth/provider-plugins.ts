import { oauthProvider } from '@better-auth/oauth-provider';
import { jwt } from 'better-auth/plugins';
import { LOGIN_PATH } from './next';
import { hashClientSecret } from './platform-client';

// the better-auth plugins a hosted site's OpenID provider runs on, added by `createAuth` only for
// a request ./provider.ts built the instance for.
//
// one client, Better Giving's, as provisioning stored it: the `auth_oauth_client` row
// (./platform-client.ts), which the plugin looks up by id and whose `skip_consent` skips the
// consent screen. the routes refuse every other client id before better-auth is asked, and no
// route calls the plugin's own client endpoints, so no other row is ever written.

/** the scopes Better Giving asks for, and the only ones served. */
export const PROVIDER_SCOPES = ['openid', 'email', 'profile'] as const;

// the addresses discovery names, each answered by the route file of the same path in src/routes/.
// the authorize path is also what ./authorize-resume.ts accepts a resume cookie for.
export const AUTHORIZE_PATH = '/oauth2/authorize';
const TOKEN_PATH = '/oauth2/token';
const JWKS_PATH = '/oauth2/jwks';

/** what the ID token can carry once `customIdTokenClaims` below has run. */
const ID_TOKEN_CLAIMS = [
	'iss',
	'sub',
	'aud',
	'exp',
	'iat',
	'auth_time',
	'nonce',
	'email',
	'email_verified',
	'name',
	'picture',
	'updated_at'
];

// the plugin's discovery fields for endpoints and options no route serves.
const UNSERVED_METADATA = [
	'userinfo_endpoint',
	'registration_endpoint',
	'end_session_endpoint',
	'introspection_endpoint',
	'introspection_endpoint_auth_methods_supported',
	'revocation_endpoint',
	'revocation_endpoint_auth_methods_supported',
	'acr_values_supported',
	'prompt_values_supported'
];

/** what `createAuth` adds for a request a provider route serves. */
export type ProviderRuntime = {
	/** this site's published origin: the issuer, and what every endpoint address is built on. */
	readonly issuer: string;
};

/**
 * the jwt and oauth provider plugins for `runtime`.
 *
 * ID tokens are RS256 from the jwt plugin's keys, the algorithm every OpenID client verifies, and
 * the client secret is stored as `hashClientSecret` gives it. PKCE is required, since the client
 * row leaves `require_pkce` unset, and S256 is its only method. no refresh token is issued:
 * `authorization_code` is the only grant and `offline_access` is not a scope.
 *
 * the plugin's hooks are dropped. its after-hook resumes an authorize from a signed query after any
 * call on the instance that sets a session cookie, `getSession`'s refresh included, and that resume
 * runs past the checks in `src/routes/oauth2.authorize.ts`; the route resumes through
 * `/login?next=` instead, which runs them again.
 */
export function providerPlugins({ issuer }: ProviderRuntime) {
	const provider = oauthProvider({
		loginPage: LOGIN_PATH,
		// unreached: the authorize route passes no `prompt`, and the one client skips consent.
		consentPage: LOGIN_PATH,
		scopes: [...PROVIDER_SCOPES],
		grantTypes: ['authorization_code'],
		storeClientSecret: { hash: hashClientSecret },
		// spread over the ID token's claims after the plugin's own (`createIdToken` in
		// @better-auth/oauth-provider), so it overrides them: OIDC Core 5.1 makes `updated_at` epoch
		// seconds, `acr` is an assurance level this site never established, and `given_name` and
		// `family_name` are the display name split at its last space, which is nobody's family name
		// for certain; `name` stays as typed. `undefined` drops a claim from the signed JSON.
		customIdTokenClaims: ({ user, scopes }) => ({
			updated_at: scopes.includes('profile')
				? Math.floor(new Date(user.updatedAt).getTime() / 1000)
				: undefined,
			acr: undefined,
			given_name: undefined,
			family_name: undefined
		}),
		advertisedMetadata: { claims_supported: ID_TOKEN_CLAIMS },
		// both warn that a discovery document must be served at the issuer. the openid one is
		// `src/routes/[.]well-known.openid-configuration.ts`; the oauth one is not served.
		silenceWarnings: { oauthAuthServerConfig: true, openidConfig: true },
		// the ID token is the credential Better Giving signs a member in with, and is spent at once;
		// the plugin's default is ten hours.
		idTokenExpiresIn: 3600,
		// the plugin's refresh-token and consent models have no table and are never reached: no
		// refresh token is issued, and the authorize route (`src/routes/oauth2.authorize.ts`) passes no
		// `prompt`, the only way the plugin redirects to its consent page for a client that skips it.
		schema: {
			oauthClient: { modelName: 'authOauthClient' },
			oauthAccessToken: { modelName: 'authOauthAccessToken' }
		}
	});
	return [
		jwt({
			jwt: { issuer },
			jwks: { keyPairConfig: { alg: 'RS256', modulusLength: 2048 } },
			disableSettingJwtHeader: true,
			schema: { jwks: { modelName: 'authJwks' } }
		}),
		{ ...provider, hooks: undefined }
	];
}

/**
 * the discovery document from the plugin's own, `served`. the plugin builds every endpoint address
 * on better-auth's base URL, which is unset or the pin plus `/api/auth` (./index.ts), so the three
 * this site serves are named again on `issuer`, and those it does not serve are taken out.
 */
export function discoveryDocument(served: object, issuer: string): Record<string, unknown> {
	const document: Record<string, unknown> = {
		...served,
		authorization_endpoint: `${issuer}${AUTHORIZE_PATH}`,
		token_endpoint: `${issuer}${TOKEN_PATH}`,
		jwks_uri: `${issuer}${JWKS_PATH}`
	};
	for (const name of UNSERVED_METADATA) delete document[name];
	return document;
}
