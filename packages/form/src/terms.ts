// who a gift is given to, as the card and the pages around it name it.
//
// a fiscal sponsor is the donee (`Sponsor` in ./v1.ts). the sponsor's own terms, and what they mean
// for the gift, are the page's to state and never the card's: a hosted form and a self-hosted one
// draw the same card (packages/app/src/lib/donate/gift-terms.ts words the page's part).
//
// nothing imported but a type, so every module that words a screen (./connect.ts, ./views.ts) and
// the app's pages can import from here.

import type { FormConfig } from './v1';

/** a corporate designation closing a legal name, with the comma before it. */
const CORPORATE_SUFFIX =
	/,?\s+(?:inc\.?|incorporated|corp\.?|corporation|llc|l\.l\.c\.|ltd\.?|limited)$/i;

/**
 * the name a sponsor goes by on the card and the pages around it: its legal name less one closing
 * corporate designation — "Better Giving, Inc." is "Better Giving". the legal name itself where
 * nothing is left without it.
 */
export function sponsorShortName(legalName: string): string {
	const name = legalName.trim();
	const short = name.replace(CORPORATE_SUFFIX, '').trim();
	return short === '' ? name : short;
}

/**
 * the name of whoever receives a gift: on a sponsored form the sponsor, by its short name, and the
 * organisation otherwise.
 *
 * the sponsor is the donee and decides the grant on to the organisation. so a sentence saying who
 * is paid or who has the gift names the sponsor: one naming the organisation tells the donor the
 * gift is already the organisation's. a sentence about who the gift is for, or who is told it is
 * coming, keeps the organisation.
 */
export function doneeName(config: Pick<FormConfig, 'orgLegalName' | 'sponsor'>): string {
	return config.sponsor === undefined
		? config.orgLegalName
		: sponsorShortName(config.sponsor.legalName);
}
