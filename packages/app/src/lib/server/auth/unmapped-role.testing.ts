/**
 * a stored role no `ROLES` entry will ever name, for the cases that prove a role the map lacks
 * grants nothing. a real role is a bare word; this one is not, and `roles.spec.ts` asserts it is
 * not a key of `ROLES`. kept apart from `roles.testing.ts` so a plain-Node spec can import it
 * without the database helper.
 */
export const UNMAPPED_ROLE = 'unmapped (test only)';
