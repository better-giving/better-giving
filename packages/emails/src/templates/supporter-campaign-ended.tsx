import type { CSSProperties } from 'react';
import { Divider, Heading, Layout, Paragraph, SmallPrint } from '../components/layout';
import { formatDate, formatMoney } from '../format';
import type { EmailTemplate } from '../template';
import { LINK } from '../tokens';
import { MessagePanel, normalizeMessage, oneLine } from './message-panel';

// the notice sent to a supporter when the organisation ends their campaign by hand, with an
// optional message from staff.
//
// pure, the same discipline ./tribute.tsx states: a model in, a subject and a body out, no
// database, no clock, no I/O. the optional message is shown verbatim in text and with web and
// email addresses neutralized against client auto-linkers in HTML.

/** the anchor itself: coloured and undecorated, because a client that keeps neither still opens it. */
const ANCHOR_STYLE: CSSProperties = { color: LINK, textDecorationLine: 'none' };

export interface SupporterCampaignEndedData {
	readonly orgName: string;
	readonly campaignTitle: string;
	readonly endedAt: Date;
	/** IANA time zone for `endedAt`, defaulting to UTC when omitted or null. */
	readonly timeZone?: string | null;
	readonly message?: string | null;
	readonly raisedMinor: number;
	readonly donors: number;
	readonly currency: string;
	/** absolute URL to `/f/<slug>`, or null when the page is hidden or no pinned origin is set. */
	readonly pageUrl: string | null;
}

export function template(data: SupporterCampaignEndedData): EmailTemplate {
	const subject = oneLine(`Your campaign has ended: ${data.campaignTitle}`);
	const message = normalizeMessage(data.message);
	const endedOn = formatDate(data.endedAt, data.timeZone ?? 'UTC');
	const opening =
		message === null
			? `${data.orgName} ended your campaign on ${endedOn}.`
			: `${data.orgName} ended your campaign on ${endedOn} and sent you this message:`;
	const closed = 'Your campaign takes no more gifts and can’t be reopened.';
	const summary = summaryLine(data);

	return {
		subject,
		text: [
			subject,
			'',
			opening,
			'',
			...(message === null ? [] : [message, '']),
			closed,
			'',
			...(summary === null ? [] : [summary, '']),
			...(data.pageUrl === null ? [] : [`View your page: ${data.pageUrl}`, '']),
			'--',
			data.orgName
		].join('\n'),
		node: (
			<Layout title={subject}>
				<Heading>{subject}</Heading>
				<Paragraph>{opening}</Paragraph>
				{message === null ? null : <MessagePanel message={message} />}
				<Paragraph>{closed}</Paragraph>
				{summary === null ? null : <Paragraph>{summary}</Paragraph>}
				{data.pageUrl === null ? null : (
					<Paragraph>
						<a href={data.pageUrl} style={ANCHOR_STYLE} target="_blank" rel="noopener">
							View your page
						</a>
					</Paragraph>
				)}
				<Divider />
				<SmallPrint>{data.orgName}</SmallPrint>
			</Layout>
		)
	};
}

function summaryLine(data: SupporterCampaignEndedData): string | null {
	const linkNote = data.pageUrl === null ? null : 'Anyone with the link can still see it.';
	if (data.donors <= 0) return linkNote;
	const donorWords =
		data.donors === 1 ? '1 donor' : `${data.donors.toLocaleString('en-US')} donors`;
	const raised = `Your page raised ${formatMoney(data.raisedMinor, data.currency)} from ${donorWords} for ${data.orgName}.`;
	return linkNote === null ? raised : `${raised} ${linkNote}`;
}
