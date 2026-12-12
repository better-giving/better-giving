// the glyphs the card draws, and the donor page's few beside them, each an inline svg in
// `currentColor`, so a glyph takes the ink of the control it stands in and a host's `::part()` colour
// reaches it with the words around it.

import {
	OFFICIAL_MARKS,
	type MarkNode,
	type OfficialMark,
	type OfficialMarkName
} from './official-marks';

const SVG = 'http://www.w3.org/2000/svg';

/**
 * lucide's icons (https://lucide.dev, ISC), by their key here and lucide's name beside it where the two
 * differ:`chevron` (`chevron-down`), `search`, `tick` (`check`), `copy`, `alert` (`circle-alert`),
 * `info`, `help` (`circle-help`), `done` (`circle-check`), `trending-up`, `arrow-right`, `mail`, `link`, `play` and `pencil`, each
 * drawn in `currentColor` at its source's own stroke. a circle or a rect is written as the path it describes.
 *
 * exported as data as well as through `glyph` below: the deployment's donor page draws its blocks
 * in react, on the server, where there is no document to build a node in, and it takes its marks
 * from this one set rather than drawing its own.
 */
export const GLYPHS = {
	chevron: ['m6 9 6 6 6-6'],
	search: ['m21 21-4.34-4.34', 'M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0'],
	tick: ['M20 6 9 17l-5-5'],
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
	// the last four are the donor page's (the share buttons, the ended campaign's link and the video's
	// press); the card draws none of them.
	'arrow-right': ['M5 12h14', 'm12 5 7 7-7 7'],
	mail: [
		'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
		'm22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7'
	],
	link: [
		'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71',
		'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'
	],
	play: ['M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z'],
	// the next four stand in the payment methods' discs inside the amount step's Continue
	// (`methodMarks` in ./views.ts), lucide's `credit-card`, `landmark`, `heart` and `file-check`.
	card: ['M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M2 10h20'],
	bank: ['M3 22h18', 'M6 18v-7', 'M10 18v-7', 'M14 18v-7', 'M18 18v-7', 'M12 2 20 7H4z'],
	fund: [
		'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7z'
	],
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

/**
 * the two marks drawn as a brand's own symbol rather than a stroke: filled, in `currentColor`, on
 * the same 24px box. drawn here as plain shapes — a V and a P — and not copied from any brand's
 * artwork. Apple Pay and Google Pay are the official marks instead (`officialMark` below).
 */
export const FILLED_MARKS = {
	venmo: [
		'M19.500 3.500c.6 1 .9 2 .9 3.300 0 4.100-3.500 9.400-6.300 13.200H7.700L5 4.200l5.800-.5 1.400 11.300c1.300-2.100 2.900-5.400 2.900-7.700 0-1.200-.2-2.100-.6-2.800z'
	],
	paypal: [
		'M7 3h6.500c3 0 5 1.600 4.500 4.600-.5 3.200-2.800 4.900-5.800 4.900H9.700l-.9 5.500H5.200zM9.300 6.600 8.600 10.900h2.300c1.500 0 2.600-.8 2.800-2.300.2-1.300-.6-2-2-2z'
	]
} as const;

export type FilledMarkName = keyof typeof FILLED_MARKS;

export function filledMark(doc: Document, name: FilledMarkName, className: string): SVGElement {
	const svg = doc.createElementNS(SVG, 'svg');
	svg.setAttribute('class', className);
	svg.setAttribute('viewBox', '0 0 24 24');
	svg.setAttribute('fill', 'currentColor');
	svg.setAttribute('aria-hidden', 'true');
	svg.setAttribute('focusable', 'false');
	for (const d of FILLED_MARKS[name]) {
		const path = doc.createElementNS(SVG, 'path');
		path.setAttribute('d', d);
		path.setAttribute('fill-rule', 'evenodd');
		svg.appendChild(path);
	}
	return svg;
}

function markNode(doc: Document, node: MarkNode): SVGElement {
	const element = doc.createElementNS(SVG, node.tag);
	for (const [name, value] of Object.entries(node.attrs)) element.setAttribute(name, value);
	for (const child of node.children ?? []) element.appendChild(markNode(doc, child));
	return element;
}

/**
 * the logo of an official mark as published (./official-marks.ts): its own paths and fills in a
 * `viewBox` that frames the logo alone, which the card never recolours, so it takes no
 * `currentColor`. decorative, like every mark in the stack.
 */
export function officialMark(doc: Document, name: OfficialMarkName, className: string): SVGElement {
	const mark: OfficialMark = OFFICIAL_MARKS[name];
	const svg = doc.createElementNS(SVG, 'svg');
	svg.setAttribute('class', className);
	svg.setAttribute('viewBox', mark.viewBox);
	svg.setAttribute('aria-hidden', 'true');
	svg.setAttribute('focusable', 'false');
	for (const node of mark.nodes) svg.appendChild(markNode(doc, node));
	return svg;
}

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
