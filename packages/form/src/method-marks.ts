// registry seam: the official payment-brand logo set. each rail's mark as the drawer's rows and the
// trigger's stack draw it, in one place so the registry's set replaces this file whole.
//
// what is official today: Apple Pay's and Google Pay's published logos (./official-marks.ts), and a
// coin's own logo as the processor serves it. PayPal and Venmo are drawn as plain shapes
// (`FILLED_MARKS` in ./glyph.ts) and the donor-advised fund as the stroke glyph, where the design
// draws PayPal's "P", Venmo's V and Chariot's vector: the registry's set is what carries those. card,
// bank, stocks and IRA keep one stroke glyph each, as the design does.

import { filledMark, glyph, officialMark } from './glyph';
import type { FormConfig, PaymentMethod } from './v1';

/** the class every mark is drawn with, which ./styles/seams.css sizes in its row or disc. */
const MARK = 'method-mark';

/**
 * the coin logo standing for the crypto rail: Bitcoin's where the deployment's account takes it, else
 * the first served coin's by ticker. `null` where no coin carries a logo.
 */
function cryptoLogo(config: Pick<FormConfig, 'coins'>): string | null {
	const coins = [...(config.coins ?? [])].sort((a, b) => a.ticker.localeCompare(b.ticker));
	return (coins.find((coin) => coin.ticker === 'btc') ?? coins[0])?.logo ?? null;
}

/** `method`'s mark, decorative: the row or the trigger names the rail. */
export function methodMark(
	doc: Document,
	method: PaymentMethod,
	config: Pick<FormConfig, 'coins'>
): Element {
	switch (method) {
		case 'apple_pay':
		case 'google_pay':
			return officialMark(doc, method, MARK);
		case 'paypal':
		case 'venmo':
			return filledMark(doc, method, MARK);
		case 'crypto': {
			const logo = cryptoLogo(config);
			// no glyph stands for a coin, so a list with no logo leaves the mark's column empty.
			if (logo === null) return doc.createElement('span');
			// the processor's image, fetched into a page this project does not own: lazy, no referrer,
			// as the unit panel draws a coin (`markNode` in ./unit-panel.ts).
			const image = doc.createElement('img');
			image.className = MARK;
			image.alt = '';
			image.decoding = 'async';
			image.loading = 'lazy';
			image.referrerPolicy = 'no-referrer';
			image.src = logo;
			return image;
		}
		case 'card':
			return glyph(doc, 'card', MARK);
		case 'ach':
			return glyph(doc, 'bank', MARK);
		case 'daf':
			return glyph(doc, 'fund', MARK);
		case 'stock':
			return glyph(doc, 'trending-up', MARK);
		case 'ira_qcd':
			return glyph(doc, 'qcd', MARK);
	}
}
