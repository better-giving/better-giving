import type { CSSProperties, ReactNode } from 'react';
import { box, CODE_BG, CODE_INK, FONT_MONO, PLANE_BG, RADIUS, SPACE_1, TEXT_CODE } from '../tokens';

/**
 * a word a reader copies or types as it stands (a host, a path, a command) inside a sentence or on a
 * line of its own. set in the code face on a tint, never in quote marks, as an operator screen sets
 * one (`.adm-code` in packages/operator/src/styles/base.css).
 */
export function Literal({
	children,
	onTint = false
}: {
	readonly children: ReactNode;
	/** set on a tinted block, whose ground is the code ground's own colour: takes the plane's instead. */
	readonly onTint?: boolean;
}) {
	return <code style={onTint ? ON_TINT_STYLE : LITERAL_STYLE}>{children}</code>;
}

/** `.adm-code`'s treatment, converted: the code face and ground, the system's corner. */
const LITERAL_STYLE: CSSProperties = {
	fontFamily: FONT_MONO,
	fontSize: TEXT_CODE,
	background: CODE_BG,
	color: CODE_INK,
	borderRadius: RADIUS,
	padding: box(SPACE_1, 0),
	overflowWrap: 'anywhere',
	wordBreak: 'break-word'
};
const ON_TINT_STYLE: CSSProperties = { ...LITERAL_STYLE, background: PLANE_BG };
