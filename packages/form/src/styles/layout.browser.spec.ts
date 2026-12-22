import { afterEach, describe, expect, it } from 'vitest';
import { createRows } from '../embed/rows';
import { createSelect } from '../select';
import fieldStyles from '../registry/styles/field-css.css?inline';
import inputGroupStyles from '../registry/styles/input-group-css.css?inline';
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

// the review step is where the card holds the most text it never chose the width of: the line under
// the receipt carries the address the donor typed, and an email is one unbreakable token. the
// interior is a grid, so that token is its column's automatic minimum unless the column and the line
// are both told otherwise — and a column wider than the card takes the total, the security code, the
// button and the card's own right edge off a 375px screen, with nothing to scroll after them.
describe('the review step at the narrowest card', () => {
	/**
	 * the step that takes the money, as ../views.ts assembles it: the receipt block with the fee
	 * decision inside it, the box the provider paints in under its own heading, the sentence the
	 * step says when a press is refused, the line saying where the receipt goes, and the button
	 * under them.
	 *
	 * the refusal is built on every card and shown on the ones that pass words for it, the way
	 * `paymentMessage` in ../views.ts is: a step assembled without it is the step in one of its two
	 * states, and it is the state the line naming the receipt was moved past.
	 *
	 * at the narrowest card unless a case names a wider one: the fee's sentence wraps here and holds
	 * one line on a desktop card, and the row is placed differently in the two.
	 */
	function review(
		email: string,
		refusal = '',
		width = '375px'
	): {
		body: HTMLElement;
		give: HTMLElement;
		receipt: HTMLElement;
		summary: HTMLElement;
		gift: HTMLElement;
		fee: HTMLElement;
		feeLine: HTMLElement;
		feeNote: HTMLElement;
		group: HTMLElement;
		heading: HTMLElement;
		box: HTMLElement;
		message: HTMLElement;
		submit: HTMLElement;
	} {
		const built = card(width, '16px');

		const summary = document.createElement('div');
		summary.setAttribute('part', 'summary');
		const gift = money('row', 'One-time gift', '$50.00');
		summary.appendChild(gift);

		// the fee, which takes two of the ledger's rows: the decision beside its figure, and under it
		// what that decision did to the money.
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
		const feeNote = document.createElement('p');
		feeNote.className = 'fee-note';
		feeNote.textContent = 'You add $2.15 so Acme Relief Fund receives the full $50.00.';
		const feeFigure = document.createElement('span');
		feeFigure.className = 'figure';
		feeFigure.textContent = '+ $2.15';
		fee.appendChild(decision);
		fee.appendChild(feeNote);
		fee.appendChild(feeFigure);
		summary.appendChild(fee);

		summary.appendChild(money('row total', 'Total today', '$52.15'));

		const receipt = document.createElement('p');
		receipt.className = 'aside';
		receipt.textContent = `Receipt to ${email}`;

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
		submit.textContent = 'Donate $52.15';

		built.give.appendChild(summary);
		built.give.appendChild(group);
		built.give.appendChild(message);
		built.give.appendChild(receipt);
		built.give.appendChild(submit);
		return {
			body: built.body,
			give: built.give,
			receipt,
			summary,
			gift,
			fee,
			feeLine: decision,
			feeNote,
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
	it('holds the interior inside the card when the receipt line is a long address', () => {
		const { body, give, receipt } = review(
			'christopher.wainwright@northumberlandcountycouncil.org.uk'
		);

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
		receipt.style.whiteSpace = 'nowrap';
		expect(receipt.scrollWidth).toBeGreaterThan(receipt.clientWidth);
	});

	// the three groups the step is read as — the money, the payment method, and what the donor is
	// about to commit to — and a donor squinting at it sees three blocks or one run of rows. which
	// of the two it is, is the space inside a group measured against the space around it, so these
	// are claims about laid-out boxes and this is the pool that can hold them.
	it('stands the line naming the receipt with the control that spends the money', () => {
		const { receipt, group, submit } = review('donor@example.org');

		expect(between(receipt, submit)).toBeLessThan(between(group, receipt));
	});

	// the sentence pricing the decision is what the switch just did, so it belongs to the switch. it
	// is measured off the words' line, the label's own box, the way the rows either side of it are
	// measured off theirs. on a narrow card and a desktop one, where the sentence wraps and where it
	// holds one line.
	it.each([['375px'], ['1280px']])(
		'stands the fee’s sentence with the switch that wrote it, %s wide',
		(width) => {
			const { feeLine, feeNote, gift, fee } = review('donor@example.org', '', width);

			expect(between(feeLine, feeNote)).toBeLessThan(between(gift, fee));
		}
	);

	// and the length it takes, which is the half of it an arithmetic in the sheet can get wrong
	// without moving the reading: the sentence is meant to stand off the box at the gap a refusal
	// takes under the box it is about on every other row of the card (`.field-row` and the rule under it
	// in ../styles/layout.css). a length spent in `em` resolves on the element spending it, and the
	// sentence is drawn a step smaller than the card — so the same expression means one thing on the
	// box above it and a shorter one on the sentence itself.
	it('leaves a refused payment\u2019s sentence at the gap a refusal takes under its box', () => {
		const { give, group, message } = review(
			'donor@example.org',
			'Choose how you would like to pay.'
		);

		expect(message.hidden).toBe(false);
		expect(between(group, message)).toBeCloseTo(stepOf(give, '--_sp1'), 0);
	});

	// and the same claim with the step in the state a refused press puts it in, which is the question
	// drawing that state was for: the sentence about the payment stands between the payment box and
	// the line naming the receipt, so a donor squinting at the step has to still see three blocks
	// and not four. the sentence belongs to the box it was refused in, and the space on either side
	// of it is the whole of what says so. it reads on the line under it too — the rule holding that
	// line against the button is written on the pair rather than on what stands above it
	// (`.aside:has(+ [part~='submit'])` in ../styles/layout.css), so a sentence arriving between the
	// two must not take the line back off the press.
	it('leaves the three groups further apart than anything standing inside one, once a payment is refused', () => {
		const { summary, gift, fee, feeLine, feeNote, group, heading, box, message, receipt, submit } =
			review('donor@example.org', 'Choose how you would like to pay.');

		expect(message.hidden).toBe(false);
		const inside = [
			between(gift, fee),
			between(feeLine, feeNote),
			between(heading, box),
			between(group, message),
			between(receipt, submit)
		];
		const apart = [between(summary, group), between(message, receipt)];

		expect(Math.max(...inside)).toBeLessThan(Math.min(...apart));
	});

	// the payment rows are boxes of their own and stand the item gap apart (./rows.css). a box says
	// its own edges, so what groups the list is the space between one box and the next rather than
	// between the names inside them, and the break over the list has to read wider than that gap,
	// or the receipt and the list read as one run (`[part~='summary'] + .group` in ./layout.css).
	it('stands the payment list further under the receipt than one payment row under the next', () => {
		const { summary, group, box } = review('donor@example.org');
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
		const { summary, gift, fee, feeLine, feeNote, group, heading, box, receipt, submit } =
			review('donor@example.org');

		const inside = [
			between(gift, fee),
			between(feeLine, feeNote),
			between(heading, box),
			between(receipt, submit)
		];
		const apart = [between(summary, group), between(group, receipt)];

		expect(Math.max(...inside)).toBeLessThan(Math.min(...apart));
	});
});

describe('the hidden attribute', () => {
	it('hides what it marks hidden', () => {
		// the attribute is a user-agent declaration, and every author `display` in ../styles is a
		// higher-priority origin than the user agent's. without the rule at the end of
		// ../styles/layout.css, `.step[hidden]` still computes `display: flex` from `.step` and
		// both steps render stacked on top of one another — with the note textarea permanently
		// open and the fee line on a screen where the donor declined it. the `dom` pool reads the
		// `hidden` property and cannot see any of it.
		const { give } = card('320px', '16px');
		give.hidden = true;

		expect(getComputedStyle(give).display).toBe('none');
	});

	it('hides every element the card hides, whatever it is painted as', () => {
		const { host } = card('320px', '16px');
		const painted = ['disclosure-body', 'row fee', 'takeover', 'receipt-slot'];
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

describe('a disclosure', () => {
	/**
	 * the tick and the field it reveals, as ../views.ts builds them, with the step's own rhythm
	 * around them.
	 *
	 * the tokens are set on the wrapper rather than taken from ../styles/tokens.css, whose `:host`
	 * block matches nothing here. what is under test is which gap falls between the two boxes, not
	 * the number either of them is.
	 */
	function step(): { row: HTMLElement; body: HTMLElement; before: HTMLElement } {
		const wrapper = document.createElement('div');
		wrapper.style.cssText =
			'inline-size: 400px; --_sp2: 0.5rem; --_sp3: 0.75rem; --_sp5: 1.25rem; --_row-min: 44px;';

		const node = document.createElement('div');
		node.className = 'step';
		const before = document.createElement('div');
		before.style.cssText = 'block-size: 40px';
		const note = document.createElement('div');
		note.className = 'disclosure note';
		const row = document.createElement('label');
		row.className = 'check-row';
		const tick = document.createElement('input');
		tick.type = 'checkbox';
		const words = document.createElement('span');
		words.textContent = 'Add a note';
		row.appendChild(tick);
		row.appendChild(words);
		const body = document.createElement('div');
		body.className = 'disclosure-body';
		const inner = document.createElement('div');
		inner.className = 'disclosure-inner';
		const field = document.createElement('textarea');
		field.rows = 3;
		inner.appendChild(field);
		body.appendChild(inner);
		note.appendChild(row);
		note.appendChild(body);
		node.appendChild(before);
		node.appendChild(note);
		wrapper.appendChild(node);

		const sheet = new CSSStyleSheet();
		sheet.replaceSync(layoutStyles);
		document.adoptedStyleSheets = [sheet];
		document.body.appendChild(wrapper);
		return { row, body, before };
	}

	// the revealed field belongs to the tick that revealed it, and a step's worth of rhythm between
	// the two reads as a second thing rather than as the disclosure opening. the two are one item in
	// the step for exactly that reason: the step's gap falls above the pair and never inside it.
	it('opens the field closer to its tick than the step keeps its own groups', () => {
		const { row, body, before } = step();

		const inside = body.getBoundingClientRect().top - row.getBoundingClientRect().bottom;
		const between = row.getBoundingClientRect().top - before.getBoundingClientRect().bottom;

		expect(between).toBeGreaterThan(0);
		expect(inside).toBeLessThan(between);
	});
});

describe('the two ticks a step ends on', () => {
	type Tick = {
		readonly words: HTMLElement;
		readonly field: HTMLElement;
		/** the words of the last consent row under the field, where the body holds any. */
		readonly lastConsent: HTMLElement | null;
	};

	/**
	 * one disclosure, as ../views.ts builds it: the tick, and the body it reveals — with the note's
	 * consent rows under its field when `consent` names them.
	 */
	function disclosure(
		kind: string,
		says: string,
		open: boolean,
		consent: readonly string[] = []
	): Tick & { node: HTMLElement } {
		const node = document.createElement('div');
		node.className = `disclosure ${kind}`;
		const row = document.createElement('label');
		row.className = 'check-row';
		const tick = document.createElement('input');
		tick.type = 'checkbox';
		const words = document.createElement('span');
		words.textContent = says;
		row.appendChild(tick);
		row.appendChild(words);
		const body = document.createElement('div');
		body.className = 'disclosure-body';
		body.hidden = !open;
		const inner = document.createElement('div');
		inner.className = 'disclosure-inner';
		const field = document.createElement('textarea');
		field.rows = 3;
		inner.appendChild(field);
		let lastConsent: HTMLElement | null = null;
		if (consent.length > 0) {
			const rows = document.createElement('div');
			rows.className = 'consent';
			consent.forEach((said, at) => {
				const asked = document.createElement('label');
				asked.className = at === 0 ? 'check-row' : 'check-row sub';
				const box = document.createElement('input');
				box.type = 'checkbox';
				lastConsent = document.createElement('span');
				lastConsent.textContent = said;
				asked.appendChild(box);
				asked.appendChild(lastConsent);
				rows.appendChild(asked);
			});
			inner.appendChild(rows);
		}
		body.appendChild(inner);
		node.appendChild(row);
		node.appendChild(body);
		return { node, words, field, lastConsent };
	}

	/**
	 * the tail of the amount step as ../views.ts assembles it: the amount block, the two disclosures
	 * as siblings of it, and the button under them.
	 *
	 * the tokens are set on the wrapper rather than taken from ../styles/tokens.css, whose `:host`
	 * block matches nothing here. what is under test is which gaps the step spends where, not the
	 * number any of them is.
	 *
	 * both sheets are adopted, in the order ../element.ts adopts them: the box a disclosure reveals
	 * is a grid row drawn in ./parts.css and the field inside it is what this measures from, so a
	 * card holding only ./layout.css would be measured down a stray line-box of its own.
	 */
	function tail(
		opened: 'none' | 'note',
		consent: readonly string[] = []
	): {
		before: HTMLElement;
		after: HTMLElement;
		note: Tick;
		tribute: Tick;
	} {
		const wrapper = document.createElement('div');
		wrapper.style.cssText =
			'inline-size: 400px; --_sp2: 0.5rem; --_sp3: 0.75rem; --_sp4: 1rem; --_sp5: 1.25rem;' +
			' --_root-size: 1rem; --_row-min: 44px; --_t-xs: 0.75rem; --_t-sm: 0.875rem; --_box: 1.15em;' +
			' --_lh-body: 1.5; line-height: var(--_lh-body);';

		const node = document.createElement('div');
		node.className = 'step';
		const before = document.createElement('div');
		before.style.cssText = 'block-size: 40px';
		const after = document.createElement('div');
		after.style.cssText = 'block-size: 44px';
		const note = disclosure('note', 'Add a note', opened === 'note', consent);
		const tribute = disclosure('tribute', 'Dedicate this gift', false);
		node.appendChild(before);
		node.appendChild(note.node);
		node.appendChild(tribute.node);
		node.appendChild(after);
		wrapper.appendChild(node);

		const paint = new CSSStyleSheet();
		paint.replaceSync(partStyles);
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(layoutStyles);
		document.adoptedStyleSheets = [paint, sheet];
		document.body.appendChild(wrapper);
		return { before, after, note, tribute };
	}

	// the two ticks are a pair, and a step that spends the same gap everywhere does not read as
	// one: each row's own slack stacks on top of the step's gap between them, so the two optional
	// asks sit further apart from each other than either sits from the step's own controls.
	it('sets the pair closer to each other than to the step around them', () => {
		const { before, after, note, tribute } = tail('none');

		const inside = between(note.words, tribute.words);

		expect(inside).toBeLessThan(between(before, note.words));
		expect(inside).toBeLessThan(between(tribute.words, after));
	});

	// and how close, which is what #114 drifted: the rows overlap by a `--_sp4` of their slack, so
	// one line of words stands 28px from the next rather than a whole 44px row, and the pair reads as
	// one group rather than as two rows a target apart.
	it('stands the pair’s words a row less a `--_sp4` apart', () => {
		const { note, tribute } = tail('none');
		const pitch =
			tribute.words.getBoundingClientRect().top - note.words.getBoundingClientRect().top;

		expect(pitch).toBeCloseTo(44 - 16, 0);
	});

	// and the targets survive it: the later row takes the strip the two overlap in, and the earlier
	// one reaches the same strip up into the step's gap, so each is a full `--_row-min` to a pointer
	// and neither takes a pixel of the other's.
	it('keeps both ticks a full row tall to a pointer, neither reaching the other', () => {
		const { before, note, tribute } = tail('none');
		const noteRow = note.words.closest('label') as HTMLElement;
		const tributeRow = tribute.words.closest('label') as HTMLElement;
		const x = noteRow.getBoundingClientRect().left + 120;
		/** the rows a press at each pixel row from `top` to `bottom` lands on, counted by row. */
		const hits = (top: number, bottom: number) => {
			const count = new Map<HTMLElement | null, number>();
			for (let y = Math.ceil(top); y < bottom; y += 1) {
				const hit =
					(document.elementFromPoint(x, y) as HTMLElement | null)?.closest('label') ?? null;
				count.set(hit, (count.get(hit) ?? 0) + 1);
			}
			return count;
		};
		const span = hits(
			before.getBoundingClientRect().bottom,
			tributeRow.getBoundingClientRect().bottom
		);

		// a pixel either way for layout landing between device pixels.
		expect(span.get(noteRow)).toBeGreaterThanOrEqual(43);
		expect(span.get(tributeRow)).toBeGreaterThanOrEqual(43);
		expect(document.elementFromPoint(x, before.getBoundingClientRect().bottom - 1)).toBe(before);
	});

	// and the case the pair costs: with the step's gap gone from between them, a disclosure the
	// donor opened would leave the next tick one slack under the field it revealed, reading as
	// part of the block that was just opened rather than as the next ask.
	it('puts the step’s own rhythm back under a disclosure the donor opened', () => {
		const { before, note, tribute } = tail('note');

		expect(between(note.field, tribute.words)).toBeCloseTo(between(before, note.words), 0);
	});

	// an opened note that ends on its consent ticks ends on a row's slack rather than on a field's
	// edge: the step put back under a field, stacked on that slack, stood the next ask further from
	// the last consent tick than from the field it would otherwise follow.
	const CONSENTS = [
		['the consent to show the note', ['Show my note on Harbor Light’s page']],
		[
			'the consent and its anonymous row',
			['Show my note on Harbor Light’s page', 'Show it as Anonymous']
		]
	] as const;
	// layout lands on fractions of a pixel, so a gap the CSS means to equal another may measure a
	// hair either side of it.
	const SUBPIXEL = 0.5;

	it.each(CONSENTS)(
		'stands the next ask off %s no further than off an opened field',
		(_, consent) => {
			const { note, tribute } = tail('note', [...consent]);
			const { note: plain, tribute: plainTribute } = tail('note');
			if (note.lastConsent === null) throw new Error('the note drew no consent row');

			expect(between(note.lastConsent, tribute.words)).toBeLessThanOrEqual(
				between(plain.field, plainTribute.words) + SUBPIXEL
			);
		}
	);

	// and still a step apart: the next ask is not one more consent row.
	it.each(CONSENTS)(
		'keeps the next ask off %s further than the closed pair stand',
		(_, consent) => {
			const { note, tribute } = tail('note', [...consent]);
			const { note: closed, tribute: closedTribute } = tail('none');
			if (note.lastConsent === null) throw new Error('the note drew no consent row');

			expect(between(note.lastConsent, tribute.words)).toBeGreaterThan(
				between(closed.words, closedTribute.words) + SUBPIXEL
			);
		}
	);
});

describe('the tribute’s first line', () => {
	/** the interior a 375px page leaves this card, which is the width the row is decided at. */
	const PHONE = '335px';
	/** past `24em`, where the card states it can hold two boxes on a line. */
	const PAIRED = '400px';

	/**
	 * the kind, the name and the sentence under them, as ../views.ts builds them: three children of
	 * one grid, with the hidden labels out of flow beside them.
	 *
	 * the wrapper is the card's own container rather than a plain box, because where the name is
	 * drawn is a `@container donate` question and a wrapper that names no container answers it the
	 * same way at every width.
	 */
	function dedication(
		width: string,
		kind: 'honor' | 'memory' = 'honor'
	): {
		row: HTMLElement;
		select: HTMLElement;
		chosen: () => HTMLElement | null;
		name: HTMLElement;
		message: HTMLElement;
	} {
		const wrapper = document.createElement('div');
		wrapper.style.cssText =
			`container-type: inline-size; container-name: donate; inline-size: ${width};` +
			' font-size: 16px; --_sp2: 0.5rem; --_sp3: 0.75rem; --_row-min: 44px;';

		const node = document.createElement('div');
		node.className = 'dedication';
		const box = createSelect(document, 'tribute-kind', 'How this gift is dedicated', true);
		box.update({
			value: kind,
			options: [
				{ value: 'honor', label: 'In honor of' },
				{ value: 'memory', label: 'In memory of' }
			],
			onChange: () => {}
		});
		stops.push(() => box.stop());
		const select = box.trigger;
		const name = document.createElement('input');
		name.placeholder = 'Their name';
		const message = document.createElement('p');
		message.className = 'message';
		message.textContent = 'Enter their name';
		node.appendChild(box.label);
		node.appendChild(select);
		node.appendChild(box.list);
		node.appendChild(name);
		node.appendChild(message);
		wrapper.appendChild(node);

		const sheet = new CSSStyleSheet();
		sheet.replaceSync(layoutStyles);
		document.adoptedStyleSheets = [sheet];
		document.body.appendChild(wrapper);
		return {
			row: node,
			select,
			chosen: () => select.querySelector<HTMLElement>('[data-chosen]'),
			name,
			message
		};
	}

	/**
	 * the same container, holding the pair of equals under `Your name` — as ../views.ts builds it,
	 * using the registry's `input-group-css` pair grid (`.ds-input-group-fieldset`,
	 * `.ds-input-group-legend`, `.ds-input-group.ds-input-group-pair`, `.ds-group-item`,
	 * `.ds-float-box`).
	 *
	 * `refused` is which of the two is carrying a sentence, which is the state the pair is read at:
	 * one column holding a box and a sentence, the other holding a box alone.
	 */
	function names(
		width: string,
		refused?: 'last',
		rootFontSize = '16px',
		cardFontSize = rootFontSize === '10px' ? '15px' : '16px'
	): { first: HTMLElement; last: HTMLElement; refusal: HTMLElement; fieldset: HTMLElement } {
		document.documentElement.style.fontSize = rootFontSize;
		const wrapper = document.createElement('div');
		wrapper.style.cssText =
			`container-type: inline-size; container-name: donate; inline-size: ${width};` +
			` font-size: ${cardFontSize}; --_root-size: ${cardFontSize}; --ds-rem: ${cardFontSize};` +
			' --_sp1: 0.25em; --_sp2: 0.5em; --_sp3: 0.75em; --_sp5: 1.25em;' +
			' --_inset: calc(var(--_root-size) * 1.25); --_inset-wide: calc(var(--_root-size) * 1.75);' +
			' --_t-xs: 0.75em; --_t-md: 1em; --_lh-tight: 1.25;' +
			' --_border: 1px; --_r-in: 6px; --radius: 6px; --_row-min: 44px;';
		const body = document.createElement('div');
		body.className = 'card-body';
		const group = document.createElement('fieldset');
		group.className = 'ds-input-group-fieldset';
		const legend = document.createElement('legend');
		legend.className = 'ds-input-group-legend';
		legend.setAttribute('part', 'label');
		legend.textContent = 'Your name';
		group.appendChild(legend);
		const node = document.createElement('div');
		node.className = 'ds-input-group ds-input-group-pair';
		const items: HTMLElement[] = [];
		const boxes = ['First name', 'Last name'].map((words) => {
			const item = document.createElement('div');
			item.className = 'ds-group-item';
			const floatBox = document.createElement('div');
			floatBox.className = 'ds-float-box';
			const input = document.createElement('input');
			input.className = 'ds-float-input';
			input.setAttribute('part', 'field');
			input.setAttribute('placeholder', ' ');
			input.setAttribute('data-manual-invalid', '');
			const label = document.createElement('label');
			label.className = 'ds-float-label';
			label.setAttribute('part', 'label');
			label.textContent = words;
			floatBox.append(input, label);
			const message = document.createElement('p');
			message.className = 'ds-field-err message';
			message.textContent = 'required';
			message.hidden = true;
			item.append(floatBox, message);
			node.appendChild(item);
			items.push(item);
			return floatBox;
		});
		const first = boxes[0] as HTMLElement;
		const last = boxes[1] as HTMLElement;
		const refusal = (items[1] as HTMLElement).lastElementChild as HTMLElement;
		if (refused === 'last') refusal.hidden = false;
		group.appendChild(node);
		body.appendChild(group);
		wrapper.appendChild(body);

		const registry = new CSSStyleSheet();
		registry.replaceSync(`${fieldStyles}\n${inputGroupStyles}`);
		const paint = new CSSStyleSheet();
		paint.replaceSync(partStyles);
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(layoutStyles);
		document.adoptedStyleSheets = [registry, paint, sheet];
		document.body.appendChild(wrapper);
		return { first, last, refusal, fieldset: group };
	}

	/** the registry's own pair breakpoint, `20rem`, on a host root of `root`. */
	const registryEdge = (root: string) => 20 * parseFloat(root);

	// on a 375px viewport (335px card), `.card-body`'s `--_inset` puts `.ds-input-group-fieldset`
	// under 20rem (320px); querying `donate` in `em` keeps `Your name` 2-column there while
	// preventing a shrunk 10px host root from triggering 2 columns early. the edge is 20 times the
	// card's clamped root (`--_root-size` in ./tokens.css): 320px on a 16px host root, and 300px on
	// a 10px one, where the card stands at the clamp's 15px floor.
	//
	// `clears` is whether the fieldset is as wide as the registry's own `20rem` query: on a 16px root
	// it never is, so a paired row there is this file's `em` rule at work; on a 10px root it always
	// is, so a stacked row there is the reset by order holding.
	it.each([
		{ width: '320px', root: '16px', clears: false },
		{ width: PHONE, root: '16px', clears: false },
		{ width: '300px', root: '10px', clears: true },
		{ width: PHONE, root: '10px', clears: true }
	])('pairs the two name boxes at $width under a $root host root', ({ width, root, clears }) => {
		const { first, last, fieldset } = names(width, undefined, root);

		expect(fieldset.getBoundingClientRect().width >= registryEdge(root)).toBe(clears);
		expect(last.getBoundingClientRect().top).toBe(first.getBoundingClientRect().top);
		expect(last.getBoundingClientRect().left).toBeGreaterThan(first.getBoundingClientRect().right);
	});

	it.each([
		{ width: '319px', root: '16px', clears: false },
		{ width: '299px', root: '10px', clears: true }
	])('stacks the two name boxes at $width under a $root host root', ({ width, root, clears }) => {
		const { first, last, fieldset } = names(width, undefined, root);

		expect(fieldset.getBoundingClientRect().width >= registryEdge(root)).toBe(clears);
		expect(last.getBoundingClientRect().top).toBeGreaterThan(first.getBoundingClientRect().bottom);
		expect(last.getBoundingClientRect().left).toBe(first.getBoundingClientRect().left);
	});

	// the remainder is what the name is left holding, and on a phone it is not worth a line: the
	// select takes the better part of half the row and the name gets what is under 150px of it, for
	// text a donor typed and an `<input>` will not wrap. so it drops to a row of its own and takes
	// the width the sentence under it already takes.
	it('gives the honoree the whole row at the narrowest card', () => {
		const { row, select, name } = dedication(PHONE);
		const kind = select.getBoundingClientRect();
		const honoree = name.getBoundingClientRect();

		expect(honoree.width).toBeCloseTo(row.getBoundingClientRect().width, 0);
		expect(honoree.top).toBeGreaterThanOrEqual(kind.bottom);
	});

	// and the select is not what gave: it keeps the intrinsic track above the name rather than
	// stretching into a second question, and it is the same track that keeps `In memory of` whole.
	// a truncated option would be the fix that traded one unreadable string for another.
	it('leaves the kind at its own measure, undertruncated, on that same card', () => {
		const { row, select, chosen } = dedication(PHONE, 'memory');
		const words = chosen();

		expect(words?.textContent).toBe('In memory of');
		expect(words?.scrollWidth).toBe(words?.clientWidth);
		expect(select.getBoundingClientRect().width).toBeLessThan(row.getBoundingClientRect().width);
	});

	// the box is as wide as its longest option whichever is chosen, so the name beside it holds
	// still when the donor changes the kind.
	it('draws the kind at one width whichever option it holds', () => {
		const honor = dedication(PAIRED, 'honor').select.getBoundingClientRect().width;
		document.body.replaceChildren();
		const memory = dedication(PAIRED, 'memory').select.getBoundingClientRect().width;

		expect(honor).toBe(memory);
	});

	// the two are one sentence — `In honor of` starts it and the name finishes it — so where the
	// card can hold both they share a line. `24em` is the width this file already states for the
	// tribute's notify pair (`.names` in ./layout.css), which a lightweight DOM lays out as neither.
	it('puts the two back on one line once the card can hold them', () => {
		const { select, name } = dedication(PAIRED);
		const kind = select.getBoundingClientRect();
		const honoree = name.getBoundingClientRect();

		expect(honoree.top).toBe(kind.top);
		expect(honoree.left).toBeGreaterThan(kind.right);
	});

	// the pair is unequal where `.ds-input-group-pair` is not, so keeping the 24em breakpoint is
	// only sound if the name is never drawn narrower here than a `Your name` field is at the same
	// width. measured rather than reasoned about: the select's measure is the browser's and no
	// arithmetic here predicts it.
	it('never pairs the name narrower than the Your name pair does at the same width', () => {
		const { name } = dedication(PAIRED);
		const honoree = name.getBoundingClientRect().width;
		document.body.replaceChildren();
		const { first } = names(PAIRED);

		expect(honoree).toBeGreaterThanOrEqual(first.getBoundingClientRect().width);
	});

	// one of the pair refused and the other not. `align-items: flex-start` on `.ds-input-group-pair`
	// keeps the sibling `.ds-float-box` fixed at 56px rather than stretching it to match the column
	// carrying the per-box `.ds-field-err`.
	it('leaves the pair level when one of the two is refused', () => {
		const { first, last, refusal } = names(PAIRED, 'last');
		const empty = first.getBoundingClientRect();
		const marked = last.getBoundingClientRect();

		expect(refusal.hidden).toBe(false);
		expect(marked.height).toBeCloseTo(56, 1);
		expect(marked.height).toBe(empty.height);
		expect(marked.top).toBe(empty.top);
	});

	// the sentence refuses the name, so on the paired line it stands in the name's column, under the
	// box it is about, rather than starting under the kind beside it.
	it('starts the refusal under the name it refuses, in the name’s own column', () => {
		const { name, message } = dedication(PAIRED);
		const words = message.getBoundingClientRect();
		const box = name.getBoundingClientRect();

		expect(words.left).toBe(box.left);
		expect(words.right).toBe(box.right);
		expect(words.top).toBeGreaterThanOrEqual(box.bottom);
	});
});

describe('the notify press under the honoree', () => {
	/**
	 * the tribute opened, as ../views.ts assembles it: the dedication block, and under it, in the
	 * block's own gap, the press that opens the notify pair.
	 *
	 * both sheets are adopted, in the order ../element.ts adopts them, because the two halves of
	 * what is measured sit in different files — the press's own size and its target floor are drawn
	 * in ./parts.css and the take-back that lifts it under the honoree is here, so a card holding
	 * one of them measures a press no donor is ever shown.
	 *
	 * the card's own font-size is the parameter: the press's size is floored under it (./parts.css)
	 * while the block's gap keeps following it, so what the take-back is spent out of and what it is
	 * measured off part company at the bottom of the clamp band ../styles/tokens.css holds the card
	 * in.
	 */
	function opened(cardFontSize: string): { honoree: HTMLElement; press: HTMLElement } {
		const wrapper = document.createElement('div');
		wrapper.style.cssText =
			'container-type: inline-size; container-name: donate; inline-size: 400px;' +
			` font-size: ${cardFontSize}; --_root-size: ${cardFontSize};` +
			' line-height: var(--_lh-body); --_lh-body: 1.5;' +
			' --_sp1: 0.25em; --_sp2: 0.5em; --_sp3: 0.75em; --_t-xs: 0.75em; --_row-min: 44px;';

		const node = document.createElement('div');
		node.className = 'disclosure tribute';
		const body = document.createElement('div');
		body.className = 'disclosure-body';
		const inner = document.createElement('div');
		inner.className = 'disclosure-inner';

		const honoree = document.createElement('div');
		honoree.className = 'dedication';
		const kind = document.createElement('select');
		const option = document.createElement('option');
		option.textContent = 'In honor of';
		kind.appendChild(option);
		const name = document.createElement('input');
		name.placeholder = 'Their name';
		const message = document.createElement('p');
		message.className = 'message';
		message.textContent = 'Enter their name';
		honoree.appendChild(kind);
		honoree.appendChild(name);
		honoree.appendChild(message);

		const row = document.createElement('div');
		row.className = 'field-row';
		const press = document.createElement('button');
		press.type = 'button';
		press.setAttribute('part', 'action-quiet');
		press.textContent = '+ Notify recipient';
		row.appendChild(press);

		inner.appendChild(honoree);
		inner.appendChild(row);
		body.appendChild(inner);
		node.appendChild(body);
		wrapper.appendChild(node);

		const paint = new CSSStyleSheet();
		paint.replaceSync(partStyles);
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(layoutStyles);
		document.adoptedStyleSheets = [paint, sheet];
		document.body.appendChild(wrapper);
		return { honoree, press };
	}

	// the press stands at `--_row-min` with its words centred in that box, and takes the slack over
	// them back off the block's gap so the words read the block's own step. what the take-back may
	// never do is outrun the gap it is spent out of: the press is set smaller than the card's text
	// and the gap is not, so its slack outgrows the gap at the bottom of the band and the target box
	// comes to stand over the box above it — where a finger reaching the press lands in the honoree
	// field instead.
	it('never lifts the press’s target box into the honoree’s', () => {
		const cards = ['15px', '16px', '18px'].map((size) => {
			document.body.replaceChildren();
			const { honoree, press } = opened(size);
			return {
				size,
				into: honoree.getBoundingClientRect().bottom - press.getBoundingClientRect().top
			};
		});

		expect(cards.filter((card) => card.into > 0)).toEqual([]);
	});
});

// the tribute's notify pair (`#tribute-notify` in ../views.ts): stacked on a phone and sharing one
// line from `24em` (`.names` in ./layout.css), which is 384px on the card's 16px root. a block box
// in place of that grid stacks the two at every width, and a lightweight DOM lays out neither.
describe('the tribute’s notify pair', () => {
	/**
	 * the pair as ../views.ts builds it: `.names` holding two ordinary rows, each a hidden label, the
	 * registry's text box and the sentence under it, inside the card's own container.
	 */
	function notify(width: string): { name: HTMLElement; email: HTMLElement } {
		const wrapper = document.createElement('div');
		wrapper.style.cssText =
			`container-type: inline-size; container-name: donate; inline-size: ${width};` +
			' font-size: 16px; --_root-size: 16px; --ds-rem: 16px;' +
			' --_sp1: 0.25em; --_sp2: 0.5em; --_sp3: 0.75em; --_t-xs: 0.75em; --_row-min: 44px;';
		const pair = document.createElement('div');
		pair.className = 'names';
		pair.id = 'tribute-notify';
		const [name, email] = [
			{ id: 'tribute-notify-name', words: 'Name of the person to tell', hint: 'Name' },
			{
				id: 'tribute-notify-email',
				words: 'Email address of the person to tell',
				hint: 'Email'
			}
		].map(({ id, words, hint }) => {
			const row = document.createElement('div');
			row.className = 'field-row';
			const label = document.createElement('label');
			label.className = 'vh';
			label.setAttribute('part', 'label');
			label.htmlFor = id;
			label.textContent = words;
			const input = document.createElement('input');
			input.id = id;
			input.className = 'ds-field-input';
			input.setAttribute('part', 'field');
			input.placeholder = hint;
			const message = document.createElement('p');
			message.className = 'message';
			message.id = `${id}-problem`;
			message.hidden = true;
			row.append(label, input, message);
			pair.appendChild(row);
			return input;
		});
		wrapper.appendChild(pair);

		const registry = new CSSStyleSheet();
		registry.replaceSync(fieldStyles);
		const paint = new CSSStyleSheet();
		paint.replaceSync(partStyles);
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(layoutStyles);
		document.adoptedStyleSheets = [registry, paint, sheet];
		document.body.appendChild(wrapper);
		return { name: name as HTMLElement, email: email as HTMLElement };
	}

	// 335px is the interior a 375px page leaves the card.
	it.each(['335px', '383px'])('stacks the email box under the name box at %s', (width) => {
		const { name, email } = notify(width);
		const named = name.getBoundingClientRect();
		const addressed = email.getBoundingClientRect();

		expect(addressed.top).toBeGreaterThan(named.bottom);
		expect(addressed.left).toBe(named.left);
	});

	it.each(['384px', '400px'])('puts the email box beside the name box at %s', (width) => {
		const { name, email } = notify(width);
		const named = name.getBoundingClientRect();
		const addressed = email.getBoundingClientRect();

		expect(addressed.top).toBe(named.top);
		expect(addressed.left).toBeGreaterThan(named.right);
	});
});
