import type { CSSProperties, ReactNode } from 'react';
import {
	box,
	CODE_BG,
	CODE_INK,
	FONT_MONO,
	LINK,
	RADIUS,
	SPACE_1,
	SPACE_6,
	TEXT_CODE
} from '../tokens';
import { Divider, Heading, Layout, Paragraph, SmallPrint } from '../components/layout';
import type { EmailTemplate } from '../template';
import { FOOTER } from './admin-alert';

// the mail that tells every joined member a webhook destination was paused.
//
// sent once per pause, to the same people as ./admin-alert.tsx and in the same voice. only whoever
// set up the site can open the destination's page (`STAFF_USER_ID`, AGENTS.md → Boundaries), so the
// mail tells anyone else to forward it.
//
// the destination is named by its host alone. the path or query of a webhook address can hold a
// secret, as Slack's does
// (https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/), and no member can
// open the page that shows the whole address. the host is set in the code face on a tint, never in
// quote marks, as an operator screen sets a literal off inside a sentence (`.adm-code` in
// packages/operator/src/styles/base.css).
// "destination" is the one word for it, in this mail as on every screen.
//
// pure, the same as the alert: a model in, a subject and a body out. the address of the
// destination's own page, where it is resumed, is handed in as a path and the origin it sits on,
// because only the sender knows whether this deployment's own address is known at all — a
// background run has no request to read it off. with no origin the page is named by its path,
// since a relative href is broken in every inbox.

export type PauseCause =
	| { readonly reason: 'failing'; readonly days: number }
	| { readonly reason: 'gone' };

export interface DestinationPausedData {
	/** the destination's address as stored, a parsed https URL. the mail prints only its host. */
	readonly url: string;
	/** why it was paused; `days` is how long every delivery to it failed first. */
	readonly cause: PauseCause;
	/** the destination's own dashboard page, where it is resumed, as a path on this deployment. */
	readonly destinationPath: string;
	/** where this deployment answers, or null where nothing states it. */
	readonly origin: string | null;
}

const SUBJECT = 'A webhook destination was paused';

/** a paused destination: which one, why, that nothing is lost, and how to resume it. */
export function template(data: DestinationPausedData): EmailTemplate {
	return {
		subject: SUBJECT,
		node: (
			<Layout title={SUBJECT}>
				<Heading>{SUBJECT}</Heading>
				<Paragraph>
					{why(data.cause, <code style={CODE_STYLE}>{new URL(data.url).host}</code>)}
				</Paragraph>
				<Paragraph>
					While it is paused nothing is sent to it. New events for it are held, not lost.
				</Paragraph>
				<Paragraph>
					Once it is working again, resume it from the destination’s page on your dashboard.
					Resuming it sends everything that was held, then carries on as before.
				</Paragraph>
				{data.origin === null ? (
					<Paragraph>
						That page is under Integrations, then Webhooks, at{' '}
						<code style={CODE_STYLE}>{data.destinationPath}</code> on your dashboard.
					</Paragraph>
				) : (
					<DestinationLink href={`${data.origin}${data.destinationPath}`} />
				)}
				<Paragraph>
					Only whoever set up this site can open that page, so if you can’t see it, forward this
					email to them.
				</Paragraph>
				<Divider />
				<SmallPrint>{FOOTER}</SmallPrint>
			</Layout>
		)
	};
}

function why(cause: PauseCause, destination: ReactNode): ReactNode {
	return cause.reason === 'failing' ? (
		<>
			Every delivery to the destination {destination}
			{` has failed for ${cause.days} days, so it has been paused.`}
		</>
	) : (
		<>The destination {destination} answered that it no longer exists, so it has been paused.</>
	);
}

/** the address as its own text, as ./invitation.tsx prints its link, for the same reasons. */
function DestinationLink({ href }: { readonly href: string }) {
	return (
		<p style={LINK_STYLE}>
			<a href={href} style={ANCHOR_STYLE} target="_blank" rel="noopener">
				{href}
			</a>
		</p>
	);
}

/** `.adm-code`'s treatment, converted: the code face and ground, the system's corner. */
const CODE_STYLE: CSSProperties = {
	fontFamily: FONT_MONO,
	fontSize: TEXT_CODE,
	background: CODE_BG,
	color: CODE_INK,
	borderRadius: RADIUS,
	padding: box(SPACE_1, 0),
	overflowWrap: 'anywhere',
	wordBreak: 'break-word'
};

const LINK_STYLE: CSSProperties = { margin: box(0, 0, SPACE_6), wordBreak: 'break-all' };

const ANCHOR_STYLE: CSSProperties = { color: LINK, textDecorationLine: 'none' };
