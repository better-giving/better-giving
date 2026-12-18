import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { eq } from 'drizzle-orm';
import * as z from 'zod';
import type { Db } from '$lib/server/db/client';
import { authUser } from '$lib/server/db/auth-schema';
import { STAFF_USER_ID } from './staff-plugin';

/** the path `/sign-in/google-member` sits at, relative to better-auth's `basePath`. */
export const GOOGLE_MEMBER_SIGN_IN_PATH = '/sign-in/google-member';

const signInGoogleMemberBody = z.object({
	userId: z.string().min(1)
});

/**
 * `auth.api.signInGoogleMember` — mints a better-auth session cookie for a member who proved their
 * identity through Google OAuth (`./google.ts`).
 *
 * server-side only: no route mounts better-auth's HTTP router (`./index.ts`, `src/routes.spec.ts`),
 * and `STAFF_USER_ID` is refused here so a Google sign-in can never mint a deployer session.
 */
export function googleMemberPlugin(deps: { readonly db: Db }) {
	const { db } = deps;

	return {
		id: 'google-member',
		endpoints: {
			signInGoogleMember: createAuthEndpoint(
				GOOGLE_MEMBER_SIGN_IN_PATH,
				{
					method: 'POST',
					body: signInGoogleMemberBody
				},
				async (ctx) => {
					const { userId } = ctx.body;
					if (userId === STAFF_USER_ID) {
						throw new APIError('FORBIDDEN', {
							code: 'STAFF_GOOGLE_SIGN_IN_FORBIDDEN',
							message: 'The deployer account cannot sign in with Google.'
						});
					}

					const rows = await db.select().from(authUser).where(eq(authUser.id, userId)).limit(1);
					const user = rows[0];
					if (!user) {
						throw new APIError('NOT_FOUND', {
							code: 'MEMBER_NOT_FOUND',
							message: 'No member exists under that id.'
						});
					}

					const session = await ctx.context.internalAdapter.createSession(user.id);
					await setSessionCookie(ctx, { session, user });

					return ctx.json({
						user: { id: user.id, email: user.email, name: user.name, image: user.image },
						session: { id: session.id, expiresAt: session.expiresAt }
					});
				}
			)
		}
	} satisfies BetterAuthPlugin;
}
