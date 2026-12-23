import type { RecordRow } from '../components/record';

// what the match mails say on a sponsored gift. ./match-pack.tsx and ./match-reminder.tsx share the
// sponsor's rows and the note under them; the part for an employer mailing a check is printed by the
// pack and the donor's gift page (packages/app/src/lib/donate/gift-page.tsx), never the reminder.
//
// a fiscal sponsor receives the gift, issues its receipt and grants it on to the nonprofit. an
// employer checks a filing against the receipt, so the rows name the sponsor and the note under
// them says why the nonprofit is not the charity on the form. a gift paid straight to the
// nonprofit uses none of this.

/** the fiscal sponsor a donor files for, and the nonprofit its grant goes to. */
export interface MatchSponsor {
	/** the registered name an employer checks the EIN against. */
	readonly legalName: string;
	/** the name it goes by in prose. */
	readonly shortName: string;
	readonly ein: string;
	/** its mailing address on one line. */
	readonly address: string;
	/** the gift's id in the sponsor's own records, which ties an arriving check to the gift. */
	readonly giftId: string;
	/** the nonprofit's legal name. */
	readonly beneficiary: string;
}

/** who received the gift, as the form asks for it. */
export function sponsorRows(sponsor: MatchSponsor): readonly RecordRow[] {
	return [
		{ label: 'Organization legal name', value: sponsor.legalName },
		{ label: 'EIN', value: sponsor.ein },
		{ label: 'Organization address', value: sponsor.address }
	];
}

/** the paragraph under the rows: which charity to name on the form, and where a match ends up. */
export function sponsorNote(sponsor: MatchSponsor, employer: string): string {
	const { legalName, shortName, beneficiary } = sponsor;
	return (
		`${legalName} is the US 501(c)(3) that received your gift and issued your receipt, then ` +
		`grants it on to ${closed(beneficiary)} Wherever the form asks which charity you gave to, use ` +
		`${shortName}'s details above. That's the record an employer verifies against. A match ` +
		`${employer} sends reaches ${beneficiary} the same way, through ${closed(shortName)}`
	);
}

export const DIRECT_HEADING = 'If your employer sends the match directly';
export const DIRECT_INTRO =
	'Most employers pay through their giving platform, which already holds these details. If yours ' +
	'mails a check instead, this is what they need.';

/** the reference's label, by which the gift page finds the row whose value it sets in mono. */
export const REFERENCE = 'Reference';

/** what an employer mailing the sponsor a check needs. */
export function directRows(
	sponsor: Pick<MatchSponsor, 'legalName' | 'address' | 'giftId'>
): readonly RecordRow[] {
	return [
		{ label: 'Make checks payable to', value: sponsor.legalName },
		{ label: 'Mail to', value: sponsor.address },
		{ label: REFERENCE, value: `Donation ${sponsor.giftId}` }
	];
}

/** a name closing a sentence, whose own last mark may already close it ("Inc.", "Hope Now!"). */
function closed(name: string): string {
	return /[.!?]$/.test(name) ? name : `${name}.`;
}
