// the drizzle adapter arrives through better-auth's own re-export, so the version is
// always exactly the one better-auth pinned, and it is one less dependency a fork has
// to trust.
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { betterAuth } from 'better-auth/minimal';
import { uuidv7 } from 'uuidv7';
import type { Db } from '$lib/server/db/client';
import { CLIENT_IP_HEADER } from '$lib/server/runtime/client-ip';
import {
	authAccount,
	authJwks,
	authOauthAccessToken,
	authOauthClient,
	authSession,
	authUser,
	authVerification
} from '$lib/server/db/auth-schema';
import { type AuthEnv, isLoopbackHost, pinnedOrigin } from './env';
import { MEMBER_PASSWORD_MIN_LENGTH } from './invitations';
import { providerPlugins, type ProviderRuntime } from './provider-plugins';
import { deleteResetLinks } from './reset-links';
import { DEFAULT_ROLE } from './roles';
import { staffCredentialPlugin } from './staff-plugin';

export { publishedOrigin, readAuthEnv, readPin, type AuthEnv, type PinReading } from './env';
export { requirePin } from './pin';
export { readStaffCredential, type StaffCredential } from './credential';
export {
	INVITATION_LIFETIME_MS,
	MEMBER_PASSWORD_MIN_LENGTH,
	inviteMember,
	normaliseEmail,
	readInvitation,
	redeemInvitation,
	revokeInvitation,
	type InvitationReading,
	type InviteResult,
	type RedeemResult,
	type RevokeResult
} from './invitations';
export {
	type Actor,
	DEFAULT_ROLE,
	FIRST_MEMBER_ROLE,
	grants,
	grantsAny,
	hasPermission,
	type Permission,
	type Role,
	type RoleRefusal,
	ROLES,
	UNRESTRICTED
} from './roles';
export {
	changeMemberPassword,
	listJoinedMemberEmails,
	listMembers,
	removeMember,
	requestPasswordReset,
	resetMemberPassword,
	setRole,
	signInMember,
	type MemberRow,
	type RoleResult,
	type MemberSignIn,
	type PasswordChange,
	type PasswordReset,
	type RemoveResult
} from './members';
export { LOGIN_PATH, NEXT_PARAM, safeNext, signInDestination } from './next';
export { resolveAuthSecret, type AuthSecretResolution } from './signing-key';
export { STAFF_USER_EMAIL, STAFF_USER_ID } from './staff-plugin';

// this deployment serves no better-auth HTTP surface, and everything below is written against
// that.
//
// better-auth's router — `/sign-in/email`, `/request-password-reset`, `/reset-password`,
// `/get-session` and the rest, registered whether or not the flow behind it is configured — is
// reachable only through `auth.handler`, and no route in this app mounts it. `src/routes.ts`
// sweeps `src/routes/` and nothing there answers `/api/auth/*`, so every one of those endpoints is
// a 404 by the router never being asked. the mailed password reset is the case to read that
// against: it is a flow this deployment runs, `auth_verification` is a table this deployment has,
// and both of those endpoints are still 404s — the reset is reached through
// `auth.api.requestPasswordReset` and `auth.api.resetPassword` from a route's own action
// (./members.ts), which passes through no router at all.
//
// **it is also what makes `emailAndPassword` safe to enable.** turning it on registers
// `/sign-up/email` alongside the sign-in, and an open sign-up endpoint on a single-organisation
// deployment would be a stranger minting themselves a dashboard account. it is not open, because
// it is not served: the only caller is ./invitations.ts, which reaches `auth.api.signUpEmail`
// directly and only after a token from an invitation mail has been matched.
// `src/routes.spec.ts` is what holds that absence to a route tree somebody typed.
//
// what this app uses instead is the server API — `auth.api.signInStaff` for the deployer,
// `auth.api.signUpEmail` and `auth.api.signInEmail` for a member, `auth.api.requestPasswordReset`
// and `auth.api.resetPassword` for one who cannot sign in, `auth.api.getSession` and
// `auth.api.signOut` for everybody — called from a route's own action or middleware, which passes
// through no router at all. CLAUDE.md records the decision so a fork does not go looking for an
// API this app does not serve.
//
// the deployer's credential is outside all of it. it is a deploy-time var with no hash and no
// row (./credential.ts), so there is nothing for a reset to write and nothing for a link to
// address — ./members.ts refuses that identifier by name before the auth layer is asked, and
// `.env` is where the value is changed.
//
// a hosted site's OpenID provider is the one HTTP surface that better-auth endpoints answer, and
// it is served the same way: its four routes (`src/routes/[.]well-known.openid-configuration.ts`
// and `src/routes/oauth2.*.ts`) each check the request, then answer through `auth.api` endpoints of
// the jwt or oauth provider plugin (authorize also reads the session), on an instance only those
// routes build (./provider.ts).
//
// two ways in and one gate behind them. a member's session row is a session row like the
// deployer's, so ./gate.ts resolves it with no branch and every screen under `src/routes/_app.tsx`
// is reached the same way by either.

/**
 * the two values `createAuth` cannot read for itself, resolved per request.
 *
 * neither is a value an operator has to set, which is the whole point: a one-click deploy asks for
 * `ADMIN_PASSWORD` and nothing else.
 */
export interface AuthRuntime {
	/**
	 * the session-cookie signing key, from `resolveAuthSecret` — the `BETTER_AUTH_SECRET`
	 * override if set, else the `auth_signing_key` row. passed in rather than read here
	 * because the row read is async and `createAuth` is not.
	 */
	readonly secret: string;
	/**
	 * the origin this request arrived on, e.g. `event.url.origin`. it decides the
	 * trusted-origin list and the cookie `Secure` policy when no `BETTER_AUTH_URL` pin is
	 * set. see the long note in `createAuth`.
	 */
	readonly requestOrigin: string;
	/**
	 * how a mailed reset link reaches the member who asked for one. supplied by the route that
	 * requests a reset and by no other caller, which leaves `sendResetPassword` unset everywhere
	 * else and `auth.api.requestPasswordReset` refusing with `RESET_PASSWORD_DISABLED` there —
	 * `requestPasswordReset` in ./members.ts is what turns that into a log line.
	 *
	 * `send` is given the address and the token and composes nothing. the link is the route's to
	 * build, for the reason `inviteMember` returns a token rather than a url (./invitations.ts):
	 * this module never reads an origin it was not handed, and the token exists in that one call,
	 * in the mail, and in the recipient's address bar.
	 *
	 * the send is awaited by better-auth, inside the request for the link, and that whole request
	 * runs after the answer has left: `requestPasswordReset` in ./members.ts hands it to the request's
	 * deferred work (`platform.deferred`, ../../../context.ts), which is what equalises a member's
	 * request with a stranger's.
	 */
	readonly passwordReset?: {
		send(input: { readonly email: string; readonly token: string }): Promise<void>;
	};
	/**
	 * this site's issuer, supplied by `providerForRequest` (./provider.ts) for a provider route and
	 * by no other caller, so the jwt and oauth provider plugins are on that one instance and on no
	 * other.
	 */
	readonly provider?: ProviderRuntime;
}

/**
 * how long a mailed reset link works: an hour.
 *
 * the person is at their mailbox now — they pressed the button a moment ago and are waiting for the
 * message — so a link that outlives the sitting is a link sitting in an inbox being a way in. a
 * fresh one is one press, so the cost of it being too short is a press.
 *
 * the same hour is stated in the mail, `packages/emails/src/templates/password-reset.tsx`, and the
 * two change together.
 */
export const PASSWORD_RESET_LIFETIME_SECONDS = 60 * 60;

/** the auth instance, as `createAuth` returns it. */
export type Auth = ReturnType<typeof createAuth>;

/**
 * build the auth instance for one request.
 *
 * a factory, never a module-scope singleton. the database handle is built per request from the
 * client the server entry opened (`createDb` in db/client.ts), so the gate over the screens behind
 * the login builds one per request (./gate.ts) rather than importing an `auth`:
 *
 *   const db = context.get(database);                      // src/context.ts
 *   const env = readAuthEnv(context.get(platform).env);
 *   const key = await resolveAuthSecret(db, env);          // ./signing-key.ts
 *   const auth = createAuth(db, env, { secret: key.secret, requestOrigin: url.origin });
 *
 * it takes `Db`, not the libSQL client — nothing outside `db/client.ts` and `db/open.ts` names
 * the driver — and it takes the env explicitly rather than reading `process.env`, which holds
 * every name the process inherited and not only the closed list `Env` admits
 * (../runtime/env.ts).
 *
 * `env` and `runtime` are parameters rather than reads for two different reasons. the
 * staff credential is a deploy-time value that only exists on the platform env, and
 * reading it implicitly would make this module untestable and its failure modes
 * unreachable — see ./env.ts. `runtime` carries the two values that are resolved per
 * request rather than configured: the signing key, which is normally a database row and so
 * cannot be read synchronously here, and the origin, which replaced the
 * `BETTER_AUTH_URL` var.
 */
export function createAuth(db: Db, env: AuthEnv, runtime: AuthRuntime) {
	// destructured so `sendResetPassword` below narrows it inside its own closure.
	const { passwordReset } = runtime;
	const secret = runtime.secret.trim();
	if (!secret) {
		// a programming error by the time it reaches here — ./signing-key.ts is what turns
		// an absent key into an operator-facing message, and it never returns `ok` with an
		// empty one. this stays as a guard because of what an empty secret would do
		// silently: better-auth falls back to a built-in default when its own `secret` is
		// falsy, and a default cookie-signing key in a public repo is a session-forgery kit
		// identical in every fork. its guard against that default only throws when
		// `NODE_ENV === 'production'`, which this server never sets itself, so nothing downstream
		// need complain.
		throw new Error(
			'createAuth was given an empty signing key. Resolve it with `resolveAuthSecret` ' +
				'(src/lib/server/auth/signing-key.ts), which reports the operator-facing reason, ' +
				'and pass the value it returns.'
		);
	}

	/**
	 * the origin, and why it is not a secret.
	 *
	 * `BETTER_AUTH_URL` is an optional pin that a one-click deploy never sets. better-auth
	 * derives an origin from a request only inside `auth.handler`
	 * (`better-auth/dist/auth/base.mjs`), which nothing mounts. on a direct `auth.api.*` call
	 * with no pin, its context carries an empty base URL and a `trustedOrigins` holding the
	 * list below and nothing else (`better-auth/dist/context/create-context.mjs`). no call
	 * here reads that base URL, because the reset mail and the invitation have their links
	 * composed by the route. so the origin only decides this module's own settings:
	 * `requestOrigin`, or the pin when one is set, is what the loopback check below sees, and
	 * that check sets the cookie's `Secure` policy and the development `trustedOrigins`.
	 *
	 * none of better-auth's request checks runs on this deployment. its origin middleware —
	 * the `Origin`/`Referer` comparison against `trustedOrigins` and the `Sec-Fetch-*`
	 * navigation-login block — runs only on a request `auth.handler` routed, and nothing
	 * mounts it (CLAUDE.md → Product surface). the endpoint-level ones, `formCsrfMiddleware`
	 * on the email sign-in and sign-up and the `originCheck` on a reset's `redirectTo`, return
	 * early on a call that carries no `request`, and every call here passes `headers` alone.
	 * passing `request:` to one switches them on, against the `trustedOrigins` set below,
	 * which names nothing on a non-loopback host.
	 *
	 * two checks stand in their place, and both bound other origins only. the first is
	 * react-router's: on a document or `.data` POST it answers 400, ahead of every middleware and
	 * the action, when the `Origin` host differs from the request's (`throwIfPotentialCSRFAttack`
	 * in its server runtime; react-router.config.ts sets no `allowedActionOrigins`). `Origin: null`
	 * is refused too. a request with no `Origin` passes, and `Referer` is not read. it covers
	 * `/login`, `/join`, `/forgot` and `/reset`, and not `/admin/sign-out`, a resource route the
	 * check never runs on (../../../routes/_app.admin.sign-out.ts). it only ever refuses: a matching
	 * `Origin` grants nothing, and the session is what authorizes (CLAUDE.md → Bans). the cases under
	 * "a sign-in posted from another origin" in ../../../entry.server.db.spec.ts hold it.
	 *
	 * the second is `refuseWriteFromAnotherOrigin` (./gate.ts), which refuses any method but GET and
	 * HEAD whose `Sec-Fetch-Site` is present and not `same-origin`. `staffGate` runs it for every
	 * write behind the login, the sign-out included, and the routes that sign someone in
	 * (`src/routes/login.tsx`, `join.tsx`, `reset.tsx`) and the reset request at `forgot.tsx` sit
	 * outside the gate, so each action calls it itself, after charging the bucket
	 * `signInRateLimitKey` names (CLAUDE.md). a browser that sends no `Sec-Fetch-Site` passes it.
	 *
	 * behind them stands the session cookie's `sameSite: 'lax'` below, which keeps a cross-site POST
	 * from carrying the session. it does not stop a same-site one, and a deployment on the
	 * organisation's own domain is same-site with the organisation's website; the `Sec-Fetch-Site`
	 * rule is what covers that case. login-CSRF, where the victim's browser submits credentials the
	 * attacker holds and the victim is signed into the attacker's account, needs no cookie from the
	 * victim, so the cookie attribute does not reach it: a browser that omits both `Origin` and
	 * `Sec-Fetch-Site` is accepted.
	 *
	 * none of it bounds a script on this origin, and the donor pages, `/` and each campaign's
	 * address, are served on it (CLAUDE.md → Product surface) and run vendor scripts. what bounds
	 * that is argued in ../../../document-policy.ts's header.
	 *
	 * `x-forwarded-host` is not consulted: better-auth honours forwarded headers only
	 * when `advanced.trustedProxyHeaders` is set, and it is not. that is also why
	 * `baseURL: { allowedHosts }` is deliberately unused — on 1.6.35 that path defaults
	 * `trustedProxyHeaders` to `true`, which would trust an attacker-supplied header.
	 *
	 * a pin is read by `pinnedOrigin` (./env.ts), so its origin and not the value as typed is
	 * `baseURL` and what the loopback check below sees, and a pin that names no http(s) origin
	 * throws here.
	 */
	const configuredBaseURL = pinnedOrigin(env) ?? undefined;
	const effectiveOrigin = configuredBaseURL ?? runtime.requestOrigin;
	// `process.env`, not `env`: better-auth reads `NODE_ENV` off the process too, and the image sets
	// it (`Dockerfile`). a production request that looks loopback came through a proxy that
	// forwarded `Host: 127.0.0.1`, so only a contributor's machine is treated as local.
	const isLocalDevelopment =
		process.env.NODE_ENV !== 'production' && isLoopbackOrigin(effectiveOrigin);

	return betterAuth({
		// `better-auth/minimal` instead of `better-auth`: the default entry point bundles
		// the built-in Kysely adapter, which this project never uses and which the server
		// would otherwise load at startup.
		secret,
		// undefined unless an operator pinned one. see the note above.
		baseURL: configuredBaseURL,

		// with no `baseURL`, better-auth logs a warning about it at every context
		// creation — which is once per request here. `error` keeps everything that
		// reports an actual failure and drops that one line. it is the level knob, not
		// `disabled`, so a real error still reaches the server's log.
		logger: { level: 'error' },

		database: drizzleAdapter(db, {
			provider: 'sqlite',

			/**
			 * the model map, and why it is narrow.
			 *
			 * the adapter resolves a model by looking the name up in this object, falling
			 * back to `db._.fullSchema` when no `schema` is passed. that fallback is the
			 * dangerous case: better-auth's `account` model would resolve to this repo's
			 * accounting chart of accounts, and better-auth would start writing OAuth
			 * tokens into the table every ledger entry posts against.
			 *
			 * naming the models explicitly makes that unrepresentable. the `account` key here
			 * is the drizzle table `auth_account`, never the chart of accounts, and the
			 * `modelName` overrides below mean better-auth is not looking for a bare `account`
			 * in the first place. every model better-auth declares has to be in this map: the
			 * adapter reads `config.schema[model]` with no fallback once a `schema` is passed,
			 * so a model that is missing throws `BetterAuthError` at the first write rather
			 * than resolving to something else.
			 *
			 * `transaction` is left at its default of `false`. see the note on `Db` in
			 * `db/client.ts`: `batch()` is the only write that spans rows, and `transaction` is
			 * not on the handle. at `false` the adapter never calls `db.transaction()` and
			 * better-auth runs the callback against the same non-transactional adapter. it is
			 * also why the sign-up ./invitations.ts performs cannot join the `batch()` that
			 * stamps the invitation, and why that module orders the two the way it does.
			 */
			schema: {
				authUser,
				authSession,
				authAccount,
				authVerification,
				// the provider's (./provider-plugins.ts), resolved only on an instance that has it.
				authJwks,
				authOauthClient,
				authOauthAccessToken
			}
		}),

		/**
		 * model names. every better-auth model is renamed, not just the one that collides
		 * today — see the naming note at the top of `db/auth-schema.ts`.
		 *
		 * `account` is renamed because the collision is real — the default name resolves to
		 * this repo's accounting chart of accounts. the other three are renamed ahead of a
		 * collision rather than after one: `user`, `session` and `verification` are all names
		 * a growing fundraising schema can plausibly want, and the rule is that anything
		 * better-auth owns starts with `auth_` (`db/auth-schema.ts`).
		 */
		user: {
			modelName: 'authUser',
			// declared so better-auth's sign-up writes the column and `auth.spec.ts` knows it.
			// `input: false`: no sign-up body sets a role; `redeemInvitation` copies the
			// invitation's onto the new member, or gives `FIRST_MEMBER_ROLE` while no other
			// member's role grants `roles` (./invitations.ts).
			additionalFields: {
				role: { type: 'string', required: false, defaultValue: DEFAULT_ROLE, input: false }
			}
		},
		session: {
			modelName: 'authSession',
			// stated rather than inherited: this is a security knob a fork operator has to
			// be able to find. seven days, refreshed at most once a day.
			expiresIn: 60 * 60 * 24 * 7,
			updateAge: 60 * 60 * 24
			// `cookieCache` is deliberately not enabled. it would trade a database read per
			// request for a window in which a deleted session still authenticates. at one
			// staff member's request volume the read is free and immediate revocation is
			// worth more.
		},
		account: { modelName: 'authAccount' },
		// `storeIdentifier` stays unset, so identifiers are stored as written: `deleteResetLinks`
		// finds a member's links by their `reset-password:` prefix, and a hashed identifier would
		// match nothing.
		verification: { modelName: 'authVerification' },

		/**
		 * the members' way in. the deployer's is `signInStaff` and does not pass through any of
		 * this — one bucket bounds both, at the login's own action (CLAUDE.md).
		 *
		 * **the hashing is better-auth's own scrypt at its own parameters.** a member's password is
		 * a row, so it is hashed at N=16384, r=16 rather than at a cost chosen to fit a limit; a
		 * KDF tuned down is one an attacker brute-forces trivially. the staff credential is the
		 * other shape: a deploy-time var with no hash anywhere (./credential.ts).
		 *
		 * `autoSignIn` is left at its default of `true`: accepting an invitation is one press,
		 * and a colleague who has just chosen a password should not be asked for it immediately.
		 *
		 * `requireEmailVerification` is off, and the invitation link is what it would otherwise
		 * buy. the address was proven before the account existed — nobody reaches the sign-up
		 * without a token that was mailed to it — so a confirmation click afterwards would prove
		 * the same thing twice.
		 *
		 * `sendResetPassword` is set only when the runtime carried a way to send, so the mailed
		 * reset exists on the one instance the route requesting it builds and on no other. what it
		 * is handed is the address and the token: better-auth's `url` is ignored, because it points
		 * at `/reset-password/:token` on a router this deployment does not mount, and the route
		 * that owns the press is what composes the link the mail carries. `resetMemberPassword` in
		 * ./members.ts is the other half, and `changeMemberPassword` beside it is the way a member
		 * who *can* sign in changes theirs.
		 *
		 * a member holds one live link. `sendResetPassword` deletes every earlier one before the new
		 * mail goes, and `onPasswordReset` deletes whatever is left once a reset lands, so an older
		 * mail cannot overwrite the password just chosen (`deleteResetLinks` in ./reset-links.ts).
		 * the first delete runs after the request for the link has been answered, with the rest of
		 * that request (`requestPasswordReset` in ./members.ts), and so costs the answer nothing.
		 *
		 * neither delete is guaranteed, and each one that throws is caught and logged. one before a
		 * send leaves the earlier links working beside the new one, and the new mail still goes: a
		 * member who asked for a link and got none is locked out, which is worse than two live links
		 * for a moment, and `onPasswordReset` ends them all once either is used. one after a reset
		 * leaves the other links working until they expire, and is caught so that the session
		 * revocation behind it still runs.
		 *
		 * `revokeSessionsOnPasswordReset` is on, and it is the reason the reset mints no session:
		 * somebody who has just proved they hold the mailbox ends every session the account had,
		 * then signs in with what they chose. the default is off, which would leave whoever the
		 * reset was recovering from still signed in.
		 *
		 * `resetPasswordTokenExpiresIn` is seconds and better-auth's own default is the same hour;
		 * it is stated because the number is a promise the mail makes in words
		 * (`PASSWORD_RESET_LIFETIME_SECONDS` above), not a default to inherit.
		 *
		 * `minPasswordLength` comes from ./invitations.ts, which is where the number is decided
		 * and where the redeem screen reads it from too — a minimum a form does not state is one
		 * a colleague meets by being refused.
		 */
		emailAndPassword: {
			enabled: true,
			autoSignIn: true,
			requireEmailVerification: false,
			minPasswordLength: MEMBER_PASSWORD_MIN_LENGTH,
			revokeSessionsOnPasswordReset: true,
			onPasswordReset: async ({ user }) => {
				// caught, not thrown: better-auth revokes the sessions after this returns, and a throw
				// would leave them live under the new password.
				try {
					await deleteResetLinks(db, user.id);
				} catch (cause) {
					console.error('a reset landed but its other links could not be deleted:', cause);
				}
			},
			resetPasswordTokenExpiresIn: PASSWORD_RESET_LIFETIME_SECONDS,
			...(passwordReset
				? {
						sendResetPassword: async ({ user, token }) => {
							// caught, not thrown: a member left with no mail is locked out, and the earlier
							// links this leaves live end at the next reset that lands.
							try {
								await deleteResetLinks(db, user.id, { olderThan: token });
							} catch (cause) {
								console.error(
									'a reset link was minted but the earlier ones could not be deleted:',
									cause
								);
							}
							await passwordReset.send({ email: user.email, token });
						}
					}
				: {})
		},

		advanced: {
			database: {
				// ids are text uuidv7 generated app-side project-wide (see db/schema.ts).
				// without this, better-auth's own generator would put a different id shape in
				// `auth_user`/`auth_session` than in every other table.
				generateId: () => uuidv7()
			},

			/**
			 * without this, per-IP throttling does not exist and one caller can lock out
			 * every other.
			 *
			 * better-auth keys its rate-limit bucket on
			 * `createRateLimitKey(getIp(req, options) ?? 'no-trusted-ip', path)`
			 * (`better-auth/dist/api/rate-limiter/index.mjs`). when `getIp` cannot resolve an
			 * address it logs "falling back to a single shared per-path bucket" and every
			 * caller collapses into that one bucket — so the 5-per-minute rule on
			 * `/sign-in/staff` becomes five attempts per minute for the whole deployment, and
			 * an attacker spending them locks the operator out of the only login. that is a
			 * denial of service on the one human surface, not a log line.
			 *
			 * the default header is `x-forwarded-for`, and on this server it is the caller's to
			 * write: nothing in front is assumed to set it, and `getIp` refuses a comma-separated
			 * chain outright unless `trustedProxies` is configured
			 * (`@better-auth/core/dist/utils/ip.mjs`), so a caller who sends any chain forces the
			 * shared bucket on purpose, and one who sends a single value picks their own.
			 *
			 * `CLIENT_IP_HEADER` is the address the server entry decided — the TCP peer, or the
			 * `TRUSTED_PROXY_HEADER` an operator named — written over any copy the caller sent
			 * (`stampClientIp` in ../runtime/client-ip.ts, called by `packages/app/server/start.ts`).
			 * it is single-valued and never the caller's to set, which is why it is named directly
			 * instead of listing proxies in `trustedProxies`: the proxy rule is decided once, there.
			 *
			 * this does not make the limiter a control — see the `rateLimit` note below, which
			 * also says why a knob for a router this deployment does not serve is stated at all.
			 * the counters are still in memory. it makes the friction per-caller
			 * instead of global, which is the difference between throttling an attacker and
			 * handing them a lockout.
			 */
			ipAddress: {
				ipAddressHeaders: [CLIENT_IP_HEADER]
			},

			/**
			 * stated explicitly, and it has to be.
			 *
			 * better-auth derives both the `Secure` attribute and its own `__Secure-` cookie name
			 * prefix from one value, and with no `baseURL` string to read a scheme off it falls
			 * back to `NODE_ENV === 'production'`
			 * (`better-auth/dist/cookies/index.mjs`). better-auth reads it at runtime through a
			 * proxy that no build-time replacement reaches, so it is whatever the process
			 * inherited: the image sets it (`Dockerfile`), and `pnpm dev` or any other start may
			 * not. so the prefix and the attribute are stated here, off the origin, and never
			 * left to that fallback: a deployment started with no `NODE_ENV` would otherwise ship
			 * a session cookie with no `Secure` flag.
			 *
			 * off the loopback origin the name is `__Host-`, which a browser holds to `Secure`,
			 * `Path=/` and no `Domain`, so a sibling host cannot plant or overwrite it with a
			 * `Domain=` cookie of the same name, as it could a `__Secure-` one. the only prefix
			 * better-auth adds is `__Secure-`, put in front of whatever name is set, so turning
			 * `useSecureCookies` on would make the name `__Secure-__Host-…`, which a browser holds
			 * to `__Secure-` rules only. it stays off and `hostCookies` names the four session
			 * cookies itself, with `secure` set on each.
			 * on a loopback origin outside production neither prefix is used, because a browser
			 * refuses both over plain http, and a sign-in there would never stick
			 * (runtime/cookie-scheme.ts).
			 */
			useSecureCookies: false,
			cookies: isLocalDevelopment ? {} : hostCookies(),

			defaultCookieAttributes: {
				httpOnly: true,
				// 'lax', not 'strict': the sign-in form POSTs same-site, and 'strict' would
				// drop the session cookie on any top-level navigation into /admin from an
				// external link.
				sameSite: 'lax'
			}
		},

		/**
		 * read by none of better-auth's checks on this deployment: they run only inside
		 * `auth.handler`, which nothing mounts, or on a call passed a `request:`, which nothing
		 * passes (the note above `configuredBaseURL`). it is stated for the day either changes,
		 * and then it is what lets local development post from loopback — `pnpm dev` on 5321
		 * (`DEV_PORT` in `packages/app/server/index.ts`) — without a localhost entry on a
		 * deployed origin, which is never loopback. nothing in this repo listens on 8787.
		 */
		trustedOrigins: isLocalDevelopment ? ['http://localhost:5321', 'http://localhost:8787'] : [],

		rateLimit: {
			// every word below is about better-auth's own router, which this deployment does not
			// serve — see the top of this file. it is stated rather than dropped because the
			// instance still has a router and this is that router's own knob; a direct
			// `auth.api.*` call passes through none of it, so nothing here bounds the sign-in
			// this app actually performs.
			//
			// stated explicitly because the default is "production only", and a fork
			// running `pnpm dev` against real secrets should behave the same.
			//
			// `window`/`max` below are the general limit and do not govern sign-in. any path
			// starting with `/sign-in` is covered by better-auth's own built-in special rule
			// of 3 requests per 10 seconds, which is stricter and wins — verified by probe
			// (the 4th rapid `/sign-in/staff` returns 429). do not read `max: 100` as the
			// credential endpoint's budget. it is deliberately not restated as a
			// `customRules` entry: getting that shape wrong would silently replace the
			// stricter built-in with a weaker rule, which is the one failure mode worth
			// avoiding here. the cost is that an upstream change to that default is a
			// behaviour change this file does not pin.
			//
			// caveat worth knowing: this limiter is friction, not a control. counters live in
			// the process's memory, and a restart resets them. better-auth additionally logs that
			// enforcement is best-effort when the storage has no atomic `consume`, so
			// concurrent requests can bypass the limit outright. what bounds the staff sign-in is
			// `SIGN_IN_RATE_LIMITER` on `Env` (../runtime/rate-limiter.ts), one count per bucket
			// for the whole process, charged at the one site that
			// compares `ADMIN_PASSWORD` — `signInRateLimitKey` in ../api/rate-limit.ts, spent by
			// the login's own action — with `ADMIN_PASSWORD`'s own length behind it (see
			// ./credential.ts).
			enabled: true,
			window: 60,
			max: 100
		},

		// this app is deployed by nonprofits onto their own infrastructure. it does not
		// phone home. (better-auth's default is already `false`; saying so keeps it that
		// way through an upgrade that changes the default.)
		telemetry: { enabled: false },

		// no plugin here copies better-auth's `set-cookie` anywhere. a caller that needs the
		// cookies an endpoint set asks for them — `auth.api.<endpoint>({ …, returnHeaders: true })`
		// hands back `{ headers, response }` — and appends them to the response it is returning.
		// `staffGate` in ./gate.ts is the one that does it for `getSession`'s rolling refresh.
		plugins: [
			staffCredentialPlugin({ db, env }),
			...(runtime.provider ? providerPlugins(runtime.provider) : [])
		]
	});
}

/**
 * the four cookies `getCookies` makes (`better-auth/dist/cookies/index.mjs`), each under its default
 * name with a `__Host-` prefix. the name is what the session is read and cleared under too, since
 * every read goes through `authCookies`. `path` is stated so the attribute `__Host-` requires does
 * not rest on a default, and `domain` is never set: `crossSubDomainCookies` is off. better-auth's
 * standalone `getSessionCookie` and `getCookieCache` look only for a `__Secure-` or bare name, so
 * under these names they find no session; read one through `authCookies` instead.
 */
function hostCookies() {
	const names = ['session_token', 'session_data', 'account_data', 'dont_remember'] as const;
	return Object.fromEntries(
		names.map((name) => [
			name,
			{ name: `__Host-better-auth.${name}`, attributes: { secure: true, path: '/' } }
		])
	);
}

function isLoopbackOrigin(url: string): boolean {
	const parsed = URL.parse(url);
	return parsed !== null && isLoopbackHost(parsed.hostname);
}
