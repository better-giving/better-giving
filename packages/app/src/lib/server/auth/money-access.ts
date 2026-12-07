import { and, eq, exists, ne } from 'drizzle-orm';
import type { Db } from '$lib/server/db/client';
import { authUser } from '$lib/server/db/auth-schema';

// who holds money access, stated once as SQL so every write that depends on it puts the question
// inside its own statement: answered by a read and acted on by a later write, a holder removed in
// between would still be obeyed (AGENTS.md → Ledger, gifts, and schema).
//
// only an accepted member, an `auth_user` row, holds it. an invitation carrying access is a member
// who may never arrive, so it counts toward nothing here. the deployer's row holds 0
// (`authUser.moneyAccess` in `db/auth-schema.ts`), so for these rules the deployer is a non-holder
// and never the last holder.

/**
 * a refusal from a write the money-access rules govern.
 *
 * `not-holder` — the actor did not hold access when they asked.
 * `last-holder` — the write would leave no accepted member holding access.
 * `lost-access` — the actor held access when they asked and no longer did when the write landed.
 */
export type MoneyAccessRefusal = 'not-holder' | 'last-holder' | 'lost-access';

/**
 * the deployer on a self-hosted site, where no one's money access is consulted: a write given it
 * skips every rule in this module. who may act there is the route's single deployer-session check
 * (`src/routes/_app.admin.members.tsx`).
 */
export const UNRESTRICTED: unique symbol = Symbol('unrestricted');

/** who asks for a guarded write: a signed-in member's id or `STAFF_USER_ID`, or `UNRESTRICTED`. */
export type Actor = string | typeof UNRESTRICTED;

/** true inside a statement while `actor` is a member holding access. */
export function holds(db: Db, actor: string) {
	return exists(
		db
			.select({ id: authUser.id })
			.from(authUser)
			.where(and(eq(authUser.id, actor), eq(authUser.moneyAccess, true)))
	);
}

/** true inside a statement while a member other than `userId` holds access. */
export function anotherHolder(db: Db, userId: string) {
	return exists(
		db
			.select({ id: authUser.id })
			.from(authUser)
			.where(and(ne(authUser.id, userId), eq(authUser.moneyAccess, true)))
	);
}

/**
 * whether `actor` holds money access now: for the route deciding which controls to draw, and for a
 * write telling `not-holder` from `lost-access`. never the gate itself; each write re-asks inside
 * its own statement.
 */
export async function holdsMoneyAccess(db: Db, actor: string): Promise<boolean> {
	const rows = await db
		.select({ id: authUser.id })
		.from(authUser)
		.where(and(eq(authUser.id, actor), eq(authUser.moneyAccess, true)))
		.limit(1);
	return rows.length > 0;
}

/**
 * why a guarded write matched nothing, given whether the actor held access when they asked.
 * `last-holder` is what is left once the actor is known to hold it still.
 */
export async function refusalAfter(
	db: Db,
	actor: string,
	heldWhenAsked: boolean
): Promise<MoneyAccessRefusal> {
	if (await holdsMoneyAccess(db, actor)) return 'last-holder';
	return heldWhenAsked ? 'lost-access' : 'not-holder';
}
