import { describe, expect, it } from 'vitest';
import { APPEARANCE_INPUTS, stripeAppearance, type TokenReader } from './appearance';

// node pool, no browser. what is decidable here is the mapping — which token feeds which
// Stripe variable, what happens to a value that did not resolve, and the em-to-px conversion —
// all of which is arithmetic over strings. whether those tokens resolve to real colors in a
// real cascade is the browser pool's question, and ./tokens.browser.spec.ts drives this same
// function off one.

/**
 * a cascade that resolved cleanly, with the brand seeded and a 16px root.
 *
 * the brand is deliberately not the registered default, which is slate's step 12, and its step 9 is
 * not its step 8: a fixture where the solid and the edge step matched would pass every assertion
 * below with the fill feeding the focus ring or a chosen rail's edge, or the reverse.
 */
const RESOLVED: Record<string, string> = {
	'--_p': 'oklch(0.45 0.13 264)',
	'--_a8': 'oklch(0.729 0.095 264)',
	'--_focus-ring': 'oklch(0.729 0.095 264)',
	'--_n1': 'oklch(0.991 0.002 286)',
	'--_n8': 'oklch(0.794 0.015 278)',
	'--_n11': 'oklch(0.502 0.013 264)',
	'--_n12': 'oklch(0.241 0.009 248)',
	'--_edge-control': 'oklch(0.853 0.011 280)',
	'--_bad': 'rgb(206, 44, 49)',
	'--_bad-edge': 'rgb(235, 142, 144)',
	'--_r': '8px',
	'--_r-in': '4px',
	'--_border': '1px',
	'--_focus-width': '1px',
	'--_sp1': '0.25em',
	'--_sp2': '0.5em',
	'--_sp3': '0.75em',
	'--_sp4': '1em',
	'--_sp5': '1.25em',
	'--_t-sm': '0.875em',
	'--_w-bold': '600',
	'font-family': 'system-ui, sans-serif',
	'font-size': '16px'
};

/**
 * the rail's container off a cascade that resolved: a choice box, the white face inside the outline
 * that finds a box, at the control corner, and the room inside it.
 */
const RAIL = {
	boxShadow: 'none',
	border: '1px solid oklch(0.853 0.011 280)',
	borderRadius: '4px',
	backgroundColor: 'oklch(0.991 0.002 286)',
	paddingTop: '12px',
	paddingBottom: '12px',
	paddingLeft: '16px',
	paddingRight: '16px'
};

/** and off one that did not: the edge, corner, ground and pads are read from tokens, so only the refused lift is left. */
const RAIL_WITHOUT_ROOM = {
	boxShadow: 'none'
};

/** a reader over that cascade, with any property replaced or blanked for one test. */
function reader(overrides: Record<string, string> = {}): TokenReader {
	const table = { ...RESOLVED, ...overrides };
	return (property) => table[property] ?? '';
}

/** the same reader, recording what was asked for. */
function recordingReader(): { read: TokenReader; asked: string[] } {
	const asked: string[] = [];
	const inner = reader();
	return {
		asked,
		read: (property) => {
			asked.push(property);
			return inner(property);
		}
	};
}

describe('stripeAppearance', () => {
	it('maps the ramp onto the appearance Stripe accepts', () => {
		const appearance = stripeAppearance(reader());

		expect(appearance.theme).toBe('flat');
		expect(appearance.variables).toEqual({
			colorPrimary: 'oklch(0.45 0.13 264)',
			colorBackground: 'oklch(0.991 0.002 286)',
			colorText: 'oklch(0.241 0.009 248)',
			colorTextSecondary: 'oklch(0.502 0.013 264)',
			colorTextPlaceholder: 'oklch(0.502 0.013 264)',
			colorDanger: 'rgb(206, 44, 49)',
			fontFamily: 'system-ui, sans-serif',
			fontSizeBase: '14px',
			// the provider's own rail names, held at the size our rows draw theirs at rather than
			// scaled off the root above — otherwise the two kinds of row stop being one list.
			accordionItemLabelFontSize: '14px',
			borderRadius: '8px',
			spacingUnit: '4px',
			// the item gap: each rail is a box of its own, stood apart from the next by the step
			// the card's asks stand apart by.
			accordionItemSpacing: '20px',
			// a label over its box, at the gap the card's own labels are seen to stand at.
			labelSpacing: '8px',
			// and the gap over that label, wider, so it reads with the box under it.
			gridRowSpacing: '16px'
		});
		expect(appearance.rules).toEqual({
			// the control edge and the border weight are both read, so the card fields carry the
			// same frame the form's own fields do rather than a restatement of it.
			'.Input': {
				border: '1px solid oklch(0.853 0.011 280)',
				// the control corner the rail around it and the card's own fields are drawn at, rather
				// than the plane's corner `variables.borderRadius` carries.
				borderRadius: '4px',
				backgroundColor: 'oklch(0.991 0.002 286)',
				// the length `[part~='field']` in ./parts.css draws the card's own fields at, worn
				// here a second time: the box a donor types into is one size wherever it is painted.
				fontSize: '16px',
				// and the registry text box's own sum around it, so the card fields stand at the
				// height of the boxes beside them rather than the taller one the flat theme pads to.
				padding: '10px',
				lineHeight: '22.8571px'
			},
			// a refused field is drawn as the card's own refused field is: the danger edge and one
			// pixel of it inside, at rest rather than only under the pointer.
			'.Input--invalid': {
				borderColor: 'rgb(235, 142, 144)',
				boxShadow: 'inset 0 0 0 1px rgb(235, 142, 144)'
			},
			// the words under it are the body ink at the row's size, as under the card's own red boxes.
			'.Error': { color: 'oklch(0.241 0.009 248)', fontSize: '14px', lineHeight: '20px' },
			// a pointer over a field steps its outline from 7 to 8, as it does over the card's own.
			'.Input:hover': { borderColor: 'oklch(0.794 0.015 278)' },
			// and a refused field keeps its danger edge under the pointer, sent after the rule above
			// so the step along the ramp does not take it back.
			'.Input--invalid:hover': { borderColor: 'rgb(235, 142, 144)' },
			// each rail is a choice box of its own: the white face, the control outline, the
			// control corner, and no lift.
			'.AccordionItem': RAIL,
			// the open rail is the chosen one and is marked by the brand's step-8 edge on the same face.
			'.AccordionItem--selected': {
				borderColor: 'oklch(0.729 0.095 264)',
				backgroundColor: 'oklch(0.991 0.002 286)'
			},
			// a pointer steps a closed rail's edge from 7 to 8, the open one holds its step-8 edge,
			// and the face holds on both.
			'.AccordionItem:hover': {
				borderColor: 'oklch(0.794 0.015 278)',
				backgroundColor: 'oklch(0.991 0.002 286)'
			},
			'.AccordionItem--selected:hover': {
				borderColor: 'oklch(0.729 0.095 264)',
				backgroundColor: 'oklch(0.991 0.002 286)'
			},
			// a focused rail is rung the way ./rows.css rings ours: the plain ring hugging a closed
			// rail's edge, and on the open one a band of the face laid against the brand's edge
			// first, with the ring outside it. the transparent outline is what forced colours paint.
			'.AccordionItem:focus-visible': {
				outline: '1px solid transparent',
				boxShadow: '0 0 0 1px oklch(0.729 0.095 264)'
			},
			'.AccordionItem--selected:focus-visible': {
				boxShadow: '0 0 0 1px oklch(0.991 0.002 286), 0 0 0 2px oklch(0.729 0.095 264)'
			},
			// the ring is the brand's step 8, not its fill: a ring is a line rather than a fill, and
			// the same step is drawn on every focused control the form draws itself.
			'.Input:focus': { boxShadow: '0 0 0 1px oklch(0.729 0.095 264)' },
			// and a focused refused field keeps its danger edge and rings in it, as the card's own does.
			'.Input--invalid:focus': {
				borderColor: 'rgb(235, 142, 144)',
				boxShadow: '0 0 0 1px rgb(235, 142, 144)'
			},
			'.Label': {
				fontSize: '14px',
				color: 'oklch(0.502 0.013 264)',
				fontWeight: '600'
			}
		});
	});

	it('asks for exactly the properties it declares', () => {
		const { read, asked } = recordingReader();
		stripeAppearance(read);

		expect([...new Set(asked)].sort()).toEqual([...APPEARANCE_INPUTS].sort());
	});

	it("sets the provider's root to the size the rows its fields sit in are drawn at", () => {
		// `.name` in ./rows.css is that size, and the card's own base is a step above it: a field
		// drawn at the base reads larger than the row it stands in.
		const appearance = stripeAppearance(reader());

		expect(appearance.variables.fontSizeBase).toBe('14px');
		expect(appearance.variables.fontSizeBase).not.toBe(RESOLVED['font-size']);
	});

	it("draws the typed field at the length the card's own fields carry", () => {
		// both halves of `[part~='field']` in ./parts.css, which the root the provider is given sits
		// under: the floor holds at the bottom of the clamp band, and the root holds at its top.
		const floored = stripeAppearance(reader({ 'font-size': '15px' }));
		const raised = stripeAppearance(reader({ 'font-size': '16px' }));

		expect(floored.rules['.Input']?.fontSize).toBe('16px');
		expect(raised.rules['.Input']?.fontSize).toBe('16px');
		// and the field is never dragged under that floor by the root the rows set: a base moved
		// down here is a field a donor types into zooming the page it is painted on.
		expect(floored.variables.fontSizeBase).toBe('13.125px');
	});

	it('pads and lines the typed field at a floored and a raised root', () => {
		// `.ds-field-input` in ../registry/styles/field-css.css: two and a half spacing units of
		// padding around a line 1.25 / 0.875 of the field's size, plus the edge. both halves follow
		// the card's root, and the line follows the floored size rather than the root itself.
		const floored = stripeAppearance(reader({ 'font-size': '15px' }));
		const raised = stripeAppearance(reader({ 'font-size': '16px' }));

		expect(floored.rules['.Input']).toMatchObject({ padding: '9.375px', lineHeight: '22.8571px' });
		expect(raised.rules['.Input']).toMatchObject({ padding: '10px', lineHeight: '22.8571px' });
	});

	// the boundary pin: an 18px root cannot reach this module through the card's cascade, whose
	// clamp stops at 16px (./tokens.css), but the probe that reads the root is a light-DOM node
	// a host page can move past it (./resolve.ts), so the root is clamped here and every size
	// derived from it — the rows' base, the spacing unit, the rails' pads, the field and its
	// padding — stands at the 16px root's figures rather than at 18px ones.
	it('clamps a root over the cap at the boundary, and every size derived from it with it', () => {
		const over = stripeAppearance(reader({ 'font-size': '18px' }));

		expect(over.variables.fontSizeBase).toBe('14px');
		expect(over.variables.accordionItemLabelFontSize).toBe('14px');
		expect(over.variables.spacingUnit).toBe('4px');
		expect(over.variables.accordionItemSpacing).toBe('20px');
		expect(over.variables.labelSpacing).toBe('8px');
		expect(over.variables.gridRowSpacing).toBe('16px');
		expect(over.rules['.Input']).toMatchObject({
			fontSize: '16px',
			padding: '10px',
			lineHeight: '22.8571px'
		});
		expect(over.rules['.Label']?.fontSize).toBe('14px');
		expect(over.rules['.AccordionItem']).toMatchObject({
			paddingTop: '12px',
			paddingBottom: '12px',
			paddingLeft: '16px',
			paddingRight: '16px'
		});
	});

	// each half is sent on its own resolving, so each is dropped on its own.
	it('sends the line but not the padding when the spacing unit did not resolve', () => {
		// an `em` padding inside the frame resolves against whatever size the provider applied.
		const appearance = stripeAppearance(reader({ '--_sp1': '' }));

		expect(appearance.rules['.Input']).toMatchObject({ lineHeight: '22.8571px' });
		expect(appearance.rules['.Input']).not.toHaveProperty('padding');
	});

	it('sends the padding but not the line when the root did not resolve', () => {
		// a line with no field size under it has nothing to be a share of; an absolute unit still pads.
		const appearance = stripeAppearance(reader({ '--_sp1': '4px', 'font-size': '' }));

		expect(appearance.rules['.Input']).toMatchObject({ padding: '10px' });
		expect(appearance.rules['.Input']).not.toHaveProperty('lineHeight');
	});

	it('converts em lengths against the root the form actually resolved to', () => {
		// the clamp floor in tokens.css, which is what a host with a shrunken root gets.
		const appearance = stripeAppearance(reader({ 'font-size': '15px' }));

		expect(appearance.variables.spacingUnit).toBe('3.75px');
		expect(appearance.variables.labelSpacing).toBe('7.5px');
		expect(appearance.variables.gridRowSpacing).toBe('15px');
		expect(appearance.rules['.Label']?.fontSize).toBe('13.125px');
	});

	it('passes an absolute length through untouched', () => {
		const appearance = stripeAppearance(reader({ '--_sp1': '5px' }));

		expect(appearance.variables.spacingUnit).toBe('5px');
	});

	it('leaves an em length alone when the root font-size could not be read', () => {
		// the root is the one length that is dropped instead of passed through: every other `em`
		// inside the frame resolves against it, so a relative root there is a scale the form has
		// handed to whatever font size the provider happened to apply.
		const appearance = stripeAppearance(reader({ 'font-size': '' }));

		expect(appearance.variables).not.toHaveProperty('fontSizeBase');
		expect(appearance.variables.spacingUnit).toBe('0.25em');
	});

	it('omits a variable whose token did not resolve, and keeps the rest', () => {
		const appearance = stripeAppearance(reader({ '--_p': '' }));

		expect(appearance.variables).not.toHaveProperty('colorPrimary');
		expect(appearance.variables.colorText).toBe('oklch(0.241 0.009 248)');
	});

	it('treats a whitespace-only read as an absent one', () => {
		const appearance = stripeAppearance(reader({ '--_n12': '   \n' }));

		expect(appearance.variables).not.toHaveProperty('colorText');
	});

	it('trims a resolved value rather than sending its padding', () => {
		const appearance = stripeAppearance(reader({ '--_p': '  oklch(0.4 0.1 20)  ' }));

		expect(appearance.variables.colorPrimary).toBe('oklch(0.4 0.1 20)');
	});

	it('never lets an unresolved var() reach Stripe', () => {
		// a var() names a property that does not exist inside Stripe's iframe, so it would
		// arrive as nothing at all rather than as a wrong color.
		const appearance = stripeAppearance(() => 'var(--_p)');

		expect(appearance.variables).toEqual({});
		// the one rule left is the rail's refused lift, which reads no token; every value it does
		// read is dropped here with every other one rather than sent carrying the var().
		expect(appearance.rules).toEqual({ '.AccordionItem': RAIL_WITHOUT_ROOM });
	});

	it('drops a rule whose every declaration failed to resolve', () => {
		const appearance = stripeAppearance(reader({ '--_focus-width': '' }));

		expect(appearance.rules).not.toHaveProperty('.Input:focus');
		expect(appearance.rules).toHaveProperty('.Input');
	});

	// the split by step, at the one boundary where both are handed to somebody else's code: a fill
	// takes the brand's step 9 and a ring takes its step 8, and neither reaches the other's surface.
	it('sends step 9 to the fills and step 8 to the ring', () => {
		const appearance = stripeAppearance(reader());

		expect(appearance.variables.colorPrimary).toBe('oklch(0.45 0.13 264)');
		expect(appearance.rules['.Input:focus']?.boxShadow).toBe('0 0 0 1px oklch(0.729 0.095 264)');
	});

	it('draws no ring when the ring step did not resolve', () => {
		// a ring at a weight against no colour is Stripe's own default edge thickened, which reads
		// as a field focused by nobody.
		const appearance = stripeAppearance(reader({ '--_focus-ring': '' }));

		expect(appearance.rules).not.toHaveProperty('.Input:focus');
		expect(appearance.rules).toHaveProperty('.Input');
	});

	it('still rings a focused field when the fill did not resolve', () => {
		// the ring is read from its own token rather than from the fill's, so a cascade that lost step
		// 9 alone keeps every surface saying where the caret is.
		const appearance = stripeAppearance(reader({ '--_p': '' }));

		expect(appearance.rules['.Input:focus']?.boxShadow).toBe('0 0 0 1px oklch(0.729 0.095 264)');
	});

	it('keeps the part of a rule that did resolve', () => {
		const appearance = stripeAppearance(reader({ '--_edge-control': '' }));

		expect(appearance.rules['.Input']).toEqual({
			borderRadius: '4px',
			backgroundColor: 'oklch(0.991 0.002 286)',
			fontSize: '16px',
			padding: '10px',
			lineHeight: '22.8571px'
		});
	});

	it('sends no frame at all when only its weight resolved', () => {
		// half a border is a rule that states a width against no colour, which Stripe renders as
		// its own default edge — a frame nobody chose rather than the one the form draws.
		const appearance = stripeAppearance(reader({ '--_border': '' }));

		expect(appearance.rules['.Input']).toEqual({
			borderRadius: '4px',
			backgroundColor: 'oklch(0.991 0.002 286)',
			fontSize: '16px',
			padding: '10px',
			lineHeight: '22.8571px'
		});
	});

	it('draws the frame a zero weight asked for', () => {
		// an empty string is the only "did not resolve" a reader has — ./resolve.ts hands one back
		// for a length that fell to its sentinel — so a `0px` arriving here is a weight the ramp
		// states, and a frame drawn at nothing is not the same thing as no frame. reading it as an
		// absence would be the inverse of the defect: a deliberate zero silently ignored.
		const appearance = stripeAppearance(reader({ '--_border': '0px' }));

		expect(appearance.rules['.Input']?.border).toBe('0px solid oklch(0.853 0.011 280)');
	});

	it('sends no rail edge at all when only its weight resolved', () => {
		// half a border is a width against no colour, which the provider draws as its own default
		// edge: the same answer the field's frame above gives.
		const appearance = stripeAppearance(reader({ '--_edge-control': '' }));

		expect(appearance.rules['.AccordionItem']).not.toHaveProperty('border');
		expect(appearance.rules['.AccordionItem']?.borderRadius).toBe('4px');
	});

	it('marks the open rail with the brand’s step-8 edge, and only with it', () => {
		// a rail is picked from a set, so it is marked rather than filled: the brand edge on the same
		// white face, never a brand fill under the fields it holds.
		const marked = stripeAppearance(reader());
		const unseeded = stripeAppearance(reader({ '--_a8': '' }));

		expect(marked.rules['.AccordionItem--selected']?.borderColor).toBe(RESOLVED['--_a8']);
		expect(marked.rules['.AccordionItem--selected']?.backgroundColor).toBe(RESOLVED['--_n1']);
		// a card that lost its brand keeps the open rail on the white face rather than sending a
		// mark against no colour.
		expect(unseeded.rules['.AccordionItem--selected']).toEqual({
			backgroundColor: RESOLVED['--_n1']
		});
	});

	// every control a pointer can act on answers it: a closed rail's edge steps from 7 to 8, and the
	// open rail's is already 8 and holds it, stated apart so the plain hover cannot reach it.
	it('steps a rail’s edge under the pointer and holds its face', () => {
		const appearance = stripeAppearance(reader());

		expect(appearance.rules['.AccordionItem:hover']).toEqual({
			borderColor: RESOLVED['--_n8'],
			backgroundColor: RESOLVED['--_n1']
		});
		expect(appearance.rules['.AccordionItem--selected:hover']).toEqual({
			borderColor: RESOLVED['--_a8'],
			backgroundColor: RESOLVED['--_n1']
		});
	});

	// each hover rule is built from one step of its own, so a cascade that lost that step alone drops
	// only the edge it fed and keeps the face, or the rule, that did resolve.
	it('drops the closed rail’s and the field’s pointer edge when the ramp step did not resolve', () => {
		const appearance = stripeAppearance(reader({ '--_n8': '' }));

		expect(appearance.rules).not.toHaveProperty('.Input:hover');
		expect(appearance.rules['.AccordionItem:hover']).toEqual({
			backgroundColor: RESOLVED['--_n1']
		});
		expect(appearance.rules['.AccordionItem--selected:hover']).toEqual({
			borderColor: RESOLVED['--_a8'],
			backgroundColor: RESOLVED['--_n1']
		});
		expect(appearance.rules['.Input--invalid:hover']).toEqual({
			borderColor: RESOLVED['--_bad-edge']
		});
	});

	it('drops the open rail’s pointer edge when the brand’s edge step did not resolve', () => {
		const appearance = stripeAppearance(reader({ '--_a8': '' }));

		expect(appearance.rules['.AccordionItem--selected:hover']).toEqual({
			backgroundColor: RESOLVED['--_n1']
		});
		expect(appearance.rules['.AccordionItem:hover']).toEqual({
			borderColor: RESOLVED['--_n8'],
			backgroundColor: RESOLVED['--_n1']
		});
		expect(appearance.rules['.Input:hover']).toEqual({ borderColor: RESOLVED['--_n8'] });
	});

	it('sends no refused field’s rule when the danger step did not resolve', () => {
		// with nothing to hold, the provider's own refusal is left as it draws it.
		const appearance = stripeAppearance(reader({ '--_bad-edge': '' }));

		expect(appearance.rules).not.toHaveProperty('.Input--invalid');
		expect(appearance.rules).not.toHaveProperty('.Input--invalid:hover');
		expect(appearance.rules).not.toHaveProperty('.Input--invalid:focus');
		expect(appearance.rules['.Input:hover']).toEqual({ borderColor: RESOLVED['--_n8'] });
	});

	it('rings no rail when the ring step did not resolve', () => {
		// a ring against no colour is the provider's default ring thickened, for the reason the
		// field's ring above is dropped.
		const appearance = stripeAppearance(reader({ '--_focus-ring': '' }));

		expect(appearance.rules).not.toHaveProperty('.AccordionItem:focus-visible');
		expect(appearance.rules).not.toHaveProperty('.AccordionItem--selected:focus-visible');
	});

	it('rings the open rail as a closed one when the face’s band cannot be laid', () => {
		// with no face to lay against the primary's edge, the open rail keeps the plain ring the
		// closed rule gives it rather than a ring sent around a band of nothing.
		const appearance = stripeAppearance(reader({ '--_n1': '' }));

		expect(appearance.rules).not.toHaveProperty('.AccordionItem--selected:focus-visible');
		expect(appearance.rules['.AccordionItem:focus-visible']?.boxShadow).toBe(
			'0 0 0 1px oklch(0.729 0.095 264)'
		);
	});

	it('pads a rail and spaces the rails in a unit the frame survives', () => {
		// every one of these is an `em` step and the rail is painted where the form's root does not
		// exist, so a smaller root has to change them on this side of the frame.
		const appearance = stripeAppearance(reader({ 'font-size': '15px' }));
		const rail = appearance.rules['.AccordionItem'];

		expect([rail?.paddingTop, rail?.paddingBottom]).toEqual(['11.25px', '11.25px']);
		expect([rail?.paddingLeft, rail?.paddingRight]).toEqual(['15px', '15px']);
		expect(appearance.variables.accordionItemSpacing).toBe('18.75px');
	});

	it('returns an empty map rather than throwing when nothing resolves', () => {
		// the form still has to render on a page where the stylesheet did not adopt; Stripe on
		// its own defaults is a mismatch someone can see, an exception at mount is a form that
		// never appears.
		const appearance = stripeAppearance(() => '');

		expect(appearance).toEqual({
			theme: 'flat',
			variables: {},
			rules: { '.AccordionItem': RAIL_WITHOUT_ROOM }
		});
	});
});
