import { describe, expect, it } from 'vitest';
import {
	DEFAULT_ROLE,
	FIRST_MEMBER_ROLE,
	grants,
	grantsAny,
	type Permission,
	ROLES,
	rolesGranting
} from './roles';
import { UNMAPPED_ROLE } from './unmapped-role.testing';

// invariants of the map, never its contents: a new role is one entry in `ROLES` and turns nothing
// here red.

const PERMISSIONS = [...new Set(Object.values(ROLES).flat())] as Permission[];
const ROLE_NAMES = Object.keys(ROLES);

describe('the role map', () => {
	it('names, for each permission, exactly the roles whose entry lists it', () => {
		for (const permission of PERMISSIONS) {
			const listing = ROLE_NAMES.filter((role) =>
				(ROLES[role as keyof typeof ROLES] as readonly string[]).includes(permission)
			);
			expect(rolesGranting(permission)).toEqual(listing);
			for (const role of ROLE_NAMES) {
				expect(grants(role, permission)).toBe(listing.includes(role));
			}
		}
	});

	it('invites as a role that grants nothing, and makes a site’s first joined member one that can change roles', () => {
		expect(ROLE_NAMES).toContain(DEFAULT_ROLE);
		expect(grantsAny(DEFAULT_ROLE)).toBe(false);
		expect(ROLE_NAMES).toContain(FIRST_MEMBER_ROLE);
		expect(grants(FIRST_MEMBER_ROLE, 'roles')).toBe(true);
	});

	// the product rule as literals, so neither permission can be swapped or dropped unseen.
	it('gives admin money and roles, and member neither', () => {
		expect(grants('admin', 'money')).toBe(true);
		expect(grants('admin', 'roles')).toBe(true);
		expect(grants('member', 'money')).toBe(false);
		expect(grants('member', 'roles')).toBe(false);
		expect(rolesGranting('money')).toContain('admin');
		expect(rolesGranting('roles')).toContain('admin');
	});

	it('grants nothing to a stored role it does not name', () => {
		expect(ROLE_NAMES).not.toContain(UNMAPPED_ROLE);
		for (const permission of PERMISSIONS) {
			expect(grants(UNMAPPED_ROLE, permission)).toBe(false);
			expect(rolesGranting(permission)).not.toContain(UNMAPPED_ROLE);
			// keys every object inherits are still not roles; both have a non-zero `length`.
			for (const inherited of ['hasOwnProperty', 'constructor']) {
				expect(grants(inherited, permission)).toBe(false);
			}
		}
		expect(grantsAny(UNMAPPED_ROLE)).toBe(false);
		expect(grantsAny('hasOwnProperty')).toBe(false);
		expect(grantsAny('constructor')).toBe(false);
	});

	it('answers grantsAny for a named role by whether its entry lists anything', () => {
		for (const role of ROLE_NAMES) {
			expect(grantsAny(role)).toBe(PERMISSIONS.some((permission) => grants(role, permission)));
		}
	});
});
