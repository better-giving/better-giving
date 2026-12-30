import { afterEach, describe, expect, it } from 'vitest';
import { createRows } from '../embed/rows';
import layoutStyles from './layout.css?inline';
import partStyles from './parts.css?inline';

// the browser pool. what is asserted here is what a lightweight DOM cannot see at all: how the
// amount tiles actually flowed — how many to a row, and whether any row came out short — which unit
// the lengths that decide it resolve against, and whether the attribute this element hides its
// screens with survives the cascade. happy-dom lays nothing out and reads `hidden` off the idl
// property, so the `dom` pool would agree just as readily with a `rem` that had moved every tile
// row, with an orphan on every odd count, and with a `hidden` that was rendering both steps stacked
// on top of each other.

/**
 * the tiles as the engine actually flowed them: one entry per row, in the order they were drawn.
 *
 * grouped by the top edge rather than by any declared column count, because the flow is intrinsic —
 * there is no `grid-template-columns` left to read, and a row that came out one tile short is a
 * fact about laid-out boxes.
 */
function rows(tiles: HTMLElement): { count: number; right: number }[] {
	const lines = new Map<number, { count: number; right: number }>();
	for (const child of Array.from(tiles.children)) {
		const box = child.getBoundingClientRect();
		const top = Math.round(box.top);
		const line = lines.get(top) ?? { count: 0, right: 0 };
		lines.set(top, { count: line.count + 1, right: Math.max(line.right, box.right) });
	}
	return Array.from(lines.values());
}

/** how many tiles the first row of the amount grid took. */
function perRow(tiles: HTMLElement): number {
	return rows(tiles)[0]?.count ?? 0;
}

/**
 * where a full row ends: the tray's content edge, inside the pad and the hairline ../styles/parts.css
 * draws around it. a row is measured against this rather than against the tray's own box, because
 * the boxes on it are laid out inside the inset and never reach the edge.
 */
function contentRight(tiles: HTMLElement): number {
	const drawn = getComputedStyle(tiles);
	return (
		tiles.getBoundingClientRect().right -
		Number.parseFloat(drawn.paddingRight) -
		Number.parseFloat(drawn.borderRightWidth)
	);
}

/** the width the boxes on the tray have to share, for the same reason. */
function contentWidth(tiles: HTMLElement): number {
	const drawn = getComputedStyle(tiles);
	return (
		tiles.clientWidth - Number.parseFloat(drawn.paddingLeft) - Number.parseFloat(drawn.paddingRight)
	);
}

/**
 * one tile per preset the deployment serves, then the other tile, then the free entry last, as
 * ../views.ts builds them — the other tile's place among them is what the columns are read off.
 *
 * the widest figure this component's own bounds allow is what each tile holds: the floor a tile
 * wraps against is the width that figure needs, so a narrower string would measure a flow no donor
 * is ever shown.
 */
function fill(tiles: HTMLElement, presets: number): void {
	for (let at = 0; at < presets; at += 1) {
		const tile = document.createElement('label');
		tile.setAttribute('part', 'amount-option');
		tile.textContent = '$1,000';
		tiles.appendChild(tile);
	}
	const other = document.createElement('label');
	other.setAttribute('part', 'amount-option');
	other.className = 'other';
	other.textContent = 'Other';
	tiles.appendChild(other);
	const entry = document.createElement('div');
	entry.className = 'tile entry';
	entry.setAttribute('part', 'amount-input');
	tiles.appendChild(entry);
}

/** one row of the receipt: its name, and the figure beside it. */
function money(className: string, name: string, figure: string): HTMLElement {
	const row = document.createElement('div');
	row.className = className;
	const label = document.createElement('span');
	label.className = 'row-label';
	label.textContent = name;
	const amount = document.createElement('span');
	amount.className = 'figure';
	amount.textContent = figure;
	row.appendChild(label);
	row.appendChild(amount);
	return row;
}

/**
 * the space a donor actually reads between two things: the declared gap plus whatever the rows
 * around it take back, which is the whole question wherever this is measured.
 *
 * so it is taken between whichever boxes the space is really spent between, and on a row laid
 * against `--_row-min` that is the words rather than the row — the slack a target leaves around
 * its own words is inside the row's box, and a measure taken between two row boxes is blind to
 * exactly the space these cases are about.
 */
function between(above: Element, below: Element): number {
	return below.getBoundingClientRect().top - above.getBoundingClientRect().bottom;
}

type Card = {
	readonly host: HTMLElement;
	readonly body: HTMLElement;
	readonly tiles: HTMLElement;
	readonly give: HTMLElement;
	readonly takeover: HTMLElement;
};

/**
 * one card at a fixed width, under a document root of the caller's choosing.
 *
 * the card carries the same clamped font-size ../styles/tokens.css gives `:host`, because that is
 * the value the breakpoints are supposed to resolve against.
 *
 * the tokens the two sheets spend on width are set here rather than taken from ../styles/tokens.css,
 * whose `:host` block matches nothing in this document: a length written in a token that resolved to
 * nothing is a declaration the engine drops whole, and the padded interior and the tile gap are both
 * inside what is measured. each is the expression that file states, so a step moved there is a step
 * this fixture follows rather than a number copied off it.
 *
 * the card's own line is set here for the same reason and is load-bearing in the same way: a row
 * laid against `--_row-min` holds its words in a line of `--_lh-body` (`[part~='card']` in
 * ../styles/parts.css), and the slack left over inside that floor is exactly what the spacing cases
 * below measure — so a fixture left at the browser's own default line measures a row several pixels
 * shorter than the card's and reads every gap around it wider than a donor sees it.
 *
 * the tiles sit inside the padded interior the card draws them in, so a width named below is the
 * card's own and the grid is measured at what is left after the inset — which is what makes 375px
 * here the 375px viewport the form is laid out against.
 *
 * both stylesheets are adopted, in the order ../element.ts adopts them, because half of what is
 * asserted here is a question about the cascade between them.
 */
function card(width: string, rootFontSize: string, cardFontSize = '16px'): Card {
	document.documentElement.style.fontSize = rootFontSize;

	const host = document.createElement('div');
	host.style.cssText =
		`container-type: inline-size; container-name: donate; inline-size: ${width};` +
		` font-size: ${cardFontSize}; --_root-size: ${cardFontSize}; --_sp1: 0.25em;` +
		' --_sp2: 0.5em; --_sp3: 0.75em; --_sp4: 1em; --_sp5: 1.25em; --_border: 1px;' +
		' --_t-xs: 0.75em; --_t-sm: 0.875em; --_t-md: 1em;' +
		' --_lh-body: 1.5; line-height: var(--_lh-body);' +
		' --_inset: calc(var(--_root-size) * 1.25); --_inset-wide: calc(var(--_root-size) * 1.75);' +
		' --_row-min: 44px; --_glyph-beside: 1.15em;';

	const body = document.createElement('div');
	body.className = 'card-body';
	const tiles = document.createElement('div');
	tiles.className = 'tiles';
	const give = document.createElement('section');
	give.className = 'step step-give';
	const takeover = document.createElement('section');
	takeover.className = 'step takeover';
	// `appendChild`, not `append`: `worker-configuration.d.ts` declares a global `Element.append`
	// for HTMLRewriter, and TypeScript merges it with the DOM's — the same reason `put` exists in
	// ../views.ts.
	body.appendChild(tiles);
	body.appendChild(give);
	body.appendChild(takeover);
	host.appendChild(body);

	const paint = new CSSStyleSheet();
	paint.replaceSync(partStyles);
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(layoutStyles);
	document.adoptedStyleSheets = [paint, sheet];
	document.body.appendChild(host);

	return { host, body, tiles, give, takeover };
}

/** the machines a fixture started (`dedication` below), stopped with the page they stood on. */
const stops: (() => void)[] = [];

afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	document.documentElement.style.fontSize = '';
	document.adoptedStyleSheets = [];
	document.body.replaceChildren();
});

// three across on a card of any width, the design's three-across tray at 1440 and at 375 alike: no
// column count here turns on a breakpoint, so neither the card's root nor the host document's
// moves it.
describe('how many tiles a row takes', () => {
	it.each([
		{ width: '320px', root: '16px' },
		{ width: '400px', root: '62.5%' },
		{ width: '420px', root: '24px' },
		{ width: '900px', root: '16px' }
	])('lays the tiles three across on a $width card under a $root root', ({ width, root }) => {
		const { tiles } = card(width, root);
		fill(tiles, 6);

		expect(perRow(tiles)).toBe(3);
	});

	// never four, however wide the card gets: the tiles are shortcuts read at a glance, and the width
	// a wide card has spare goes into the tiles rather than into more of them.
	it('never puts a fourth tile on a row, at any width', () => {
		const { tiles } = card('900px', '16px');
		fill(tiles, 12);

		expect(rows(tiles).map((line) => line.count)).toEqual([3, 3, 3, 3, 1, 1]);
	});

	it('lays two presets and other out as one row of three', () => {
		const { tiles } = card('900px', '16px');
		fill(tiles, 2);

		expect(rows(tiles).map((line) => line.count)).toEqual([3, 1]);
	});
});

// the org's count is anything between two and the dozen `MAX_SUGGESTED_AMOUNTS` allows
// (../../../app/src/lib/forms/amounts.ts), and at each of them, narrow and wide, every cell keeps
// one width and the other tile takes the cell after the last preset, as the design draws it. none
// or one is a bare tray with no tile on it (`tiled` in ../views.ts) and has no cells.
//
// the free entry is inside the grid rather than under it, and it is the one box allowed the whole
// row, so it is left out of the rows measured here and measured on its own below.
describe('the amount grid at every count an org can serve', () => {
	const COUNTS = Array.from({ length: 11 }, (_, at) => at + 2);
	const WIDTHS = ['320px', '375px', '480px', '900px'];

	/** the boxes a donor picks among, the entry left out. */
	function cells(tiles: HTMLElement): HTMLElement[] {
		return Array.from(tiles.children).filter(
			(child): child is HTMLElement => !child.classList.contains('entry')
		);
	}

	it.each(COUNTS)('draws every cell, other included, at one width, at %i presets', (count) => {
		for (const width of WIDTHS) {
			const { tiles } = card(width, '16px');
			fill(tiles, count);
			const boxes = cells(tiles).map((cell) => cell.getBoundingClientRect());
			const first = boxes[0]?.width;

			for (const box of boxes) expect(box.width, width).toBeCloseTo(first ?? 0, 0);
		}
	});

	it.each(COUNTS)('sets other in the cell after the last preset, at %i presets', (count) => {
		for (const width of WIDTHS) {
			const { tiles } = card(width, '16px');
			fill(tiles, count);
			const boxes = cells(tiles).map((cell) => cell.getBoundingClientRect());
			const other = boxes[count];
			const column = count % 3;

			expect(other?.left, width).toBeCloseTo(boxes[column]?.left ?? 0, 0);
			// a full last row ends at the tray's edge, and other is the last cell drawn.
			if (column === 2) expect(other?.right, width).toBeCloseTo(contentRight(tiles), 0);
		}
	});

	// and the free entry is the last box in the grid rather than a box under it — on its own row,
	// because a tile's cell cannot hold a figure with a mark at each end of it.
	it('gives the free entry the whole of the last row', () => {
		const { tiles } = card('375px', '16px');
		fill(tiles, 5);
		const drawn = rows(tiles);

		expect(drawn[drawn.length - 1]?.count).toBe(1);
		expect((tiles.lastElementChild as HTMLElement).getBoundingClientRect().width).toBeCloseTo(
			contentWidth(tiles),
			0
		);
	});
});

// `createSkeleton`'s own claim (../views.ts): the layout a donor is looking at while the read is in
// flight is the layout they end up with. it is a claim about laid-out boxes, so this is the pool
// that can hold it — happy-dom counts the blocks and agrees with any height at all.
describe('the widths the card gives its screens', () => {
	// a takeover is prose and is held to a reading measure; a numbered step carries form controls
	// and takes the card's whole width, because a control stopping short of the card's right edge
	// reads as a defect rather than as a measure. a lightweight DOM resolves no `ch` at all, so this
	// is the pool that can see either one.
	it('fills a numbered step to the card and holds a takeover to a measure', () => {
		const { body, give, takeover } = card('900px', '16px');

		// the card's own interior, which is what a step that stops short of would be stopping short
		// of: the inset is the card's and belongs to every screen equally.
		const inset = getComputedStyle(body);
		const full =
			body.clientWidth -
			Number.parseFloat(inset.paddingLeft) -
			Number.parseFloat(inset.paddingRight);
		expect(give.getBoundingClientRect().width).toBe(full);
		expect(takeover.getBoundingClientRect().width).toBeLessThan(full);
	});

	// the amount grid is deliberately outside it: its tiles are a row of shortcuts rather than
	// prose, and capping them would spend the width the third tile is drawn in.
	it('leaves the amount grid the whole width of the card', () => {
		const { give, tiles } = card('900px', '16px');

		expect(tiles.getBoundingClientRect().width).toBe(give.getBoundingClientRect().width);
	});

	// the step is one column at every width, on a card wide enough that a grid would have split it.
	// a total and the control that authorizes it in different halves of a card is a receipt the
	// donor has to assemble for themselves.
	it('never splits a step into columns, however wide the card gets', () => {
		const { give } = card('900px', '16px');

		expect(getComputedStyle(give).display).toBe('flex');
	});
});

// a line can carry an address the donor typed (a coin gift's address screen says where it was also
// sent), and an email is one unbreakable token. the interior is a grid, so that token is its
// column's automatic minimum unless the column and the line are both told otherwise — and a column
// wider than the card takes the end of every other row off a 375px screen, with nothing to scroll
// after it.
describe('the review step at the narrowest card', () => {
	/**
	 * the step that takes the money, as ../views.ts assembles it: the receipt block with the fee
	 * decision inside it, the box the provider paints in under its own heading, the sentence the
	 * step says when a press is refused, and the button under them.
	 *
	 * the refusal is built on every card and shown on the ones that pass words for it, the way
	 * `paymentMessage` in ../views.ts is: a step assembled without it is the step in one of its two
	 * states.
	 */
	function review(refusal = ''): {
		body: HTMLElement;
		give: HTMLElement;
		summary: HTMLElement;
		gift: HTMLElement;
		fee: HTMLElement;
		group: HTMLElement;
		heading: HTMLElement;
		box: HTMLElement;
		message: HTMLElement;
		submit: HTMLElement;
	} {
		const built = card('375px', '16px');

		const summary = document.createElement('div');
		summary.setAttribute('part', 'summary');
		const gift = money('row', 'One-time gift', '$50.00');
		summary.appendChild(gift);

		// the fee: the decision beside its figure.
		const fee = document.createElement('div');
		fee.className = 'row fee';
		const decision = document.createElement('label');
		decision.className = 'fee-decision';
		const feeWords = document.createElement('span');
		feeWords.className = 'row-label';
		feeWords.textContent = 'Cover the processing ';
		const tail = document.createElement('span');
		tail.className = 'fee-tail';
		tail.textContent = 'fee';
		const control = document.createElement('span');
		control.className = 'switch';
		const box = document.createElement('input');
		box.type = 'checkbox';
		box.setAttribute('part', 'checkbox');
		const thumb = document.createElement('span');
		thumb.className = 'switch-thumb';
		control.appendChild(box);
		control.appendChild(thumb);
		tail.appendChild(control);
		feeWords.appendChild(tail);
		decision.appendChild(feeWords);
		const feeFigure = document.createElement('span');
		feeFigure.className = 'figure';
		feeFigure.textContent = '+ $2.15';
		fee.appendChild(decision);
		fee.appendChild(feeFigure);
		summary.appendChild(fee);

		summary.appendChild(money('row total', 'Total today', '$52.15'));

		const group = document.createElement('div');
		group.className = 'group';
		const heading = document.createElement('h3');
		heading.setAttribute('part', 'label');
		heading.textContent = 'Select payment method';
		const payment = document.createElement('div');
		payment.setAttribute('part', 'payment');
		group.appendChild(heading);
		group.appendChild(payment);

		const message = document.createElement('p');
		message.className = 'message';
		message.id = 'payment-problem';
		message.hidden = refusal === '';
		message.textContent = refusal;

		const submit = document.createElement('button');
		submit.type = 'submit';
		submit.setAttribute('part', 'action submit');
		submit.textContent = 'Donate';

		built.give.appendChild(summary);
		built.give.appendChild(group);
		built.give.appendChild(message);
		built.give.appendChild(submit);
		return {
			body: built.body,
			give: built.give,
			summary,
			gift,
			fee,
			group,
			heading,
			box: payment,
			message,
			submit
		};
	}

	/** one spacing step as the step itself resolves it, which is where an `em` of it means the card. */
	function stepOf(give: HTMLElement, token: string): number {
		const probe = document.createElement('div');
		probe.style.cssText = `block-size: var(${token})`;
		give.appendChild(probe);
		const size = probe.getBoundingClientRect().height;
		probe.remove();
		return size;
	}

	// an address a donor types rather than a contrived one, and the card is at the floor this file is
	// written to. an email carries no break opportunity at all — not at the dot and not at the at —
	// so the line is one token as wide as the address is long.
	it('holds the interior inside the card when a quiet line is a long address', () => {
		const { body, give, submit } = review();
		const line = document.createElement('p');
		line.className = 'aside';
		line.textContent = 'Also sent to christopher.wainwright@northumberlandcountycouncil.org.uk.';
		submit.before(line);

		// the card's own interior, measured the way the step above measures it.
		const inset = getComputedStyle(body);
		const full =
			body.clientWidth -
			Number.parseFloat(inset.paddingLeft) -
			Number.parseFloat(inset.paddingRight);
		expect(give.getBoundingClientRect().width).toBeLessThanOrEqual(full);

		// and the address is genuinely wider than the column it stands in. the face this pool draws in
		// is the runner's own rather than the one the card ships with, so a case whose address happened
		// to fit would keep passing with both rules taken back out.
		line.style.whiteSpace = 'nowrap';
		expect(line.scrollWidth).toBeGreaterThan(line.clientWidth);
	});

	// the refusal's sentence is meant to stand off the box at the gap a refusal takes under the box it
	// is about on every other row of the card (`.field-row` and the rule under it in
	// ../styles/layout.css). a length spent in `em` resolves on the element spending it, and the
	// sentence is drawn a step smaller than the card — so the same expression means one thing on the
	// box above it and a shorter one on the sentence itself.
	it('leaves a refused payment\u2019s sentence at the gap a refusal takes under its box', () => {
		const { give, group, message } = review('Choose how you would like to pay.');

		expect(message.hidden).toBe(false);
		expect(between(group, message)).toBeCloseTo(stepOf(give, '--_sp1'), 0);
	});

	// a refused press puts a sentence about the payment between the payment box and the press, and a
	// donor squinting at the step has to still see three blocks and not four. the sentence belongs
	// to the box it was refused in, and the space on either side of it is the whole of what says so.
	it('leaves the three groups further apart than anything standing inside one, once a payment is refused', () => {
		const { summary, gift, fee, group, heading, box, message, submit } = review(
			'Choose how you would like to pay.'
		);

		expect(message.hidden).toBe(false);
		const inside = [between(gift, fee), between(heading, box), between(group, message)];
		const apart = [between(summary, group), between(message, submit)];

		expect(Math.max(...inside)).toBeLessThan(Math.min(...apart));
	});

	// the payment rows are boxes of their own and stand the item gap apart (./rows.css). a box says
	// its own edges, so what groups the list is the space between one box and the next rather than
	// between the names inside them, and the break over the list has to read wider than that gap,
	// or the receipt and the list read as one run (`[part~='summary'] + .group` in ./layout.css).
	it('stands the payment list further under the receipt than one payment row under the next', () => {
		const { summary, group, box } = review();
		const drawer = createRows(box);
		const boxes = ['PayPal', 'Venmo'].map((name) => {
			const content = document.createElement('div');
			drawer.draw(name, name === 'PayPal' ? 'paypal' : 'venmo', content);
			const row = box.lastElementChild?.shadowRoot?.querySelector('.band');
			if (!(row instanceof HTMLElement)) throw new Error(`the ${name} row drew no box`);
			return row;
		});
		const [first, second] = boxes as [HTMLElement, HTMLElement];

		expect(between(first, second)).toBeGreaterThan(0);
		expect(between(summary, group)).toBeGreaterThan(between(first, second));
	});

	// and the whole of it in one claim: a donor squinting at the step has to see three blocks, which
	// is true only while every space inside a block is smaller than the two between them. tightening
	// a group is legible in the space around the group and nowhere else — so this is the case that
	// fails if a rule above takes a gap the step spends between its groups rather than inside one.
	it('leaves the three groups further apart than anything standing inside one', () => {
		const { summary, gift, fee, group, heading, box, submit } = review();

		const inside = [between(gift, fee), between(heading, box)];
		const apart = [between(summary, group), between(group, submit)];

		expect(Math.max(...inside)).toBeLessThan(Math.min(...apart));
	});
});

describe('the hidden attribute', () => {
	it('hides what it marks hidden', () => {
		// author styles can override the browser's `hidden` rule and show two steps at once.
		// the DOM pool only sees the attribute, so check the computed display here.
		const { give } = card('320px', '16px');
		give.hidden = true;

		expect(getComputedStyle(give).display).toBe('none');
	});

	it('hides every element the card hides, whatever it is painted as', () => {
		const { host } = card('320px', '16px');
		const painted = ['row fee', 'takeover', 'receipt-slot'];
		const hidden = painted.map((className) => {
			const node = document.createElement('div');
			node.className = className;
			node.hidden = true;
			host.appendChild(node);
			return getComputedStyle(node).display;
		});

		expect(hidden).toEqual(painted.map(() => 'none'));
	});
});

describe('the seam a payment provider paints in', () => {
	/**
	 * the seam with a provider surface in it, beside the surface's own box.
	 *
	 * the tokens are set on the wrapper rather than taken from ../styles/tokens.css, whose `:host`
	 * block matches nothing here: an inset written in a token that resolved to nothing is an inset
	 * this pool cannot see, and every one of them is what is under test.
	 */
	function seam(surfaceHeight: string): { box: HTMLElement; surface: HTMLElement } {
		const wrapper = document.createElement('div');
		wrapper.style.cssText =
			'inline-size: 400px; --_sp1: 4px; --_sp3: 12px; --_border: 1px; --_edge-control: #888;' +
			' --_n1: #fff; --_r-in: 12px; --_row-min: 44px; --_inset: 20px;';

		const box = document.createElement('div');
		box.setAttribute('part', 'payment');
		const surface = document.createElement('div');
		surface.style.cssText = `block-size: ${surfaceHeight}`;
		box.appendChild(surface);
		wrapper.appendChild(box);

		const sheet = new CSSStyleSheet();
		sheet.replaceSync(partStyles);
		document.adoptedStyleSheets = [sheet];
		document.body.appendChild(wrapper);
		return { box, surface };
	}

	// the provider draws its own bordered container around what it paints, so anything this box
	// spends on a frame of its own is a second ring around the first one — and an inset that only
	// pushes the provider's edge in off the seam every other control on the card is aligned to.
	it('adds no box of its own around what the provider paints', () => {
		const { box, surface } = seam('200px');
		const outer = box.getBoundingClientRect();
		const inner = surface.getBoundingClientRect();

		expect([inner.width, inner.height]).toEqual([outer.width, outer.height]);
	});

	// and no pull past it either: each rail is a box of its own (`PAYMENT_ROW` in
	// ../styles/appearance.ts), so the rails' edges stand on the seam every other box on the card
	// stands on, and a box reaching out to the card's edges would put them off it.
	it('stands on the step’s own seam', () => {
		const { box } = seam('200px');
		const outer = box.getBoundingClientRect();
		const step = (box.parentElement as HTMLElement).getBoundingClientRect();

		expect([outer.left - step.left, outer.right - step.right]).toEqual([0, 0]);
	});

	// the other half, and the reason the seam is still a box: the step holds the height open before
	// the provider has painted anything, so the card does not jump under the donor when it does.
	it('holds a height open before the provider has painted anything', () => {
		const { box } = seam('0px');

		expect(box.getBoundingClientRect().height).toBe(88);
	});
});

describe('the anti-abuse challenge', () => {
	/**
	 * the details step, with the challenge box last where the card puts it.
	 *
	 * the spacing token is set on the wrapper rather than taken from ../styles/tokens.css, whose
	 * `:host` block matches nothing here. What is under test is the cancellation, not the number.
	 */
	function step(challengeContent: string): { step: HTMLElement; control: HTMLElement } {
		const wrapper = document.createElement('div');
		wrapper.style.cssText = 'inline-size: 400px; --_sp5: 1.25rem;';

		const build = (withChallenge: boolean): HTMLElement => {
			const node = document.createElement('div');
			node.className = 'step';
			for (const height of ['40px', '24px', '48px']) {
				const child = document.createElement('div');
				child.style.cssText = `block-size: ${height}`;
				node.appendChild(child);
			}
			if (withChallenge) {
				const challenge = document.createElement('div');
				challenge.className = 'challenge';
				challenge.innerHTML = challengeContent;
				node.appendChild(challenge);
			}
			wrapper.appendChild(node);
			return node;
		};

		const sheet = new CSSStyleSheet();
		sheet.replaceSync(layoutStyles);
		document.adoptedStyleSheets = [sheet];
		const withIt = build(true);
		const control = build(false);
		document.body.appendChild(wrapper);
		return { step: withIt, control };
	}

	// the property the whole placement rests on, and one a lightweight DOM cannot see: a flex `gap`
	// is spent between item boxes whatever their size, so a zero-height box at the end of the
	// step still holds a full gap open under the last control. Nearly every donor is never
	// asked to interact and so is shown nothing here, which is why the empty case is the one that
	// has to cost nothing.
	it('costs nothing at all while the widget is drawing nothing', () => {
		const { step: withIt, control } = step('');

		expect(withIt.getBoundingClientRect().height).toBe(control.getBoundingClientRect().height);
	});

	// the other half: a widget that does draw is on the card at its full height rather than
	// clipped or overlapped by the cancelled gap.
	it('gives the widget its whole height once one is drawn', () => {
		const { step: withIt, control } = step('<div style="block-size: 65px"></div>');
		const grew = withIt.getBoundingClientRect().height - control.getBoundingClientRect().height;

		expect(grew).toBe(65);
	});
});
