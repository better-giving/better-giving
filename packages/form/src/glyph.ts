// the glyphs the card draws, and the donor page's few beside them, each an inline svg in
// `currentColor`, so a glyph takes the ink of the control it stands in and a host's `::part()` colour
// reaches it with the words around it.

const SVG = 'http://www.w3.org/2000/svg';

/**
 * lucide's icons (https://lucide.dev, ISC), by their key here and lucide's name beside it where the two
 * differ: `chevron` (`chevron-down`), `search`, `tick` (`check`), `close` (`x`), `copy`,
 * `alert` (`circle-alert`), `info`, `help` (`circle-help`), `done` (`circle-check`), `trending-up`,
 * `plus`, `minus`, `mail`, `link`, `share` (`share-2`), `play`, `card` (`credit-card`), `bank`
 * (`landmark`), `qcd` (`file-check`), `pencil`, `folder`, `trash-2`, `heart` and `message-square-text`, each drawn in `currentColor` at its source's own
 * stroke. a circle or a rect is written as the path it describes.
 *
 * exported as data as well as through `glyph` below: the deployment's donor page draws its blocks
 * in react, on the server, where there is no document to build a node in, and it takes its marks
 * from this one set rather than drawing its own.
 */
export const GLYPHS = {
	chevron: ['m6 9 6 6 6-6'],
	search: ['m21 21-4.34-4.34', 'M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0'],
	tick: ['M20 6 9 17l-5-5'],
	'trash-2': [
		'M10 11v6',
		'M14 11v6',
		'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6',
		'M3 6h18',
		'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'
	],
	'message-square-text': [
		'M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z',
		'M7 11h10',
		'M7 15h6',
		'M7 7h8'
	],
	heart: [
		'M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5'
	],
	folder: [
		'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'
	],
	close: ['M18 6 6 18', 'm6 6 12 12'],
	copy: [
		'M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z',
		'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'
	],
	alert: ['M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0', 'M12 8v4', 'M12 16h.01'],
	// the info-tone notice's mark, as the registry's notice card names it (notice-card-css.usage.md).
	info: ['M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0', 'M12 16v-4', 'M12 8h.01'],
	// the question the mark on the network row answers, which is not the danger mark: the caution it
	// opens is there to be read, and the danger mark on a row nothing has gone wrong on reads as a
	// failure already on the card.
	help: [
		'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0',
		'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3',
		'M12 17h.01'
	],
	// the thank-you's employer ask, sent.
	done: ['M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0', 'm9 12 2 2 4-4'],
	// a stock's row in the unit list (../unit-panel.ts), which has no logo of its own.
	'trending-up': ['M16 7h6v6', 'm22 7-8.5 8.5-5-5L2 17'],
	plus: ['M5 12h14', 'M12 5v14'],
	minus: ['M5 12h14'],
	// the next four are the donor page's (the share button and its dialog, and the video's press); the
	// card draws none of them.
	mail: [
		'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
		'm22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7'
	],
	link: [
		'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71',
		'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'
	],
	share: [
		'M15 5a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
		'M3 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
		'M15 19a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
		'M8.59 13.51 15.42 17.49',
		'M15.41 6.51 8.59 10.49'
	],
	play: ['M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z'],
	// the next three stand for the payment methods that have no brand (./method-marks.ts).
	card: ['M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M2 10h20'],
	bank: ['M3 22h18', 'M6 18v-7', 'M10 18v-7', 'M14 18v-7', 'M18 18v-7', 'M12 2 20 7H4z'],
	qcd: [
		'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z',
		'M14 2v4a2 2 0 0 0 2 2h4',
		'm9 15 2 2 4-4'
	],
	// the contribution's custom chip (`buildContributionChips` in ./views.ts).
	pencil: [
		'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z',
		'm15 5 4 4'
	]
} as const;

export type GlyphName = keyof typeof GLYPHS;

export function glyph(doc: Document, name: GlyphName, className: string): SVGElement {
	const svg = doc.createElementNS(SVG, 'svg');
	svg.setAttribute('class', className);
	svg.setAttribute('viewBox', '0 0 24 24');
	svg.setAttribute('fill', 'none');
	svg.setAttribute('stroke', 'currentColor');
	svg.setAttribute('stroke-width', '2');
	svg.setAttribute('stroke-linecap', 'round');
	svg.setAttribute('stroke-linejoin', 'round');
	svg.setAttribute('aria-hidden', 'true');
	svg.setAttribute('focusable', 'false');
	for (const d of GLYPHS[name]) {
		const path = doc.createElementNS(SVG, 'path');
		path.setAttribute('d', d);
		svg.appendChild(path);
	}
	return svg;
}
