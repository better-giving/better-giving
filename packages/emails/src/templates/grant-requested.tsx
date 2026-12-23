import { Divider, Heading, Layout, Paragraph, SmallPrint } from '../components/layout';
import { formatMoney } from '../format';
import type { EmailTemplate } from '../template';
import { dedicationSentence, NOT_A_TAX_RECEIPT } from './grant';
import type { Dedication } from './receipt';
import { greetingFor } from './greeting';

// the donor's "your fund has the request", sent when they finish in their fund's window and the
// grant is created.
//
// pure, the same discipline ./receipt.tsx states: a model in, a subject and a body out, no
// database, no clock, no I/O. when it is sent, and that it is sent once, is the caller's.
//
// `legalName` arrives proven rather than nullable, for ./uncollected.tsx's reason: a donor cannot
// be told where their gift is going by somebody they cannot identify.
//
// it is not a receipt and says so. the fund has not paid anything yet, and when it does the gift
// was already deducted the day the donor funded their account — ./grant.ts argues the sentence.
// it carries no link and no date the fund will pay by: the timing is the fund's, and "usually
// within a few weeks" is the most this deployment can truthfully say.
//
// a sponsored gift is a grant to the fiscal sponsor, recommended for the organisation: the fund
// pays the sponsor, under its EIN, and the sponsor decides the grant on. the mail says so, because
// it is what a donor keeps of whom their fund pays (the form says it once, in `processingBody` in
// packages/form/src/views.ts), and a fund's portal that reads the sponsor's name beside a mail that
// reads the organisation's invites a grant sent to the wrong one.

export interface GrantRequestedData {
	/** `org_profile.legal_name`, proven non-blank by the caller. */
	readonly legalName: string;
	/** who to address it to. `null` prints a neutral greeting rather than "Dear null". */
	readonly donorName: string | null;
	/** minor units — the gift the fund was asked to grant. */
	readonly amountMinor: number;
	/** ISO-4217, uppercase, as `payment.currency` holds it. */
	readonly currency: string;
	/** who the gift was given in honor or in memory of, or `null` where it was given for nobody. */
	readonly dedication: Dedication | null;
	/** the fiscal sponsor the fund pays, or `null` where the organisation takes the grant itself. */
	readonly sponsor: GrantSponsor | null;
}

/** the fiscal sponsor a sponsored grant is paid to: its legal name and EIN. */
export interface GrantSponsor {
	readonly legalName: string;
	readonly ein: string;
}

/** the notice, as a subject and a body. */
export function template(data: GrantRequestedData): EmailTemplate {
	const amount = formatMoney(data.amountMinor, data.currency);
	const org = data.legalName;
	const sponsor = data.sponsor;
	const subject =
		sponsor === null
			? `Your grant request to ${org} is on its way`
			: `Your grant request to ${sponsor.legalName} for ${org} is on its way`;
	const greeting = greetingFor(data.donorName);
	const said = [
		sponsor === null
			? `Your donor-advised fund has your request to give ${amount} to ${org}.`
			: `Your donor-advised fund has your request to give ${amount} to ${sponsor.legalName}, recommended for ${org}.`,
		dedicationSentence(data.dedication)
	]
		.filter((sentence) => sentence !== null)
		.join(' ');
	const next =
		sponsor === null
			? `Your fund pays ${org} directly, usually within a few weeks. ` +
				'There is nothing more you need to do.'
			: `Your fund pays ${sponsor.legalName} (EIN ${sponsor.ein}), usually within a few weeks. ` +
				`${sponsor.legalName}’s Terms of Service give it the final decision on grants to ${org}. ` +
				'There is nothing more you need to do.';

	return {
		subject,
		node: (
			<Layout title={subject}>
				<Heading>{subject}</Heading>
				<Paragraph>{greeting}</Paragraph>
				<Paragraph>{said}</Paragraph>
				<Paragraph>{next}</Paragraph>
				<Paragraph>{NOT_A_TAX_RECEIPT}</Paragraph>
				<Divider />
				<SmallPrint>{sponsor === null ? org : sponsor.legalName}</SmallPrint>
			</Layout>
		)
	};
}
