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

const present = (part: string | null): part is string => part !== null && part.trim() !== '';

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
