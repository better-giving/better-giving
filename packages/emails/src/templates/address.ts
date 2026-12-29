/** where a nonprofit is, in the parts its profile holds. */
export interface AddressParts {
	readonly addressLine1: string;
	/** a suite number. */
	readonly addressLine2: string | null;
	readonly city: string;
	/** the two plenty of countries do not have, so an address reads correctly without them. */
	readonly region: string | null;
	readonly postalCode: string | null;
	readonly country: string;
}

/** where a donor is, in the optional postal parts a gift or pledge holds. */
export interface PostalAddress {
	readonly street: string | null;
	readonly city: string | null;
	readonly state: string | null;
	readonly postalCode: string | null;
	readonly country: string | null;
}

const present = (part: string | null): part is string => part !== null && part.trim() !== '';

const trimmed = (part: string | null): string | null => (part === null ? null : part.trim());

/**
 * an address on one line — `1250 Mill Street, Suite 200, Cincinnati, OH 45202, United States` — so
 * the receipt, the match pack and the gift page write one nonprofit's address one way. a part that
 * is null or blank is left out.
 */
export function addressLine(parts: AddressParts): string {
	return [
		parts.addressLine1,
		parts.addressLine2,
		parts.city,
		[parts.region, parts.postalCode].filter(present).join(' '),
		parts.country
	]
		.filter(present)
		.join(', ');
}

/**
 * a donor's postal address on one line, matching `addressLine` with each non-null part trimmed, or
 * `null` when every part is null or blank.
 */
export function postalAddressLine(parts: PostalAddress): string | null {
	const line = [
		trimmed(parts.street),
		trimmed(parts.city),
		[trimmed(parts.state), trimmed(parts.postalCode)].filter(present).join(' '),
		trimmed(parts.country)
	]
		.filter(present)
		.join(', ');
	return line === '' ? null : line;
}
