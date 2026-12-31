import type { CSSProperties, ReactNode } from 'react';
import { box, INK_MUTED, PANEL_BG, RADIUS_PLANE, SPACE_2, SPACE_6, TEXT_SMALL } from '../tokens';

/**
 * splits a web address so a mail client draws no link of its own over it. ../render.ts takes it out
 * of a text arm, where an address copied with it inside would not open.
 */
export const WORD_JOINER = '\u2060';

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

export interface MessagePanelProps {
	readonly heading?: string;
	readonly message: string;
}

export function MessagePanel({ heading, message }: MessagePanelProps) {
	return (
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
						{heading === undefined ? null : <p style={MESSAGE_HEADING_STYLE}>{heading}</p>}
						<p style={MESSAGE_BODY_STYLE}>{renderMessageLines(message)}</p>
					</td>
				</tr>
			</tbody>
		</table>
	);
}

export function normalizeMessage(value: string | null | undefined): string | null {
	if (value === null || value === undefined) return null;
	const normalized = value.replace(/\r\n?/g, '\n').trim();
	return normalized === '' ? null : normalized;
}

export function renderMessageLines(message: string): ReactNode[] {
	return message.split('\n').flatMap((line, index) => {
		const text = neutralizeLinks(line);
		return index === 0 ? [text] : [<br key={index} />, text];
	});
}

/**
 * break Gmail, Apple Mail, and Outlook auto-linkers without changing the plain-text arm or
 * introducing line-break points inside a URL (U+2060 word joiner forbids breaks, unlike U+200B).
 */
export function neutralizeLinks(text: string): string {
	return text
		.replaceAll('://', `:${WORD_JOINER}//`)
		.replace(/(?<=[\p{L}\p{N}])\.(?=[\p{L}]{2,})/gu, `${WORD_JOINER}.`)
		.replace(/(?<=[\p{L}\p{N}._+-])@(?=[\p{L}\p{N}])/gu, `@${WORD_JOINER}`);
}

/**
 * `parseHeaderValue` in packages/app/src/lib/server/email/smtp-config.ts rejects line breaks.
 * fold whitespace in the subject only, including U+0085, which `\s` misses. the dedication
 * in the body of ./tribute.tsx keeps the honoree's name as supplied.
 */
export function oneLine(value: string): string {
	return value.replace(/[\s\u0085]+/g, ' ').trim();
}
