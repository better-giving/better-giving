// each rail's mark as the drawer's rows, the trigger's stack and the review step's method row draw
// it. a brand's is the registry's payment-logos file (./registry/styles/payment-logos.usage.md);
// card, bank, stocks and IRA keep one stroke glyph each, as the design does.
//
// the files reach the card inside the bundle, so a form embedded in a page this project does not own
// asks no origin for a mark: a multi-colour file as an image's `data:` source, as the flags are
// (`FLAG_SRC` in ./unit.ts), and Apple's, which fills with `currentColor`, inlined, since as an image
// it draws black whatever ink surrounds it.

import { type GlyphName, glyph } from './glyph';
import apple from './registry/styles/payment-logos/apple.svg?raw';
import bitcoin from './registry/styles/payment-logos/bitcoin.svg?raw';
import chariot from './registry/styles/payment-logos/chariot.svg?raw';
import google from './registry/styles/payment-logos/google.svg?raw';
import paypal from './registry/styles/payment-logos/paypal.svg?raw';
import venmo from './registry/styles/payment-logos/venmo.svg?raw';
import type { PaymentMethod } from './v1';

const SVG = 'http://www.w3.org/2000/svg';

/** the class every mark is drawn with, which ./styles/seams.css sizes in the review step's row. */
const MARK = 'method-mark';

/**
 * a multi-colour file drawn as it ships, Apple's inlined, or a stroke glyph.
 *
 * `tile` is a file that brings its own ground, and the shape of that ground: Chariot's mark on its
 * filled rounded square, the Bitcoin coin filling its own round view box. it is drawn whole at the
 * size of the disc it stands in, as its own ground, and every other mark is a bare figure the disc
 * grounds and insets (`[data-tile]` in ./styles/seams.css). whole and never clipped to the disc, so a
 * square tile keeps its square: payment-logos.usage.md forbids cropping a brand's mark.
 */
type Mark =
	| { readonly file: string; readonly tile?: 'square' | 'round' }
	| { readonly inline: 'apple' }
	| { readonly glyph: GlyphName };

const MARKS: Readonly<Record<PaymentMethod, Mark>> = {
	card: { glyph: 'card' },
	ach: { glyph: 'bank' },
	apple_pay: { inline: 'apple' },
	google_pay: { file: google },
	paypal: { file: paypal },
	venmo: { file: venmo },
	daf: { file: chariot, tile: 'square' },
	crypto: { file: bitcoin, tile: 'round' },
	stock: { glyph: 'trending-up' },
	ira_qcd: { glyph: 'qcd' }
};

/** whether `method`'s mark fills with the ink around it: a sheet drawing a brand mark in the name's ink reads it. */
export function followsInk(method: PaymentMethod): boolean {
	return 'inline' in MARKS[method];
}

/**
 * Apple's file built as nodes rather than parsed as markup: a host page's Trusted Types policy refuses
 * `innerHTML`. the file is one path in a view box.
 */
function appleMark(doc: Document): SVGElement {
	const svg = doc.createElementNS(SVG, 'svg');
	svg.setAttribute('class', MARK);
	svg.setAttribute('viewBox', /viewBox="([^"]+)"/.exec(apple)?.[1] ?? '');
	svg.setAttribute('fill', 'currentColor');
	svg.setAttribute('aria-hidden', 'true');
	svg.setAttribute('focusable', 'false');
	const path = doc.createElementNS(SVG, 'path');
	path.setAttribute('d', / d="([^"]+)"/.exec(apple)?.[1] ?? '');
	svg.appendChild(path);
	return svg;
}

/** `method`'s mark, decorative: the row or the trigger names the rail. */
export function methodMark(doc: Document, method: PaymentMethod): Element {
	const mark = MARKS[method];
	if ('glyph' in mark) return glyph(doc, mark.glyph, MARK);
	if ('inline' in mark) return appleMark(doc);
	const image = doc.createElement('img');
	image.className = MARK;
	image.alt = '';
	image.src = `data:image/svg+xml,${encodeURIComponent(mark.file)}`;
	if (mark.tile !== undefined) image.dataset.tile = mark.tile;
	return image;
}
