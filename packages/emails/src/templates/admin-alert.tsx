import type { CSSProperties, ReactNode } from 'react';
import {
	BANNER_BG,
	box,
	FONT_MONO,
	INK_MUTED,
	LH_CODE,
	RADIUS,
	SPACE_4,
	SPACE_6,
	TEXT_CODE
} from '../tokens';
import { Divider, Heading, Layout, Paragraph, SmallPrint } from '../components/layout';
import { Literal } from '../components/literal';
import type { EmailTemplate } from '../template';

// operational mail to the people who run this deployment — a webhook that stopped arriving, a send
// that failed, and a gift that reached the books.
//
// the last of those is not a fault, and the shape holds for it because nothing here assumes
// one: `action` is nullable, and the message that reports good news passes null rather than
// inventing something for the reader to do. what makes it the same template as the others is the
// audience — it goes where they go, in the same voice, and a second template would be a second set
// of rules about both.
//
// pure, the same as the receipt: a model in, a subject and a body out, no database and no clock.
//
// it never refuses to render, and that asymmetry with the receipt is the point of the file.
// a receipt refuses when `org_profile` is incomplete because it is a document a donor files
// with a tax authority. this one is a message to an operator who may not have filled that form in
// yet, so a version of it that could refuse for want of an organisation's legal name would be
// unable to report the very state it exists to report. it prints what it was given.
//
// it goes to every joined member; the From address is `MAIL_FROM`, a deploy-time var, because
// it is authorised by the same third party that issued the SMTP credential.

/** one labelled value — a donation id, an event id, an HTTP status. */
export interface AlertFact {
	readonly label: string;
	readonly value: string;
}

export interface AdminAlertData {
	/** one line, and also the subject. write it as the thing that happened. */
	readonly headline: string;
	/** a short paragraph a person reads: what happened, and what it means for the books. */
	readonly body: string;
	/**
	 * the machine-readable half, pass `[]` for none. required rather than optional, so that
	 * "there is nothing to show" is something a caller said instead of something it forgot.
	 */
	readonly facts: readonly AlertFact[];
	/**
	 * what to do about it, or `null` when there is nothing to do. a command or an address between
	 * backticks is set as a literal (../components/literal.tsx), and the backticks are not printed.
	 */
	readonly action: string | null;
}

/**
 * an operational alert.
 *
 * the subject is the headline verbatim — no `[Donations]` prefix. the From address already
 * identifies the deployment, and a bracketed prefix is the first thing a spam filter scores
 * and the first thing a person stops reading.
 */
export function template(data: AdminAlertData): EmailTemplate {
	return {
		subject: data.headline,
		node: (
			<Layout title={data.headline}>
				<Heading>{data.headline}</Heading>
				<Paragraph>{data.body}</Paragraph>
				{data.facts.length === 0 ? null : <Facts facts={data.facts} emphasised={[]} />}
				{data.action === null ? null : (
					<p style={ACTION_STYLE}>
						<strong>What to do:</strong> {literalsSet(data.action)}
					</p>
				)}
				<Divider />
				<SmallPrint>{FOOTER}</SmallPrint>
			</Layout>
		)
	};
}

/**
 * a part between a pair of backticks. the first of the pair starts the text or follows a space, so a
 * backtick inside a word somebody typed is printed as typed.
 */
const LITERAL = /(?<!\S)`([^`]+)`/g;

/** the text with each literal in it set as one, without its backticks. */
function literalsSet(text: string): ReactNode[] {
	return text.split(LITERAL).map((part, index) =>
		index % 2 === 1 ? (
			<Literal key={`${index}`} onTint>
				{part}
			</Literal>
		) : (
			part
		)
	);
}

/** why it arrived, said on every message: a member is reading it in their own inbox. */
export const FOOTER = 'Sent by your donations app to every member.';

/**
 * the machine-readable half, `label: value` in both arms. a value is set in monospace so an id can be
 * read character by character and compared against the one on a dashboard, and its label is not, so
 * neither reads as part of the other.
 *
 * a paragraph per fact, so a value that wraps stays apart from the fact under it, and not a list: a
 * `<ul>` would add a bullet to a value somebody is about to copy.
 */
export function Facts({
	facts,
	emphasised
}: {
	readonly facts: readonly AlertFact[];
	/** the labels whose values are set in bold. */
	readonly emphasised: readonly string[];
}) {
	return facts.map(({ label, value }, index) => {
		// a command quoted in a value needs no backticks: the whole value is already in the code face.
		const shown = value.replace(LITERAL, '$1');
		return (
			<p
				key={`${label}: ${value}`}
				style={index === facts.length - 1 ? LAST_FACT_STYLE : FACT_STYLE}
			>
				<span style={FACT_LABEL_STYLE}>{label}:</span>{' '}
				<code style={FACT_VALUE_STYLE}>
					{emphasised.includes(label) ? <strong>{shown}</strong> : shown}
				</code>
			</p>
		);
	});
}

const FACT_STYLE: CSSProperties = {
	margin: box(0, 0, SPACE_4),
	fontSize: TEXT_CODE,
	lineHeight: LH_CODE
};
const LAST_FACT_STYLE: CSSProperties = { ...FACT_STYLE, margin: box(0, 0, SPACE_6) };
const FACT_LABEL_STYLE: CSSProperties = { color: INK_MUTED };
/* on a `<code>`, which ../components/layout.tsx keeps in monospace in Outlook for Windows. a value
   with no space in it breaks inside the line rather than widening the mail past a phone. */
const FACT_VALUE_STYLE: CSSProperties = {
	fontFamily: FONT_MONO,
	fontSize: TEXT_CODE,
	overflowWrap: 'anywhere',
	wordBreak: 'break-word'
};

/** the one instruction on the page, set apart as `.adm-banner` sets a note: by its tint, no edge. */
const ACTION_STYLE: CSSProperties = {
	margin: box(0, 0, SPACE_6),
	padding: SPACE_6,
	background: BANNER_BG,
	borderRadius: RADIUS
};
