import { describe, expect, it } from 'vitest';
import { PAYMENT_ROW, stripeAppearance, type TokenReader } from '../styles/appearance';
import partStyles from '../styles/parts.css?inline';
import rowStyles from '../styles/rows.css?inline';
import tokenStyles from '../styles/tokens.css?inline';
import { createRows } from './rows';
import { PROVIDER_NAME_OFFSET_PX } from './rows.measured';

// what makes the rows this module draws one list with the ones the provider paints inside its own
// frame, held where a commit can see it.
//
// the two halves are drawn by code that cannot see each other: ../styles/rows.css draws ours in a
// shadow root on this page, and ../styles/appearance.ts sends the provider a set of lengths and
// grounds its own stylesheet spends inside an iframe on its origin. so the tie between them is read
// here off what each side states: our sheet as the row adopts it, and the appearance object over a
// resolved cascade. the browser pool measures the drawn row (`a payment row drawn beside the
// provider's frame` in ../styles/parts.browser.spec.ts).
//
// what this file takes on faith about the provider's side:
//
//  - the frame's root is the `fontSizeBase` we send, which is `--_t-sm` (`html { font-size:
//    var(--fontSizeBase) }` in the Payment Element's own stylesheet, the one https://js.stripe.com/v3/
//    names for that element).
//  - a rail's name starts `PROVIDER_NAME_OFFSET_PX` from the rail's padding edge at the default root
//    (./rows.measured.ts). it is measured rather than derived: the frame is cross-origin, so no
//    script of ours can query it, and the icon column that sets it is the provider's own, which no
//    appearance variable reaches (https://docs.stripe.com/elements/appearance-api lists what an
//    integrator may set: the label's colour, size and weight, and the item's box — never the icon).
//
// the rail's padding edge is ours, because `.AccordionItem` in ../styles/appearance.ts pays it the
// same `PAYMENT_ROW.padInline` ../styles/rows.css pads our heads by.

/** the `em` factor one token in ../styles/tokens.css is declared at. */
function em(name: string): number {
	const found = [...tokenStyles.matchAll(new RegExp(`${name}:\\s*([0-9.]+)em;`, 'g'))];
	if (found.length !== 1) throw new Error(`${name} is declared ${found.length} times as an em`);
	return Number(found[0]?.[1]);
}

/** a cascade that resolved, at the root the card clamps to by default. */
const ROOT_PX = 16;
const RESOLVED: Record<string, string> = {
	'--_a8': 'oklch(0.729 0.095 264)',
	'--_bad': 'rgb(206, 44, 49)',
	'--_bad-edge': 'rgb(235, 142, 144)',
	'--_border': '1px',
	'--_edge-control': 'oklch(0.853 0.011 280)',
	'--_focus-ring': 'oklch(0.729 0.095 264)',
	'--_focus-width': '1px',
	'--_n1': 'oklch(0.991 0.002 286)',
	'--_n8': 'oklch(0.794 0.015 278)',
	'--_n11': 'oklch(0.502 0.013 264)',
	'--_n12': 'oklch(0.241 0.009 248)',
	'--_p': 'oklch(0.45 0.13 264)',
	'--_r': '8px',
	'--_r-in': '4px',
	'--_sp1': '0.25em',
	'--_sp2': '0.5em',
	'--_sp3': '0.75em',
	'--_sp4': '1em',
	'--_sp5': '1.25em',
	'--_t-sm': '0.875em',
	'--_w-bold': '600',
	'font-family': 'system-ui, sans-serif',
	'font-size': `${ROOT_PX}px`
};

const read: TokenReader = (property) => RESOLVED[property] ?? '';

/**
 * the sheet one drawn row carries, read off the row rather than off the import — which is what
 * makes it the sheet ./rows.ts adopts rather than a file this spec went and read.
 *
 * the mount is never put on the page: a row is drawn into whatever node it is handed and adopts its
 * sheet as it is built, so nothing here needs a layout and nothing is left behind.
 */
function rowSheet(): CSSStyleSheet {
	const mount = document.createElement('div');
	const content = document.createElement('div');
	createRows(mount).draw('PayPal', 'paypal', content);
	const root = mount.firstElementChild?.shadowRoot;
	const sheet = root?.adoptedStyleSheets[0];
	if (sheet === undefined) throw new Error('the row adopted no sheet');
	return sheet;
}

function styleRules(sheet: CSSStyleSheet): { selector: string; style: CSSStyleDeclaration }[] {
	return [...sheet.cssRules].flatMap((rule) =>
		'selectorText' in rule
			? [{ selector: (rule as CSSStyleRule).selectorText, style: (rule as CSSStyleRule).style }]
			: []
	);
}

describe('the payment rows drawn beside the provider’s frame', () => {
	// every rail is a choice box, ours and the provider's alike: the white face, the outline that
	// finds a box at the structural weight, and the corner preset's control radius.
	it('draws a row as the box the provider draws a rail as', () => {
		const band = styleRules(rowSheet()).find(({ selector }) => selector === '.band')?.style;
		const rail = stripeAppearance(read).rules['.AccordionItem'];

		// the edge is read off the sheet's source: a lightweight DOM splits a shorthand holding a
		// `var()` into longhands it cannot fill, so the adopted rule no longer says what was written.
		expect(/^\.band \{[^}]*\bborder: ([^;]+);/m.exec(rowStyles)?.[1]).toBe(
			`var(--_border) solid var(${PAYMENT_ROW.edge})`
		);
		expect(rail?.border).toBe(`${RESOLVED['--_border']} solid ${RESOLVED[PAYMENT_ROW.edge]}`);
		expect(band?.getPropertyValue('border-radius')).toBe(`var(${PAYMENT_ROW.radius})`);
		expect(rail?.borderRadius).toBe(RESOLVED[PAYMENT_ROW.radius]);
		expect(band?.getPropertyValue('box-shadow')).toBe('');
		expect(rail?.boxShadow).toBe('none');
	});

	// and stood apart from the next by the item gap: inside the provider's frame by its own spacing
	// variable, and between ours by the band's own margin after the first row in a node
	// (../embed/surface.ts spaces one adapter's node from the next by the same step).
	it('stands one row the item gap under the next', () => {
		const spaced = styleRules(rowSheet()).find(
			({ selector }) => selector === ':host(:not(:first-child)) .band'
		);

		expect(spaced?.style.getPropertyValue('margin-block-start')).toBe(`var(${PAYMENT_ROW.gap})`);
		expect(stripeAppearance(read).variables.accordionItemSpacing).toBe(
			`${em(PAYMENT_ROW.gap) * ROOT_PX}px`
		);
	});

	// the pads and grounds both kinds of row are drawn in, read by ours off the sheet and by the
	// provider's off the appearance object, and each held to `PAYMENT_ROW` in ../styles/appearance.ts.
	it('pays the rail’s own padding on both sides of the frame', () => {
		const head = styleRules(rowSheet()).find(({ selector }) => selector === '.head');
		const rail = stripeAppearance(read).rules['.AccordionItem'];

		expect(head?.style.getPropertyValue('padding')).toBe(
			`var(${PAYMENT_ROW.padBlock}) var(${PAYMENT_ROW.padInline})`
		);
		expect(rail?.paddingTop).toBe(`${em(PAYMENT_ROW.padBlock) * ROOT_PX}px`);
		expect(rail?.paddingBottom).toBe(`${em(PAYMENT_ROW.padBlock) * ROOT_PX}px`);
		expect(rail?.paddingLeft).toBe(`${em(PAYMENT_ROW.padInline) * ROOT_PX}px`);
		expect(rail?.paddingRight).toBe(`${em(PAYMENT_ROW.padInline) * ROOT_PX}px`);
	});

	// one face open, closed and under a pointer, on both sides of the frame: what moves is the edge,
	// from step 7 to 8 under a pointer, the brand's step 8 on the open row, and held there under a
	// pointer.
	it('holds the face and steps the edge, open, closed and under a pointer', () => {
		const rules = styleRules(rowSheet());
		const spent = (selector: string, property: string) =>
			rules.find((rule) => rule.selector === selector)?.style.getPropertyValue(property);
		const card = /\[part~='card'\]\s*\{[^}]*?\bbackground:\s*var\((--_[\w-]+)\)/.exec(
			partStyles
		)?.[1];
		const provider = stripeAppearance(read).rules;

		expect(card).toBe(PAYMENT_ROW.ground);
		expect(spent('.band', 'background')).toBe(`var(${PAYMENT_ROW.ground})`);
		expect(spent('.head', 'background-color')).toMatch(/^(none|transparent)$/);
		for (const state of [
			'.AccordionItem',
			'.AccordionItem:hover',
			'.AccordionItem--selected',
			'.AccordionItem--selected:hover'
		]) {
			expect(provider[state]?.backgroundColor).toBe(RESOLVED[PAYMENT_ROW.ground]);
		}

		expect(spent('.band:hover', 'border-color')).toBe(`var(${PAYMENT_ROW.edgeHover})`);
		expect(provider['.AccordionItem:hover']?.borderColor).toBe(RESOLVED[PAYMENT_ROW.edgeHover]);
		expect(spent('.band.open', 'border-color')).toBe(`var(${PAYMENT_ROW.chosenEdge})`);
		expect(provider['.AccordionItem--selected']?.borderColor).toBe(
			RESOLVED[PAYMENT_ROW.chosenEdge]
		);
		expect(spent('.band.open:hover', 'border-color')).toBe(`var(${PAYMENT_ROW.chosenEdge})`);
		expect(provider['.AccordionItem--selected:hover']?.borderColor).toBe(
			RESOLVED[PAYMENT_ROW.chosenEdge]
		);
	});

	// one ring on a Tab through the list: the plain ring hugging a closed box's edge, and on the open
	// one a band of the face against the brand's edge with the ring outside it.
	it('rings a focused row the way the provider’s rail is rung', () => {
		const rules = styleRules(rowSheet());
		const spent = (selector: string) =>
			rules.find((rule) => rule.selector === selector)?.style.getPropertyValue('box-shadow');
		const provider = stripeAppearance(read).rules;
		const ring = RESOLVED['--_focus-ring'];
		const face = RESOLVED[PAYMENT_ROW.ground];

		expect(spent('.band:has(.head:focus-visible)')).toBe(
			'0 0 0 var(--_focus-width) var(--_focus-ring)'
		);
		expect(provider['.AccordionItem:focus-visible']?.boxShadow).toBe(`0 0 0 1px ${ring}`);
		expect(spent('.band.open:has(.head:focus-visible)')?.replace(/\s+/g, ' ')).toBe(
			`0 0 0 var(--_border) var(${PAYMENT_ROW.ground}), 0 0 0 calc(var(--_border) + var(--_focus-width)) var(--_focus-ring)`
		);
		expect(provider['.AccordionItem--selected:focus-visible']?.boxShadow).toBe(
			`0 0 0 1px ${face}, 0 0 0 2px ${ring}`
		);
	});

	// and the name lands where the provider lands its rails', `PROVIDER_NAME_OFFSET_PX` in
	// ./rows.measured.ts, against our own mark plus the head's gap. the mark is at the name's size and
	// the gap at the head's own, the card's root — built out of different tokens at different sizes,
	// and held to the pixel the measurement carries.
	it('stands the name where a rail stands its own', () => {
		const rowPx = em('--_t-sm') * ROOT_PX;
		const rules = styleRules(rowSheet());
		const spent = (selector: string, property: string) => {
			const value = rules
				.find((rule) => rule.selector === selector)
				?.style.getPropertyValue(property);
			const token = value?.match(/^var\((--_[\w-]+)\)$/)?.[1];
			if (token === undefined) throw new Error(`${selector} spends ${property} as ${value}`);
			return em(token);
		};
		const ours = em('--_glyph-beside') * rowPx + spent('.head', 'gap') * ROOT_PX;

		expect(stripeAppearance(read).variables.fontSizeBase).toBe(`${rowPx}px`);
		expect(Math.abs(ours - PROVIDER_NAME_OFFSET_PX)).toBeLessThanOrEqual(1);
	});
});

// the card is inside a page it does not own, and every landmark it adds is one a reader of that
// page has to step past: a role written out or an element that carries one implicitly.
describe('a payment row as a reader meets it', () => {
	// one of these with a role written on it has that role instead, and the `[role]` query reads it.
	const LANDMARK_ELEMENTS =
		':is(header, footer, aside, form, main, nav, section, search):not([role])';
	const LANDMARKS = [
		'banner',
		'complementary',
		'contentinfo',
		'form',
		'main',
		'navigation',
		'region',
		'search'
	];

	it('adds no landmark to the page, open or closed, and names its panel by its head', () => {
		const mount = document.createElement('div');
		const row = createRows(mount).draw('PayPal', 'paypal', document.createElement('div'));
		const root = mount.firstElementChild?.shadowRoot;
		const landmarks = () => [
			...[...(root?.querySelectorAll('[role]') ?? [])]
				.map((node) => node.getAttribute('role'))
				.filter((role) => LANDMARKS.includes(role ?? '')),
			...[...(root?.querySelectorAll(LANDMARK_ELEMENTS) ?? [])].map((node) => node.localName)
		];

		expect(landmarks()).toEqual([]);
		row.expand();
		expect(landmarks()).toEqual([]);

		const panel = root?.getElementById('panel');
		expect(panel?.getAttribute('role')).toBe('group');
		expect(root?.getElementById(panel?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(
			'PayPal'
		);
	});
});

// a row that is the box's only one stands: drawn as what it holds, open for as long as it stands,
// and closed again only by being erased (`stand` in ./rows.ts).
describe('a payment row standing alone', () => {
	function standing() {
		const mount = document.createElement('div');
		document.body.appendChild(mount);
		const toggles: boolean[] = [];
		const rows = createRows(mount);
		const row = rows.draw('IRA (QCD)', 'ira_qcd', document.createElement('div'), (open) =>
			toggles.push(open)
		);
		const root = mount.firstElementChild?.shadowRoot as ShadowRoot;
		const parts = {
			band: root.querySelector('.band') as HTMLElement,
			head: root.getElementById('head') as HTMLElement,
			panel: root.getElementById('panel') as HTMLElement
		};
		return { mount, rows, row, root, toggles, ...parts };
	}

	it('opens as it stands, says so once, and refuses to close while it stands', () => {
		const { row, band, panel, toggles, mount } = standing();

		row.stand(true);
		expect(band.classList.contains('alone')).toBe(true);
		expect(panel.hidden).toBe(false);
		expect(toggles).toEqual([true]);

		row.collapse();
		expect(panel.hidden).toBe(false);
		expect(toggles).toEqual([true]);
		mount.remove();
	});

	it('keeps its open state when stood down, and closes on the way out when erased standing', () => {
		const first = standing();
		first.row.stand(true);
		first.row.stand(false);
		expect(first.band.classList.contains('alone')).toBe(false);
		expect(first.panel.hidden).toBe(false);
		expect(first.toggles).toEqual([true]);
		first.mount.remove();

		const second = standing();
		second.row.stand(true);
		second.rows.erase(second.row);
		expect(second.toggles).toEqual([true, false]);
		second.mount.remove();
	});

	it('hands the caret from a head it hides to its panel, and back when it stands down', () => {
		const { row, root, head, panel, mount } = standing();
		head.focus();
		expect(root.activeElement).toBe(head);

		row.stand(true);
		expect(root.activeElement).toBe(panel);

		row.stand(false);
		expect(root.activeElement).toBe(head);
		expect(panel.hasAttribute('tabindex')).toBe(false);
		mount.remove();
	});
});
