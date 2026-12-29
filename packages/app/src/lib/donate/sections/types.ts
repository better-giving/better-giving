import type { SocialLink } from '@better-giving/operator/console/org';

// what the page's sections are handed beside the page's own content: the organisation, its
// sharing and the goal of the campaign or program, each read by the route and passed down.

/** the legal identity the site footer states (../site-footer.tsx), already worded for a donor to read. */
export type OrgInfo = {
	readonly legalName: string;
	/** the EIN as printed, `12-3456789`; null draws no line for it. */
	readonly ein: string | null;
	/** the postal address, a line each, the country last. */
	readonly addressLines: readonly string[];
	/** the organisation's own website, its whole `https:` address. */
	readonly website: string | null;
	readonly email: string | null;
	/** the organisation's social links, in the order the console holds them. */
	readonly socialLinks: readonly SocialLink[];
};

export type PageOrg = {
	/** the name the site nav's home link carries, and the title of a page stating neither heading nor name (`titleHeading` in ../page-view.tsx). */
	readonly name: string;
	/** plain text, a blank line between paragraphs; null where the organisation has written none. */
	readonly mission: string | null;
	readonly vision: string | null;
	readonly info: OrgInfo;
};

export type PageSharing = {
	/** the page's own share message, or else the page's title; empty sends the address alone. */
	readonly message: string;
	/** the page's public address. */
	readonly url: string;
};

/** one campaign or program a donor page lists (./ways-to-help.tsx): its page, and what names it. */
export type WayToHelp = {
	/** the path its page is at. */
	readonly href: string;
	readonly name: string;
	/** its photo's address on this deployment, any shape; null where it has none. */
	readonly photoSrc: string | null;
};

/** a campaign's or a program's goal and what has been given toward it, in the page's currency. */
export type PageGoal = {
	/**
	 * settled gifts through the campaign or for the program, net of refunds, recurring charges
	 * included.
	 */
	readonly raisedMinor: number;
	readonly goalMinor: number;
	/** the last day, worded as the page states it ("December 31"); null for no end date. */
	readonly endsAt: string | null;
};

/** how the page states an amount: the page's form's locale and currency. */
export type PageMoney = { readonly locale: string; readonly currency: string };
