// the fold plan of the payment methods' stack inside the amount step's Continue (`methodMarks` in
// ./views.ts): which rails draw, and at what room each item and each "+N" chip shows.
//
// the items are not one width. a disc is 30px, the Apple Pay mark is 30px tall at its own 166 by
// 106 shape, and the Google Pay mark is 30px tall at the base it carries inside its 1094 by 742
// box, so how much room the first `k` rails need depends on which rails they are. CSS cannot add
// those up, and a container condition takes no `var()`, so the room each element needs is written on
// it (`data-lo`, `data-hi`) and ./styles/parts.css holds one rule per room these sums can reach.
// adding a mark, or changing a width here, means adding the rooms it reaches to that list;
// `method-marks.spec.ts` computes the set and `parts.spec.ts` holds the stylesheet to it.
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
const OVERLAP = 300;

export type FoldItem = { readonly method: PaymentMethod; readonly n: number; readonly lo: number };
export type FoldChip = {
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
		const elements = k + (chip ? 1 : 0);
		if (elements === 0) return 0;
		const items = widths.slice(0, k).reduce((sum, width) => sum + width, 0);
		return items + (chip ? CHIP : 0) - OVERLAP * (elements - 1);
	};

	const items = methods
		.slice(0, shown)
		.map((method, at) => ({ method, n: at + 1, lo: need(at + 1) }));
	const chips = Array.from({ length: Math.min(total - 1, shown) + 1 }, (_, drawn) => ({
		drawn,
		remainder: total - drawn,
		lo: need(drawn),
		hi: drawn < shown ? need(drawn + 1) : null
	}));
	return { items, chips };
}

/** a room as the number the stylesheet writes, in pixels. */
export const px = (hundredths: number): string => String(hundredths / 100);
