import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE, FIRST_MEMBER_ROLE, grants, ROLES, rolesGranting } from './roles';

describe('the role map', () => {
	it('grants admin every permission and member none', () => {
		expect(ROLES).toEqual({ admin: ['money', 'roles'], member: [] });
	});

	it('names, for each permission, exactly the roles whose entry lists it', () => {
		expect(rolesGranting('money')).toEqual(['admin']);
		expect(rolesGranting('roles')).toEqual(['admin']);
	});

	it('invites as a member by default, and makes a site’s first joined member an admin', () => {
		expect(DEFAULT_ROLE).toBe('member');
		expect(FIRST_MEMBER_ROLE).toBe('admin');
	});

	it('grants nothing to a stored role it does not name', () => {
		expect(grants('campaign_editor', 'roles')).toBe(false);
		expect(grants('campaign_editor', 'money')).toBe(false);
		// a key every object inherits is still not a role.
		expect(grants('toString', 'roles')).toBe(false);
		expect(grants('admin', 'money')).toBe(true);
		expect(grants('member', 'money')).toBe(false);
	});
});
