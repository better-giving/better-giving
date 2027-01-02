import { Divider, Heading, Layout, Paragraph, SmallPrint } from '../components/layout';
import { formatDate, formatMoney } from '../format';
import type { EmailTemplate } from '../template';
import { LINK } from '../tokens';
import { MessagePanel, neutralizeLinks, normalizeMessage, oneLine } from './message-panel';

type Letter = { orgName: string; url: string | null };
type Campaign = Letter & { title: string; name: string };
type Request = Campaign & {
	goalMinor: number | null;
	smart: boolean;
	currency: string;
	endsAt: Date | null;
	endsZone: string | null;
};
type Decision = Campaign & {
	approved: boolean;
	/** whether visitors can open the page once approved: the organisation can take gifts online. */
	opens: boolean;
	message: string | null;
	remaining: number;
};

function letter(
	data: Letter,
	subject: string,
	heading: string,
	opening: string,
	body: string[],
	footer: string,
	message?: string | null,
	after?: string
): EmailTemplate {
	return {
		subject: oneLine(subject),
		node: (
			<Layout title={oneLine(subject)}>
				<div style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
					<Heading>{heading}</Heading>
					<Paragraph>{opening}</Paragraph>
					{message ? <MessagePanel message={message} /> : null}
					{body.map((line) => (
						<Paragraph key={line}>{line}</Paragraph>
					))}
					{data.url ? (
						<Paragraph>
							<a
								href={data.url}
								style={{ color: LINK, textDecorationLine: 'none', wordBreak: 'break-all' }}
								target="_blank"
								rel="noopener"
							>
								{data.url}
							</a>
						</Paragraph>
					) : null}
					{after ? <Paragraph>{after}</Paragraph> : null}
					<Divider />
					<SmallPrint>{footer}</SmallPrint>
				</div>
			</Layout>
		)
	};
}

export function request(data: Request) {
	const heading = 'New supporter campaign to review';
	const goal = data.smart
		? 'Smart'
		: data.goalMinor === null
			? null
			: formatMoney(data.goalMinor, data.currency);
	return letter(
		data,
		`${heading}: ${data.title}`,
		heading,
		// a stranger wrote both, so the HTML body gives a mail client no address to draw as a link.
		'Submitted by ' +
			neutralizeLinks(data.name) +
			' for ' +
			data.orgName +
			': ' +
			neutralizeLinks(data.title) +
			'.',
		[
			...(goal ? [`Goal: ${goal}`] : []),
			...(data.endsAt ? [`End date: ${formatDate(data.endsAt, data.endsZone ?? 'UTC')}`] : []),
			'It stays hidden and takes no gifts unless a team member approves it.'
		],
		`You received this email because you manage campaigns on ${data.orgName}.`
	);
}

export function summary(data: Letter & { total: number }) {
	const { total, orgName } = data;
	const subject = `${total} supporter campaign${total === 1 ? '' : 's'} waiting for review`;
	return letter(
		data,
		subject,
		subject,
		`${orgName} has ${total === 1 ? '1 new campaign' : `${total} new campaigns`} to review.`,
		['New campaigns stay hidden unless approved.'],
		'At most one summary email is sent per day while requests are waiting.'
	);
}

export function decision(data: Decision) {
	const { approved, opens, remaining, orgName, title } = data;
	const subject =
		(approved
			? `Your campaign ${opens ? 'is live' : 'was approved'}`
			: 'Your campaign was declined') +
		': ' +
		title;
	const message = normalizeMessage(data.message);
	const greeting = `Hi ${data.name.trim().split(/\s+/)[0]}, `;
	const opening = approved
		? greeting +
			orgName +
			' approved your campaign. ' +
			(opens ? 'Donors can give now.' : `Your page opens once ${orgName} can take gifts online.`)
		: `${greeting + orgName} declined your campaign${message ? ' and sent you this message:' : '.'}`;
	const next =
		remaining === 1 ? 'You have 1 submission left.' : `You have ${remaining} submissions left.`;
	return letter(
		data,
		subject,
		subject,
		opening,
		approved
			? data.url
				? ['Share your page:']
				: []
			: [
					'Your page is still hidden.',
					...(remaining ? [`Edit your page and resubmit it for approval. ${next}`] : [])
				],
		orgName,
		message,
		approved
			? opens
				? 'You can edit your page while it’s live, and changes show right away.'
				: 'You can still edit your page before it opens.'
			: undefined
	);
}
