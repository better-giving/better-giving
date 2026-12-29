import { GLYPHS as FORM_GLYPHS } from '@better-giving/form/glyph';

// the marks the supporter's screens draw, beside words that name what each means, so every one is
// out of the accessibility tree. the donor page takes its marks from the form's set
// (packages/form/src/glyph.ts) and so do these where that set has the mark; the rest are lucide's
// `trash-2`, `image-up`, `crop` and `triangle-alert` (https://lucide.dev, ISC), which the form's set
// does not carry: that set is the element's public contract, and widening it is not this screen's
// call.

const OWN_GLYPHS = {
	trash: [
		'M10 11v6',
		'M14 11v6',
		'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6',
		'M3 6h18',
		'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'
	],
	'image-up': [
		'M10.3 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10l-3.1-3.1a2 2 0 0 0-2.814.014L6 21',
		'm14 19.5 3-3 3 3',
		'M17 22v-5.5',
		'M7 9a2 2 0 1 0 4 0a2 2 0 1 0 -4 0'
	],
	crop: ['M6 2v14a2 2 0 0 0 2 2h14', 'M18 22V8a2 2 0 0 0-2-2H2'],
	warning: [
		'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3',
		'M12 9v4',
		'M12 17h.01'
	]
} as const;

const GLYPHS = { ...FORM_GLYPHS, ...OWN_GLYPHS };

export type MarkName = keyof typeof GLYPHS;

/** sized by ./area.css on a donor-dressed screen, and 16px in the dashboard, which has no such rule. */
export function Mark({ name }: { readonly name: MarkName }) {
	return (
		<svg
			className="sa-mark"
			width="16"
			height="16"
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
