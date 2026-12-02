// the fold plan of the payment methods' stack inside the amount step's Continue (`methodMarks` in
// ./views.ts): which rails draw, and at what room each item and each "+N" chip shows.
//
// the items are not one width, and they are not one gap apart. a disc is 30px, the Apple Pay mark is
// 30px tall at its own 166 by 106 shape, and the Google Pay mark is 30px tall in the flow at the
// width its base needs inside its 1094 by 742 box, so how much room the first `k` rails need
// depends on which rails they are. CSS cannot add those up, and a container condition takes no
// `var()`, so the room each element needs is written on it (`data-lo`, `data-hi`) and
// ./styles/parts.css holds one rule per room these sums can reach. adding a mark, or changing a
// width or gap here, means changing the rooms it reaches in that list; `method-marks.spec.ts`
// computes the set and holds the stylesheet to it.
//
// all figures are hundredths of a pixel, so the sums are exact.

import type { PaymentMethod } from './v1';

/** how many rails the stack draws before it counts the rest. */
export const MARKS_SHOWN = 4;

/** the width of a drawn item: a disc, or an official mark at its natural shape and a 30px height. */
const WIDTH: Partial<Record<PaymentMethod, number>> = {
	apple_pay: 4699,
	google_pay: 8205
};
const DISC = 3000;
const CHIP = 3000;

/**
 * how an element stands against the one before it: a disc overlaps its neighbour by 3px, Apple Pay
 * keeps clear space on both sides (10% of its 30px height, 3px, and the 2px ring it takes), and
 * Google Pay's mark carries its own clear space inside its box, so what follows it, Apple Pay
 * apart, touches it with no overlap. `data-gap` on each element carries the name; ./styles/parts.css holds the length.
 */
export type Gap = 'none' | 'overlap' | 'clear';
const GAP: Record<Gap, number> = { none: 0, overlap: -300, clear: 500 };

type Element = PaymentMethod | 'chip';

function gapBefore(previous: Element | undefined, current: Element): Gap {
	if (previous === undefined) return 'none';
	if (previous === 'apple_pay' || current === 'apple_pay') return 'clear';
	if (previous === 'google_pay' || current === 'google_pay') return 'none';
	return 'overlap';
}

export type FoldItem = {
	readonly method: PaymentMethod;
	readonly n: number;
	readonly lo: number;
	readonly gap: Gap;
};
export type FoldChip = {
	readonly gap: Gap;
	/** the rails drawn when this chip shows. */
	readonly drawn: number;
	/** the whole remainder: every rail the deployment takes that is not drawn. */
	readonly remainder: number;
	readonly lo: number;
	/** the room at which a wider state takes over, or `null` where this is the widest. */
	readonly hi: number | null;
};

/**
 * the plan for a deployment's rails, in order: every drawn item with the room it needs, and one chip
 * per count of items the room might draw (never more than the rails there are, and none for the
 * count that draws every rail). each element is shown from its `lo` and a chip is hidden again from
 * its `hi`, which is the next state's `lo`, so exactly one chip shows at any room.
 */
export function foldPlan(methods: readonly PaymentMethod[]): {
	readonly items: readonly FoldItem[];
	readonly chips: readonly FoldChip[];
} {
	const total = methods.length;
	const shown = Math.min(total, MARKS_SHOWN);
	const widths = methods.slice(0, shown).map((method) => WIDTH[method] ?? DISC);

	/** the room the state that draws the first `k` rails needs, with its chip while rails remain. */
	const need = (k: number): number => {
		const chip = k < total;
		const drawn: Element[] = methods.slice(0, k);
		const elements: Element[] = chip ? [...drawn, 'chip'] : drawn;
		if (elements.length === 0) return 0;
		const items = widths.slice(0, k).reduce((sum, width) => sum + width, 0);
		const gaps = elements.reduce(
			(sum, element, at) => sum + GAP[gapBefore(elements[at - 1], element)],
			0
		);
		return items + (chip ? CHIP : 0) + gaps;
	};

	const items = methods.slice(0, shown).map((method, at) => ({
		method,
		n: at + 1,
		lo: need(at + 1),
		gap: gapBefore(methods[at - 1], method)
	}));
	const chips = Array.from({ length: Math.min(total - 1, shown) + 1 }, (_, drawn) => ({
		drawn,
		remainder: total - drawn,
		lo: need(drawn),
		hi: drawn < shown ? need(drawn + 1) : null,
		gap: gapBefore(methods[drawn - 1], 'chip')
	}));
	return { items, chips };
}

/** a room as the number the stylesheet writes, in pixels. */
export const px = (hundredths: number): string => String(hundredths / 100);
