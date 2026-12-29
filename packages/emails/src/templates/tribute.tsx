import type { CSSProperties, ReactNode } from 'react';
import { Divider, Heading, Layout, Paragraph, SmallPrint } from '../components/layout';
import type { EmailTemplate } from '../template';
import { box, INK_MUTED, PANEL_BG, RADIUS_PLANE, SPACE_2, SPACE_6, TEXT_SMALL } from '../tokens';
import { midSentence } from './dedication';
import type { Dedication } from './receipt';

// the notice sent to the person a donor asked us to tell about a gift given in someone's honor or
// memory.
//
// pure, the same discipline ./receipt.tsx states: a model in, a subject and a body out, no
// database, no clock, no I/O. whether anybody is told at all is the caller's — it claims
// `donation.tribute_notified_at` before it renders, which is what stops a family being told twice.
//
// `legalName` arrives proven rather than nullable, and the refusal behind it is sharper here than
// on ./uncollected.tsx: this is the one mail this deployment sends to somebody who never gave it
// an address, about somebody they have lost, and an organisation that cannot name itself is
// indistinguishable from a stranger who found the name. a deployment with no registered name saved
// writes no notice, and the words for that gap are the app's.
//
// it carries no amount and no `donation.note`, and neither may be added. the family is told that
// the gift happened and not what it cost — a figure turns a condolence into a statement of account,
// and the donor chose it for the organisation rather than for this reader. `donation.note` is the
// donor's own words to the organisation and was never addressed here. the optional `message` below
// is the separate note addressed to the notified person (`donation.tribute_notify_message`),
// shown verbatim with web and email addresses neutralized against client auto-linkers in HTML.

const WORD_JOINER = '\u2060';

// separate collapse keeps border-radius on the cell intact in non-Word clients while spacing stays 0.
const MESSAGE_TABLE_STYLE: CSSProperties = {
	borderCollapse: 'separate',
	borderSpacing: 0,
	margin: box(0, 0, SPACE_6)
};

const MESSAGE_CELL_STYLE: CSSProperties = {
	backgroundColor: PANEL_BG,
	borderRadius: RADIUS_PLANE,
	padding: SPACE_6
};

const MESSAGE_HEADING_STYLE: CSSProperties = {
	color: INK_MUTED,
	fontSize: TEXT_SMALL,
	margin: box(0, 0, SPACE_2)
};

const MESSAGE_BODY_STYLE: CSSProperties = {
	margin: 0,
	overflowWrap: 'anywhere',
	wordBreak: 'break-word'
};

export interface TributeData {
	/** `org_profile.legal_name`, proven non-blank by the caller. */
	readonly legalName: string;
	/** `donation.tribute_notify_name` — who this is addressed to. */
	readonly notifyName: string;
	/** the donor's display name, or `null` where the gift names nobody to say it was from. */
	readonly donorName: string | null;
	/** what the gift was given for — the value ./receipt.tsx prints on its dedication row. */
	readonly tribute: Dedication;
	/** optional personal message addressed to the notified person (`donation.tribute_notify_message`). */
	readonly message?: string | null;
}

/** the notice, as a subject and a body. */
export function template(data: TributeData): EmailTemplate {
	// one dedication, used by the subject and by the sentence, so the two cannot name the honoree
	// differently on a message somebody reads once and keeps.
	const dedication = `${midSentence(data.tribute.label)} ${data.tribute.honoree}`;
	const subject = oneLine(`A gift was made ${dedication}`);
	const greeting = `Dear ${data.notifyName},`;
	const donor = data.donorName ?? 'the donor';
	const said =
		`A gift ${dedication} was made to ${data.legalName} by ${donor}, ` +
		'who asked that you be told.';
	const message = normalizeMessage(data.message);
	const messageHeading = `A message from ${donor}`;
	const closed = 'There is nothing you need to do.';

	return {
		subject,
		text: [
			subject,
			'',
			greeting,
			'',
			said,
			'',
			...(message === null ? [] : [messageHeading, message, '']),
			closed,
			'',
			'--',
			data.legalName
		].join('\n'),
		node: (
			<Layout title={subject}>
				<Heading>{subject}</Heading>
				<Paragraph>{greeting}</Paragraph>
				<Paragraph>{said}</Paragraph>
				{message === null ? null : (
					<table
						role="presentation"
						width="100%"
						cellPadding="0"
						cellSpacing="0"
						border={0}
						style={MESSAGE_TABLE_STYLE}
					>
						<tbody>
							<tr>
								<td style={MESSAGE_CELL_STYLE}>
									<p style={MESSAGE_HEADING_STYLE}>{messageHeading}</p>
									<p style={MESSAGE_BODY_STYLE}>{renderMessageLines(message)}</p>
								</td>
							</tr>
						</tbody>
					</table>
				)}
				<Paragraph>{closed}</Paragraph>
				<Divider />
				<SmallPrint>{data.legalName}</SmallPrint>
			</Layout>
		)
	};
}

function normalizeMessage(value: string | null | undefined): string | null {
	if (value === null || value === undefined) return null;
	const normalized = value.replace(/\r\n?/g, '\n').trim();
	return normalized === '' ? null : normalized;
}

function renderMessageLines(message: string): ReactNode[] {
	return message.split('\n').flatMap((line, index) => {
		const text = neutralizeLinks(line);
		return index === 0 ? [text] : [<br key={index} />, text];
	});
}

/**
 * break Gmail, Apple Mail, and Outlook auto-linkers without changing the plain-text arm or
 * introducing line-break points inside a URL (U+2060 word joiner forbids breaks, unlike U+200B).
 */
function neutralizeLinks(text: string): string {
	return text
		.replaceAll('://', `:${WORD_JOINER}//`)
		.replace(/(?<=[\p{L}\p{N}])\.(?=[\p{L}]{2,})/gu, `${WORD_JOINER}.`)
		.replace(/(?<=[\p{L}\p{N}._+-])@(?=[\p{L}\p{N}])/gu, `@${WORD_JOINER}`);
}

/**
 * a subject is one header line, and the honoree in it is whatever a caller of /api/v1 sent: a line
 * break there ends the header, and the SMTP transport refuses the message rather than send it
 * (`parseHeaderValue` in packages/app/src/lib/server/email/smtp-config.ts). every run of whitespace
 * folds to one space here, U+0085 included, which `\s` leaves out. only the subject folds: the
 * body's sentence is handed the dedication as it arrived.
 */
function oneLine(value: string): string {
	return value.replace(/[\s\u0085]+/g, ' ').trim();
}
