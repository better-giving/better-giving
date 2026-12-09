import { and, eq, exists, inArray, ne, notInArray } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { Db } from '$lib/server/db/client';
import { authUser } from '$lib/server/db/auth-schema';

/**
 * every role, and the permissions it grants. the only place a permission is granted: a rule asks
 * for a permission and never for a role, so a new role is one entry here, and a stored role this
 * map does not name grants nothing (`authUser.role` in `db/auth-schema.ts` has no check).
 *
 * `money` — may see the organisation's money pages on better.giving. no rule in this app asks for
 *   it; provisioning reports it per member (`ProvisionMember` in `../provision.ts`), and a hosted
 *   site sends it for every member and invitation to the sponsor (`accessOf` below).
 * `roles` — may change anyone's role, invite a member to a role that grants anything, and remove
 *   a member or an invitation whose role grants anything.
 */
export const ROLES = {
	admin: ['money', 'roles'],
	member: []
} as const satisfies Record<string, readonly string[]>;

export type Role = keyof typeof ROLES;
export type Permission = (typeof ROLES)[Role][number];

/** the role an invitation carries unless its sender names one, and the column's default. */
export const DEFAULT_ROLE = 'member' satisfies Role;

/**
 * the role a member gets on joining a site where no joined member's role grants `roles`, whatever
 * their invitation carried (`redeemInvitation` in ./invitations.ts), so a site never stays without
 * someone who can change roles.
 */
export const FIRST_MEMBER_ROLE = 'admin' satisfies Role;

const ROLE_NAMES = Object.keys(ROLES) as Role[];

/** whether `role`, as stored, grants `permission`. a role the map does not name grants nothing. */
export function grants(role: string, permission: Permission): boolean {
	if (!Object.hasOwn(ROLES, role)) return false;
	return (ROLES[role as Role] as readonly Permission[]).includes(permission);
}

/**
 * what `role`, as stored, lets its holder do on the sponsor's side: the one map from a role to the
 * permissions the member list is sent with (../sponsor/members-send.ts). a permission added to the
 * sponsor's contract is another field here, and no caller names a role.
 */
export function accessOf(role: string): { readonly money: boolean } {
	return { money: grants(role, 'money') };
}

/** the roles whose entry in `ROLES` lists `permission`, in the map's order. */
export function rolesGranting(permission: Permission): Role[] {
	return ROLE_NAMES.filter((role) => grants(role, permission));
}

/**
 * whether `role`, as stored, grants any permission: assigning, inviting or removing a member with
 * such a role needs `roles`.
 */
export function grantsAny(role: string): boolean {
	return Object.hasOwn(ROLES, role) && ROLES[role as Role].length > 0;
}

/** true inside a statement while `role`, a stored role column, grants no permission. */
export function grantsNothing(role: SQLiteColumn) {
	return notInArray(role, ROLE_NAMES.filter(grantsAny));
}

// who holds a permission, stated once as SQL so every write that depends on it puts the question
// inside its own statement: answered by a read and acted on by a later write, an admin demoted in
// between would still be obeyed (AGENTS.md → Ledger, gifts, and schema).
//
// only a joined member, an `auth_user` row, holds a permission. an invitation is a member who may
// never arrive, so it counts toward nothing here. the deployer's row holds `member`
// (`authUser.role` in `db/auth-schema.ts`), so for these rules the deployer is never an admin and
// never the last one.

/**
 * a refusal from a write the role rules govern.
 *
 * `not-admin` — the actor's role did not grant `roles` when they asked.
 * `last-admin` — the write would leave no joined member whose role grants `roles`.
 * `lost-admin` — the actor's role granted `roles` when they asked and no longer did when the
 *   write landed.
 */
export type RoleRefusal = 'not-admin' | 'last-admin' | 'lost-admin';

/**
 * the deployer on a self-hosted site, where no one's role is consulted: a write given it skips
 * every rule in this module. who may act there is the route's single deployer-session check
 * (`src/routes/_app.admin.members.tsx`).
 */
export const UNRESTRICTED: unique symbol = Symbol('unrestricted');

/** who asks for a guarded write: a signed-in member's id or `STAFF_USER_ID`, or `UNRESTRICTED`. */
export type Actor = string | typeof UNRESTRICTED;

/** true inside a statement for an `auth_user` row whose role grants `permission`. */
function roleGrants(permission: Permission) {
	return inArray(authUser.role, rolesGranting(permission));
}

/** true inside a statement while `actor` is a member whose role grants `permission`. */
export function can(db: Db, actor: string, permission: Permission) {
	return exists(
		db
			.select({ id: authUser.id })
			.from(authUser)
			.where(and(eq(authUser.id, actor), roleGrants(permission)))
	);
}

/** true inside a statement while a member other than `userId` has a role granting `permission`. */
export function anotherWith(db: Db, userId: string, permission: Permission) {
	return exists(
		db
			.select({ id: authUser.id })
			.from(authUser)
			.where(and(ne(authUser.id, userId), roleGrants(permission)))
	);
}

/**
 * whether `actor`'s role grants `permission` now: for the route deciding which controls to draw,
 * and for a write telling `not-admin` from `lost-admin`. never the gate itself; each write re-asks
 * inside its own statement.
 */
export async function hasPermission(
	db: Db,
	actor: string,
	permission: Permission
): Promise<boolean> {
	const rows = await db
		.select({ id: authUser.id })
		.from(authUser)
		.where(and(eq(authUser.id, actor), roleGrants(permission)))
		.limit(1);
	return rows.length > 0;
}

/**
 * why a guarded write matched nothing, given whether the actor's role granted `roles` when they
 * asked. `last-admin` is what is left once the actor is known to hold it still.
 */
export async function refusalAfter(
	db: Db,
	actor: string,
	heldWhenAsked: boolean
): Promise<RoleRefusal> {
	if (await hasPermission(db, actor, 'roles')) return 'last-admin';
	return heldWhenAsked ? 'lost-admin' : 'not-admin';
}
