/**
 * one scroller around a trigger: how far it is scrolled, never past its end, and the furthest it
 * can be.
 *
 * @typedef {object} Scroller
 * @property {number} left
 * @property {number} top
 * @property {number} mostLeft
 * @property {number} mostTop
 */

/**
 * where an open list's trigger stands: its box in the window, the scrollers around it, and the
 * window's size.
 *
 * @typedef {object} AnchorReading
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 * @property {readonly Scroller[]} scrollers
 * @property {number} across the window's width.
 * @property {number} down the window's height.
 */

/** @typedef {{ x: number; y: number; width: number; height: number }} AnchorBox */

/**
 * one axis: `owed` is how far the page has moved the trigger from under the list, and `latest` the
 * last such move, until a scroll follows it.
 *
 * @typedef {{ owed: number; latest: number }} Axis
 */

/** @type {Axis} */
const STILL = { owed: 0, latest: 0 };

/**
 * holds an open list where it opened while the page around its trigger changes: chips coming, going
 * or wrapping above the table, and columns changing width as rows arrive. without it the list moves
 * under the pointer after a tick, and the next press lands on another row.
 *
 * the list still follows the reader's scroll, and goes back under its trigger when the window
 * changes size. two scrolls aren't the reader's, and the list stays through both: a browser that
 * keeps the rows in view scrolls by the same amount the page moved, at the same time or just after,
 * and a page left shorter by fewer rows is pulled back to its new end.
 *
 * @returns {(now: AnchorReading) => AnchorBox} the box to place the list by, at each reading.
 */
export function heldAnchor() {
	/** @type {AnchorReading | null} */
	let was = null;
	let across = STILL;
	let down = STILL;
	return (now) => {
		if (was === null || was.across !== now.across || was.down !== now.down) {
			across = STILL;
			down = STILL;
		} else {
			const before = was.scrollers;
			across = follow(
				across,
				now.x - was.x,
				now.scrollers.map((s, i) => [before[i]?.left ?? s.left, s.left, s.mostLeft])
			);
			down = follow(
				down,
				now.y - was.y,
				now.scrollers.map((s, i) => [before[i]?.top ?? s.top, s.top, s.mostTop])
			);
		}
		was = now;
		return { x: now.x - across.owed, y: now.y - down.owed, width: now.width, height: now.height };
	};
}

/**
 * @param {Axis} axis
 * @param {number} moved how far the trigger moved in the window.
 * @param {readonly (readonly [from: number, to: number, most: number])[]} scrolls
 * @returns {Axis}
 */
function follow({ owed, latest }, moved, scrolls) {
	let scrolled = 0;
	let pulled = 0;
	for (const [from, to, most] of scrolls) {
		scrolled += to - from;
		if (from > most + 1 && to > most - 1) pulled += to - from;
	}
	const shift = moved + scrolled;
	const last = Math.abs(shift) < 1 ? latest : shift;
	const rest = scrolled - pulled;
	const kept = rest !== 0 && Math.abs(rest - last) < 1;
	return { owed: owed + moved + (kept ? 0 : rest), latest: rest === 0 ? last : 0 };
}

/**
 * safari scrolls past a page's end and springs back. that stretch is no scroll to follow, so each
 * scroller is read as no further than its end.
 *
 * @param {Element} trigger
 * @returns {AnchorReading}
 */
export function readAnchor(trigger) {
	const { x, y, width, height } = trigger.getBoundingClientRect();
	/** @type {Scroller[]} */
	const scrollers = [];
	for (let around = trigger.parentElement; around !== null; around = around.parentElement) {
		const mostLeft = around.scrollWidth - around.clientWidth;
		const mostTop = Math.max(0, around.scrollHeight - shownHeight(around));
		scrollers.push({
			left: Math.min(around.scrollLeft, mostLeft),
			top: Math.min(around.scrollTop, mostTop),
			mostLeft,
			mostTop
		});
	}
	return { x, y, width, height, scrollers, across: window.innerWidth, down: window.innerHeight };
}

/**
 * how much of a scroller shows at once. the page's own `clientHeight` stays as it is when android
 * chrome hides its address bar and shows more of the page.
 *
 * @param {Element} scroller
 * @returns {number}
 */
function shownHeight(scroller) {
	if (scroller !== document.scrollingElement) return scroller.clientHeight;
	return Math.max(scroller.clientHeight, window.visualViewport?.height ?? 0);
}
