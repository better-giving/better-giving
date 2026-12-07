import { jwt, oidcProvider } from 'better-auth/plugins';
import { LOGIN_PATH } from './next';
import { hashClientSecret, type PlatformClient } from './platform-client';

// the better-auth plugins a hosted site's OpenID provider runs on, added by `createAuth` only for
// a request ./provider.ts built the instance for.
//
// one client, Better Giving's, as provisioning stored it (./platform-client.ts). it is
// better-auth's "trusted client", which is what skips the consent screen, and the routes refuse
// every other client id before better-auth is asked: no `oauthApplication` table exists for
// better-auth to look one up in.

/** the scopes Better Giving asks for, and the only ones served. */
export const PROVIDER_SCOPES = ['openid', 'email', 'profile'] as const;

// the addresses discovery names, each answered by the route file of the same path in src/routes/.
const AUTHORIZE_PATH = '/oauth2/authorize';
const TOKEN_PATH = '/oauth2/token';
const JWKS_PATH = '/oauth2/jwks';

/** what `createAuth` adds for a request a provider route serves. */
export type ProviderRuntime = {
	readonly client: PlatformClient;
	/** this site's published origin: the issuer, and what every endpoint address is built on. */
	readonly issuer: string;
};

/**
 * the jwt and oidc-provider plugins for `runtime`.
 *
 * ID tokens are RS256 from the jwt plugin's keys, the algorithm every OpenID client verifies; the
 * oidc plugin's own default would sign with the client secret, which this site holds only as a
 * hash. PKCE is required and S256 is its only method. no refresh token is issued: the routes
 * accept no `offline_access` and no `refresh_token` grant.
 *
 * the oidc plugin's after-hook is dropped. it resumes an authorize from a signed cookie after any
 * call on the instance that sets a session cookie, `getSession`'s refresh included, and that
 * resume runs past the checks in `src/routes/oauth2.authorize.ts`; the route resumes through
 * `/login?next=` instead, which runs them again.
 */
export function providerPlugins({ client, issuer }: ProviderRuntime) {
	const oidc = oidcProvider({
		__skipDeprecationWarning: true,
		loginPage: LOGIN_PATH,
		requirePKCE: true,
		allowPlainCodeChallengeMethod: false,
		useJWTPlugin: true,
		storeClientSecret: { hash: hashClientSecret },
		// spread last over the ID token's claims (oidc-provider/index.mjs in better-auth 1.6.25), so
		// it overrides the plugin's own: OIDC Core 5.1 makes `updated_at` epoch seconds, `profile` is
		// a profile page this site has none of, `acr` is an assurance level it never established,
		// and `given_name` and `family_name` are the display name's first and second words, which
		// is nobody's family name for certain; `name` stays as typed. `undefined` drops a claim from the
		// signed JSON, and from userinfo, which this hook feeds too.
		getAdditionalUserInfoClaim: (user, scopes) => ({
			updated_at: scopes.includes('profile')
				? Math.floor(new Date(user.updatedAt).getTime() / 1000)
				: undefined,
			profile: undefined,
			acr: undefined,
			given_name: undefined,
			family_name: undefined
		}),
		trustedClients: [
			{
				clientId: client.clientId,
				clientSecret: client.secretHash,
				name: 'Better Giving',
				type: 'web',
				redirectUrls: [client.redirectUri],
				disabled: false,
				skipConsent: true,
				metadata: null
			}
		],
		// spread over the plugin's defaults: `undefined` drops an endpoint this site does not serve
		// from the document, which the field types do not admit, hence the cast.
		metadata: {
			issuer,
			authorization_endpoint: `${issuer}${AUTHORIZE_PATH}`,
			token_endpoint: `${issuer}${TOKEN_PATH}`,
			jwks_uri: `${issuer}${JWKS_PATH}`,
			userinfo_endpoint: undefined,
			registration_endpoint: undefined,
			end_session_endpoint: undefined,
			acr_values_supported: undefined,
			scopes_supported: [...PROVIDER_SCOPES],
			grant_types_supported: ['authorization_code'],
			token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
			id_token_signing_alg_values_supported: ['RS256']
		} as never,
		schema: {
			oauthApplication: { modelName: 'authOauthApplication' },
			oauthAccessToken: { modelName: 'authOauthAccessToken' },
			oauthConsent: { modelName: 'authOauthConsent' }
		}
	});
	return [
		jwt({
			jwt: { issuer },
			jwks: { keyPairConfig: { alg: 'RS256', modulusLength: 2048 } },
			disableSettingJwtHeader: true,
			schema: { jwks: { modelName: 'authJwks' } }
		}),
		{ ...oidc, hooks: undefined }
	];
}
