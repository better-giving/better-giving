// the contribution row's words, apart from the elements that hold them (./views.ts), since the height
// a page reserves for the first step counts the lines they wrap to (./embed/reservation.ts). whether
// the row is asked at all is `takesContribution` in ./value.ts.

/** the ask, at the start of the row's line. */
export const CONTRIBUTION_LABEL = 'Support free fundraising tools';

/** what the line under the row says after the sponsor's name while nothing is picked. */
export const CONTRIBUTION_ASK =
	' is a nonprofit and charges no platform fees. A small optional contribution, separate from any payment processing fee, helps keep this free for every nonprofit.';

/** a corporate designation closing a legal name, with the comma before it. */
const CORPORATE_SUFFIX =
	/,?\s+(?:inc\.?|incorporated|corp\.?|corporation|llc|l\.l\.c\.|ltd\.?|limited)$/i;

/**
 * the name a sponsor goes by on the card: its legal name less one closing corporate designation —
 * "Better Giving, Inc." is "Better Giving". the legal name itself where nothing is left without it.
 */
export function sponsorShortName(legalName: string): string {
	const name = legalName.trim();
	const short = name.replace(CORPORATE_SUFFIX, '').trim();
	return short === '' ? name : short;
}

/** the sponsor as the line under the row names it, in the bold the card sets it in. */
export function contributionSponsor(shortName: string): string {
	return `${shortName} 501(c)(3)`;
}
