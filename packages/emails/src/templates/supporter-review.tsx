import { Divider, Heading, Layout, Paragraph, SmallPrint } from '../components/layout';
import { formatDate, formatMoney } from '../format';
import type { EmailTemplate } from '../template';
import { LINK } from '../tokens';
import { MessagePanel, neutralizeLinks, normalizeMessage, oneLine } from './message-panel';

type Letter = { orgName: string; url: string | null };
type Campaign = Letter & { title: string; name: string; edit: boolean };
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
	const heading = data.edit
		? 'Supporter campaign changes to review'
		: 'New supporter campaign to review';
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
		neutralizeLinks(data.name) +
			' sent ' +
			(data.edit ? 'changes to a campaign' : 'a campaign page') +
			' for ' +
			data.orgName +
			': ' +
			neutralizeLinks(data.title) +
			'.',
		[
			...(goal ? [`Goal: ${goal}`] : []),
			...(data.endsAt ? [`End date: ${formatDate(data.endsAt, data.endsZone ?? 'UTC')}`] : []),
			data.edit
				? 'The approved version stays the same unless a team member approves these changes.'
				: 'It stays hidden and takes no gifts until a team member approves it.'
		],
		`You received this email because you manage campaigns on ${data.orgName}.`
	);
}

export function summary(data: Letter & { total: number; changes: number }) {
	const { total, changes, orgName } = data;
	const fresh = total - changes;
	const parts = [
		fresh === 0 ? null : fresh === 1 ? '1 new campaign' : `${fresh} new campaigns`,
		changes === 0 ? null : changes === 1 ? '1 set of changes' : `${changes} sets of changes`
	].filter((part) => part !== null);
	const subject = `${total} supporter campaign${total === 1 ? '' : 's'} waiting for review`;
	return letter(
		data,
		subject,
		subject,
		`${orgName} has ${parts.join(' and ')} to review.`,
		[
			'New campaigns stay hidden until approved. Approved campaigns stay the same unless you approve their changes.'
		],
		'At most one summary email is sent per day while requests are waiting.'
	);
}

export function decision(data: Decision) {
	const { approved, edit, opens, remaining, orgName, title } = data;
	const subject =
		(approved
			? edit
				? `Your campaign changes ${opens ? 'are live' : 'were approved'}`
				: `Your campaign ${opens ? 'is live' : 'was approved'}`
			: edit
				? 'Your campaign changes were declined'
				: 'Your campaign was declined') +
		': ' +
		title;
	const message = normalizeMessage(data.message);
	const what = edit ? 'your changes' : 'your campaign';
	const greeting = `Hi ${data.name.trim().split(/\s+/)[0]}, `;
	const opening = approved
		? greeting +
			orgName +
			' approved ' +
			what +
			'. ' +
			(opens
				? edit
					? 'Donors can see your changes now.'
					: 'Donors can give now.'
				: `Your page opens once ${orgName} can take gifts online.`)
		: `${greeting + orgName} declined ${what}${message ? ' and sent you this message:' : '.'}`;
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
					edit ? 'Your page hasn’t changed.' : 'Your page is still hidden.',
					...(remaining ? [`Edit your page and resubmit it for approval. ${next}`] : [])
				],
		orgName,
		message,
		approved && remaining
			? `You can still edit your page. Changes appear once ${orgName} approves them.`
			: undefined
	);
}
