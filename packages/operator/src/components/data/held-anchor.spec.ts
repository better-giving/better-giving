import { describe, expect, it } from 'vitest';
import { type AnchorReading, heldAnchor } from './held-anchor.js';

/** what a test says of one reading: `most` is how far down the page can be scrolled. */
type Said = Partial<Omit<AnchorReading, 'scrollers'>> & {
	left?: number;
	top?: number;
	most?: number;
};

/** a trigger 300 across and 200 down a 1440 by 900 window, on a long page that isn't scrolled. */
function reading({ left = 0, top = 0, most = 2000, ...over }: Said): AnchorReading {
	const scrollers = [{ left, top, mostLeft: 2000, mostTop: most }];
	return { x: 300, y: 200, width: 24, height: 24, across: 1440, down: 900, ...over, scrollers };
}

/** where the list is placed by the last reading, each taken in turn. */
function placed(...readings: Said[]): { x: number; y: number } {
	const hold = heldAnchor();
	const [last] = readings.map((r) => hold(reading(r))).slice(-1);
	if (last === undefined) throw new Error('nothing was read');
	return { x: last.x, y: last.y };
}

describe('an open list’s place', () => {
	it('stays while the page moves its trigger down, up or across', () => {
		expect(placed({}, { y: 240 })).toEqual({ x: 300, y: 200 });
		expect(placed({}, { y: 240 }, { y: 268 }, { y: 240 })).toEqual({ x: 300, y: 200 });
		expect(placed({}, { x: 342 })).toEqual({ x: 300, y: 200 });
	});

	it('follows the reader’s scroll, before and after the page moves its trigger', () => {
		expect(placed({}, { y: 80, top: 120 })).toEqual({ x: 300, y: 80 });
		expect(placed({}, { y: 240 }, { y: 120, top: 120 })).toEqual({ x: 300, y: 80 });
		expect(placed({}, { x: 250, left: 50 })).toEqual({ x: 250, y: 200 });
	});

	it('follows a scroll slower than a pixel at a time', () => {
		const slowly = placed({}, { y: 199.6, top: 0.4 }, { y: 199.2, top: 0.8 });
		expect(slowly.y).toBeCloseTo(199.2);
	});

	it('follows a scroll read together with a move of the page', () => {
		expect(placed({}, { y: 120, top: 120 })).toEqual({ x: 300, y: 80 });
	});

	it('stays when the browser scrolls to make up for the move, at once or just after', () => {
		const scrolled = { y: 60, top: 140 };
		expect(placed(scrolled, { y: 60, top: 180 })).toEqual({ x: 300, y: 60 });
		const made = [scrolled, { y: 100, top: 140 }, { y: 60, top: 180 }];
		expect(placed(...made)).toEqual({ x: 300, y: 60 });
		// the same distance again is the reader's.
		expect(placed(...made, { y: 20, top: 220 })).toEqual({ x: 300, y: 20 });
	});

	it('stays when the browser makes up for a second move and not the first', () => {
		expect(placed({}, { y: 240 }, { y: 268 }, { y: 240, top: 28 })).toEqual({ x: 300, y: 200 });
		expect(placed({}, { y: 240 }, { y: 240, top: 28 })).toEqual({ x: 300, y: 200 });
	});

	it('stays when fewer rows leave the page too short for its scroll', () => {
		const end = { y: 60, top: 140, most: 140 };
		expect(placed(end, { y: 200, top: 0, most: 0 })).toEqual({ x: 300, y: 60 });
		expect(placed(end, { y: 150, top: 50, most: 50 })).toEqual({ x: 300, y: 60 });
		expect(placed(end, { y: 110, top: 50, most: 50 })).toEqual({ x: 300, y: 60 });
	});

	it('follows the reader to the end of the page', () => {
		expect(placed({ most: 140 }, { y: 60, top: 140, most: 140 })).toEqual({ x: 300, y: 60 });
	});

	it('goes back under its trigger when the window changes size', () => {
		expect(placed({}, { y: 240 }, { x: 180, y: 240, across: 1024 })).toEqual({ x: 180, y: 240 });
		expect(placed({}, { y: 240 }, { y: 240, down: 600 })).toEqual({ x: 300, y: 240 });
	});
});
