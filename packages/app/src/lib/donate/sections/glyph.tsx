import { GLYPHS, type GlyphName } from '@better-giving/form/glyph';

// a mark from the donation form's own set, drawn as react so the server render carries it. what it
// means is named by the control it stands in, by the words beside it or the control's own label,
// so it is hidden from a screen reader.

export function Glyph({
	name,
	className
}: {
	readonly name: GlyphName;
	/** the rule that sizes it, where the control it stands in does not. */
	readonly className?: string | undefined;
}) {
	return (
		<svg
			className={className}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			focusable="false"
		>
			{GLYPHS[name].map((d) => (
				<path key={d} d={d} />
			))}
		</svg>
	);
}
