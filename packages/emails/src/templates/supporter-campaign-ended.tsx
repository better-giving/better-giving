import type { CSSProperties } from 'react';
import { Divider, Heading, Layout, Paragraph, SmallPrint } from '../components/layout';
import { formatDate, formatMoney } from '../format';
import type { EmailTemplate } from '../template';
import { LINK } from '../tokens';
import { MessagePanel, normalizeMessage, oneLine } from './message-panel';

// the notice sent to a supporter when the organisation ends their campaign by hand, with an
// optional message from staff.
//
// as in ./tribute.tsx, the caller supplies the data and time. both versions trim the message
// and normalize line endings. only the HTML breaks up addresses to prevent automatic links.

const NOTICE_STYLE: CSSProperties = { overflowWrap: 'anywhere', wordBreak: 'break-word' };
const ANCHOR_STYLE: CSSProperties = { color: LINK, textDecorationLine: 'none' };

export interface SupporterCampaignEndedData {
	readonly orgName: string;
	readonly campaignTitle: string;
	readonly endedAt: Date;
	/** IANA time zone for `endedAt`. without one the email names no date, since the day could be wrong. */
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
	const ended =
		data.timeZone == null
			? `Your campaign was ended by ${data.orgName}`
			: `On ${formatDate(data.endedAt, data.timeZone)}, ${data.orgName} ended your campaign`;
	const withMessage =
		data.timeZone == null ? ', with this message:' : ' and sent you this message:';
	const opening = message === null ? `${ended}.` : `${ended}${withMessage}`;
	const closed = 'Your campaign takes no more gifts and can’t be reopened.';
	const summary = summaryLine(data);
	const linkNote = 'Anyone with the link can still see it.';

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
			...(data.pageUrl === null ? [] : [linkNote, `View your page: ${data.pageUrl}`, '']),
			'--',
			data.orgName
		].join('\n'),
		node: (
			<Layout title={subject}>
				<div style={NOTICE_STYLE}>
					<Heading>{subject}</Heading>
					<Paragraph>{opening}</Paragraph>
					{message === null ? null : <MessagePanel message={message} />}
					<Paragraph>{closed}</Paragraph>
					{summary === null ? null : <Paragraph>{summary}</Paragraph>}
					{data.pageUrl === null ? null : (
						<Paragraph>
							{linkNote}
							<br />
							<a href={data.pageUrl} style={ANCHOR_STYLE} target="_blank" rel="noopener">
								View your page
							</a>
						</Paragraph>
					)}
					<Divider />
					<SmallPrint>{data.orgName}</SmallPrint>
				</div>
			</Layout>
		)
	};
}

function summaryLine(data: SupporterCampaignEndedData): string | null {
	if (data.donors <= 0) return null;
	const donorWords =
		data.donors === 1 ? '1 donor' : `${data.donors.toLocaleString('en-US')} donors`;
	return `Your page raised ${formatMoney(data.raisedMinor, data.currency)} from ${donorWords}.`;
}
