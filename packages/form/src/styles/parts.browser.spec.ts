// the provider's augmentation is what types `cdp()`'s `send`.
/// <reference types="@vitest/browser-playwright" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// the provider's own handle on the test page, aliased: this file's `page` writes css into the host
// document and is the one a reader here is looking for.
import { page as browser, cdp, userEvent } from 'vitest/browser';
import { createDepositBlock, type DepositView } from '../deposit';
import { defineDonateForm, DONATE_FORM_TAG } from '../element';
import { createPaymentSurface as createPledgeSurface } from '../embed/pledge';
import { createRows, type Row } from '../embed/rows';
import { PROVIDER_NAME_OFFSET_PX } from '../embed/rows.measured';
import { methodMark } from '../method-marks';
import { generateBrandScale } from './radix-scale';
import { createPledgeBlock } from '../pledge-screen';
import type { CheckoutPorts } from '../ports';
import type { FormConfig } from '../v1';
import { CARD_THEME } from '../parts';
import { createSkeleton } from '../views';
import layoutSheet from './layout.css?inline';
import partSheet from './parts.css?inline';
import { resolveAppearance } from './resolve';
import tokens from './tokens.css?inline';

// the browser pool, and the only pool that can see any of this. what is measured here is which
// declaration an engine keeps when a host page's `::part()` rule and this element's own adopted
// rule both set the same property on the same part — a comparison that exists only where there is
// a real cascade with a real encapsulation boundary in it. happy-dom resolves neither. run with
// `pnpm test:browser`; it is deliberately outside `pnpm test` and outside the deploy gate (see
// vitest.browser.config.ts).
//
// the whole element is mounted rather than a shadow root assembled by hand, because the question
// is about the five sheets ../element.ts adopts, in the order it adopts them, through the code
// that adopts them. a hand-built host would be asserting the fixture.
//
// css cascading and inheritance level 5, §6.1, applies its criteria in this order: origin and
// importance, then context, then element-attached styles, then layers, then specificity, then
// order of appearance. context is the encapsulation boundary, and it is compared before layers and
// before specificity — so which of the two rules wins is settled without either one's layering or
// its specificity ever being read.
//
// the rule that produces, measured here rather than assumed: a host page's normal `::part()` rule
// takes the property, from any layer and at any specificity, and the element's own normal rule
// cannot hold it. an important declaration inside the shadow root is the only thing that can, and
// it holds against an important host rule too, because for important declarations the same
// comparison runs the other way.
//
// `overflow` on `card` is the property under test: ../styles/parts.css sets it to a literal on the
// part rather than to a token, so nothing in the reading depends on whether the ramp resolved.
//
// the second question this file answers needs the same two things and nothing else the pool has.
// ../styles/tokens.css splits the two colours a host seeds — the primary fills, the accent marks —
// on the promise that neither is ever drawn touching the other, and the place that promise is
// spent is the focus ring. which ring a control draws is settled by a selector matching rendered
// markup and by `:focus-visible` matching a real keyboard, and neither is decidable off a token
// value: a rule naming a part nothing carries resolves to nothing at all and reads as a fix.

const CONFIG: FormConfig = {
	formId: 'frm_a8x2k9',
	providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [2500, 10_000, 25_000, 100_000],
			feeRules: {
				card: { percent: 0.029, fixedMinor: 30 },
				ach: { percent: 0.008, fixedMinor: 0 },
				apple_pay: { percent: 0.029, fixedMinor: 30 },
				google_pay: { percent: 0.029, fixedMinor: 30 },
				paypal: { percent: 0.0349, fixedMinor: 49 },
				venmo: { percent: 0.0349, fixedMinor: 49 },
				daf: { percent: 0.029, fixedMinor: 0, roundUpMinor: 100 },
				crypto: { percent: 0.01, fixedMinor: 0 },
				stock: { percent: 0, fixedMinor: 0 },
				ira_qcd: { percent: 0, fixedMinor: 0 }
			}
		}
	],
	minAmountMinor: 500,
	maxAmountMinor: 5_000_000,
	frequencies: ['one_time', 'monthly', 'yearly'],
	paymentMethods: ['card', 'ach', 'apple_pay'],
	feeCoverage: 'optional',
	locale: 'en-US',
	orgLegalName: 'Acme Relief Fund',
	ein: '12-3456789',
	deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
};

const PORTS: CheckoutPorts = {
	quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 }),
	confirm: async () => ({ kind: 'succeeded' }),
	resume: async () => ({ kind: 'succeeded' }),
	status: async () => ({ state: 'waiting' }),
	now: () => 1_700_000_000_000
};

let tags = 0;
const written: HTMLStyleElement[] = [];

type Mounted = {
	/** the tag this element is registered under, which is what a host page's selector names. */
	readonly tag: string;
	/** the element itself, which is where the light-DOM node a provider paints into hangs. */
	readonly host: HTMLElement;
	readonly shadow: ShadowRoot;
	/** the `card` part, as the element itself drew it. */
	readonly card: HTMLElement;
};

/**
 * one device pixel, which is as close as a reading taken off drawn ink, or a fractional box against
 * an integer-rounded one, can be held.
 */
const DEVICE_PIXEL = 1;

/** lets the configuration read settle before the card is inspected. */
function settle(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

/** a colour as the sRGB bytes a canvas paints it in, so two notations of one colour compare equal. */
function paintedBytes(colour: string): number[] {
	const probe = document.createElement('div');
	probe.style.color = colour;
	document.body.appendChild(probe);
	const used = getComputedStyle(probe).color;
	probe.remove();
	const surface = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
	surface.fillStyle = used;
	surface.fillRect(0, 0, 1, 1);
	return Array.from(surface.getImageData(0, 0, 1, 1).data.slice(0, 3));
}

/**
 * a seed written after mount, once the element's generated scale has followed it: the scale is set
 * from a transition the seed change starts (./brand.ts), which reports a frame or more later.
 *
 * waits on `--_a8`, the generated step 8, and the guard below holds the seed to one whose step 8 is
 * a different colour from the one the card stood at before, or the wait proves nothing.
 */
async function reseed(host: HTMLElement, declarations: string): Promise<void> {
	const shadow = host.shadowRoot as ShadowRoot;
	const before = paintedBytes(used(shadow, '--_a8'));
	host.style.cssText = declarations;
	const seed = getComputedStyle(host).getPropertyValue('--donate-primary');
	const scale = generateBrandScale(seed);
	if (scale === null) return;
	const steps = matchMedia('(color-gamut: p3)').matches ? scale.stepsWideGamut : scale.steps;
	const generated = paintedBytes(steps[7] as string);
	expect(
		generated,
		`${seed}: step 8 must differ from the card's before or the wait proves nothing`
	).not.toEqual(before);
	await vi.waitFor(() => expect(paintedBytes(used(shadow, '--_a8'))).toEqual(generated));
}

/**
 * the transitions one control is running, finished — which is what a colour has to be read after.
 *
 * ../styles/motion.css fades the ground and the edge of every surface a donor presses over
 * `--_dur-fast`, so `getComputedStyle` on the tick a click returns on reports a colour part way
 * between the two states. that reads as the state the donor just left and passes an assertion
 * written against it, which is the failure this exists to keep out.
 *
 * a cancelled transition rejects, and a cancelled one is one that has already been overtaken —
 * whatever replaced it is in this list too.
 */
function landed(element: HTMLElement): Promise<unknown> {
	return Promise.all(
		element.getAnimations().map((animation) => animation.finished.catch(() => undefined))
	);
}

/** the middle of an element in the outer page's coordinates, for a real pointer. */
function centre(element: HTMLElement): { x: number; y: number } {
	const box = element.getBoundingClientRect();
	const frame = window.frameElement?.getBoundingClientRect();
	const scale = frame ? frame.width / window.innerWidth : 1;
	return {
		x: (frame?.left ?? 0) + (box.left + box.width / 2) * scale,
		y: (frame?.top ?? 0) + (box.top + box.height / 2) * scale
	};
}

/**
 * what `read` takes off a real pressed button, its fill unless told otherwise, read while it is held
 * and released after. `:active` holds only under a pointer the browser itself pressed, so a
 * dispatched event would read the button at rest.
 */
async function pressed(
	element: HTMLElement,
	read: (drawn: CSSStyleDeclaration) => string = (drawn) => drawn.backgroundColor
): Promise<string> {
	const session = cdp();
	const { x, y } = centre(element);
	await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
	await session.send('Input.dispatchMouseEvent', {
		type: 'mousePressed',
		x,
		y,
		button: 'left',
		clickCount: 1
	});
	try {
		await new Promise((resolve) => requestAnimationFrame(resolve));
		await landed(element);
		return read(getComputedStyle(element));
	} finally {
		await session.send('Input.dispatchMouseEvent', {
			type: 'mouseReleased',
			x,
			y,
			button: 'left',
			clickCount: 1
		});
	}
}

/**
 * one element on the page, upgraded, carrying the sheets its own code adopted.
 *
 * a tag per mount: a custom element registry is per document and a name is defined once, which is
 * the same reason `defineDonateForm` takes a tag in ../element.dom.spec.ts.
 */
async function mount(
	config: FormConfig = CONFIG,
	ports: Partial<CheckoutPorts> = {},
	// a mount whose card rail is picked and whose challenge mints a token at once, so a submit
	// can reach a takeover: the shape `thanked` in the employer-ask describe below mounts by hand.
	ready = false
): Promise<Mounted> {
	const tag = `${DONATE_FORM_TAG}-${(tags += 1)}`;
	defineDonateForm(
		{
			loadConfig: async () => config,
			checkout: (config, mountNode, onRail, _onUnavailable, _boot, _fund, ira) => {
				if (ready) queueMicrotask(() => onRail('card'));
				const pledge =
					ira !== undefined && config.paymentMethods.includes('ira_qcd')
						? createPledgeSurface(mountNode, ira, onRail)
						: null;
				return {
					input: { config, ports: { ...PORTS, ...ports } },
					cadence: () => {},
					offerFund: () => {},
					offerVenmo: () => {},
					offerIra: (offered) => pledge?.offer(offered),
					show: (reading) => {
						for (const row of pledge?.rows.current() ?? []) {
							row.stand(reading?.method === 'ira_qcd');
						}
					},
					rows: () => {},
					repeatingUnavailable: () => {},
					stop: () => {}
				};
			},
			challenge: ready
				? (_config, _node, onToken) => {
						queueMicrotask(() => onToken('tk_ready'));
						return { reset: () => {}, stop: () => {} };
					}
				: () => ({ reset: () => {}, stop: () => {} })
		},
		tag
	);

	const host = document.createElement(tag);
	host.setAttribute('form', config.formId);
	document.body.appendChild(host);
	await settle();

	const shadow = host.shadowRoot;
	if (shadow === null) throw new Error('the element has not upgraded');
	const card = shadow.querySelector("[part~='card']");
	if (card === null) throw new Error('the element rendered no card');
	return { tag, host, shadow, card: card as HTMLElement };
}

/** one box given what a donor would have typed into it, the way a keystroke reaches the flow. */
function fill(shadow: ShadowRoot, id: string, value: string): void {
	const field = shadow.querySelector(id) as HTMLInputElement;
	field.value = value;
	field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** the press onto the next step, on whichever step is on screen. */
function onward(shadow: ShadowRoot): void {
	(
		shadow.querySelector(
			".step:not([hidden]) [part~='action']:not([part~='submit'])"
		) as HTMLElement
	).click();
}

/**
 * the donor on the details step, which is where the three boxes a receipt is addressed from are.
 *
 * walked rather than un-hidden by hand: a `display: none` subtree has no used size at all, so a
 * shortcut here would measure `NaN` and pass every comparison written the other way round.
 */
async function atDetails(shadow: ShadowRoot): Promise<void> {
	const pick = (selector: string, at = 0) =>
		(shadow.querySelectorAll(selector)[at] as HTMLElement).click();

	pick("[part~='frequency-option'] input");
	pick("[part~='amount-option'] input");
	onward(shadow);
	await settle();
}

/**
 * the donor on the review step, which is the only step the fee control and the payment box are
 * drawn on.
 */
async function atReview(shadow: ShadowRoot): Promise<void> {
	await atDetails(shadow);
	fill(shadow, '#email', 'donor@example.org');
	fill(shadow, '#first-name', 'Ada');
	fill(shadow, '#last-name', 'Lovelace');
	onward(shadow);
	await settle();
}

/**
 * the donor on the review step with the IRA (QCD) option chosen, and the node holding the shadow
 * root the custodian box stands in (../ira-panel.ts), inside what the `payment` slot projects.
 */
async function custodianOnReview(): Promise<{ shadow: ShadowRoot; iraHost: HTMLElement }> {
	const { host, shadow } = await mount(
		{ ...CONFIG, paymentMethods: ['card', 'ira_qcd'] },
		{
			pledges: {
				id: () => 'pledge-1',
				save: async () => ({ paymentToken: 'pledge-1', feeMinor: 0, totalMinor: 2500 }),
				told: async () => {}
			}
		}
	);
	(shadow.querySelector('.ds-avatar-trigger') as HTMLElement).click();
	await settle();
	(shadow.querySelector('.ds-option-row[data-method="ira_qcd"]') as HTMLElement).click();
	await settle();
	await atReview(shadow);

	const iraHost = Array.from(host.querySelectorAll('*')).find((node) =>
		node.shadowRoot?.querySelector('#custodian')
	) as HTMLElement;
	return { shadow, iraHost };
}

/**
 * where a probe reading a token stands: the card's root, which carries the registry theme every
 * colour token reads, or the shadow root of a mount that drew no card.
 */
function themed(shadow: ShadowRoot): ParentNode {
	return shadow.querySelector('[data-theme]') ?? shadow;
}

/** one token as the `rgb(…)` an engine reports a used color in, read inside the card's root. */
function used(shadow: ShadowRoot, token: string): string {
	const probe = document.createElement('div');
	probe.style.cssText = `color: var(${token})`;
	themed(shadow).appendChild(probe);
	const color = getComputedStyle(probe).color;
	probe.remove();
	return color;
}

/** the lift token as the `box-shadow` an engine reports it in, every layer resolved. */
function lift(shadow: ShadowRoot): string {
	const probe = document.createElement('div');
	probe.style.cssText = 'box-shadow: var(--_lift)';
	themed(shadow).appendChild(probe);
	const cast = getComputedStyle(probe).boxShadow;
	probe.remove();
	return cast;
}

/** one length token as the px an engine resolves it to inside the card. */
function step(shadow: ShadowRoot, token: string): number {
	const probe = document.createElement('div');
	probe.style.cssText = `font-size: var(${token})`;
	themed(shadow).appendChild(probe);
	const size = parseFloat(getComputedStyle(probe).fontSize);
	probe.remove();
	return size;
}

/**
 * the caret on one control, with the keyboard as the modality that put it there.
 *
 * every ring in ../styles/parts.css is `:focus-visible` and nothing else, which is what keeps a
 * pointer press off a tile from leaving one behind — so a spec that only called `focus()` after
 * the clicks that walk the flow would read every ring as absent and pass whatever it asserted.
 * one real key press is what puts the engine back on the keyboard.
 */
async function caretOn(element: HTMLElement): Promise<CSSStyleDeclaration> {
	await userEvent.keyboard('{Tab}');
	element.focus();
	return getComputedStyle(element);
}

/** css in the host page's own document, which is the outer encapsulation context. */
function page(css: string): void {
	const style = document.createElement('style');
	style.textContent = css;
	document.head.appendChild(style);
	written.push(style);
}

/**
 * css in the element's own encapsulation context, beside the five sheets already there.
 *
 * a sixth adopted sheet rather than an edit to ../styles/parts.css: what the cascade compares is
 * the context a declaration is in, and a constructed sheet adopted into this shadow root is in the
 * same one every rule ../element.ts adopts is in.
 */
function shadowSheet(shadow: ShadowRoot, css: string): void {
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(css);
	shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, sheet];
}

/** whether a sheet puts any of its rules in a layer, at any depth. */
function declaresALayer(sheet: CSSStyleSheet): boolean {
	const walk = (rules: CSSRuleList): boolean =>
		Array.from(rules).some((rule) => {
			if (rule.constructor.name.startsWith('CSSLayer')) return true;
			const nested = (rule as CSSGroupingRule).cssRules;
			return nested === undefined ? false : walk(nested);
		});
	return walk(sheet.cssRules);
}

/** what the engine kept, off the part itself. */
function overflowOf(card: HTMLElement): string {
	return getComputedStyle(card).overflowX;
}

afterEach(() => {
	for (const style of written) style.remove();
	written.length = 0;
	// the root is the host document's, and one case moves it to the bottom of the card's clamp band.
	document.documentElement.style.fontSize = '';
	// and one mirrors it, which every case after would inherit.
	document.documentElement.removeAttribute('dir');
	document.body.replaceChildren();
});

describe('the sheets the element adopts', () => {
	// the premise every claim below is measured against: nothing the element brings is layered, so
	// a difference in outcome between a layered host rule and an unlayered one could only come from
	// the host's side.
	it('puts none of its own rules in a layer', async () => {
		const { shadow } = await mount();

		// the shared six (the tokens, the registry's controls, ./parts.css, the registry seam in
		// ./seams.css, ./layout.css and ./motion.css) and the element's own brand scale (./brand.ts)
		expect(shadow.adoptedStyleSheets.length).toBe(7);
		expect(shadow.adoptedStyleSheets.filter(declaresALayer).length).toBe(0);
	});
});

describe('a host page rule against the element’s own rule', () => {
	// what is at stake in every contest below: the element's own rule is the one in force while the
	// page writes nothing, so a part that reads as the host's value later is a part the host took.
	it('stands unopposed while the page writes nothing', async () => {
		const { card } = await mount();

		expect(overflowOf(card)).toBe('hidden');
	});

	// the integrator's own selector, exactly as `custom-elements.json` publishes it. it is the less
	// specific of the two — `[part~='card']` in ../styles/parts.css is (0,1,0) against this one's
	// (0,0,2) — so a host page that wins here has won on the encapsulation boundary and on nothing
	// else.
	it('restyles a part with the plain published selector', async () => {
		const { tag, card } = await mount();
		page(`${tag}::part(card) { overflow: scroll; }`);

		expect(overflowOf(card)).toBe('scroll');
	});

	// the same claim with specificity removed as an explanation: (0,1,2) out-specifies the element's
	// own rule as well as sitting outside it. a pair that answers differently from the one above is
	// an engine reading specificity where the cascade order says it never gets that far.
	it('restyles it with a selector that out-specifies the element’s', async () => {
		const { tag, card } = await mount();
		page(`:root ${tag}::part(card) { overflow: scroll; }`);

		expect(overflowOf(card)).toBe('scroll');
	});
});

describe('an important declaration inside the element', () => {
	// origin and importance is the first criterion of all, so this one is settled before the
	// boundary is even reached.
	it('takes the part back from a normal host rule', async () => {
		const { tag, shadow, card } = await mount();
		page(`${tag}::part(card) { overflow: scroll; }`);
		shadowSheet(shadow, "[part~='card'] { overflow: hidden !important; }");

		expect(overflowOf(card)).toBe('hidden');
	});

	// and holds it against an important one, which is the boundary being read the other way: for
	// important declarations the inner context wins. an integrator has no answer to this.
	it('holds it against an important host rule too', async () => {
		const { tag, shadow, card } = await mount();
		page(`${tag}::part(card) { overflow: scroll !important; }`);
		shadowSheet(shadow, "[part~='card'] { overflow: hidden !important; }");

		expect(overflowOf(card)).toBe('hidden');
	});
});

describe('a host page rule inside a layer', () => {
	// the lowest layer a page has, declared ahead of every other one it uses, and therefore the
	// weakest place in the host's document a declaration can sit. an unlayered rule in the same
	// document outranks it. the element's rule is unlayered — and in a different context, which is
	// compared first, so the layer is never reached and the outcome is the unlayered one above.
	it('wins from the weakest layer the page has', async () => {
		const { tag, card } = await mount();
		page(`@layer reset, theme;
			@layer reset { ${tag}::part(card) { overflow: scroll; } }`);

		expect(overflowOf(card)).toBe('scroll');
	});

	// the same rule in the strongest layer, which is what makes the one above a statement about
	// layering rather than a coincidence: if layer order decided this, the two would differ.
	it('wins from the strongest layer the page has, identically', async () => {
		const { tag, card } = await mount();
		page(`@layer reset, theme;
			@layer theme { ${tag}::part(card) { overflow: scroll; } }`);

		expect(overflowOf(card)).toBe('scroll');
	});
});

// the card's type scale, read off the drawn text rather than off the tokens behind it. every size
// in ../styles/parts.css is an `em` on the card's own clamped root, so what a rule declares and what
// a donor is shown are two different numbers and only an engine that resolved the chain reports the
// second — happy-dom hands back `1em` and would agree with any base at all.
//
// the rule the card is held to: the base is the card's clamped root, nothing goes up from
// it, only an error and fine print go down (`--_t-md` in ../styles/tokens.css carries it).
// the figures a donor reads on the amount step are the ones that used to break it.
describe('the sizes the card draws its type at', () => {
	const px = (node: Element) => parseFloat(getComputedStyle(node).fontSize);

	/** the amount block's three surfaces: the field, the figure typed in it, and the mark beside it. */
	function amount(shadow: ShadowRoot) {
		return {
			tile: shadow.querySelector("[part~='amount-option']") as HTMLElement,
			box: shadow.querySelector("[part~='amount-input']") as HTMLElement,
			figure: shadow.querySelector("[part~='amount-input'] input") as HTMLElement,
			mark: shadow.querySelector('.adorn-lead') as HTMLElement
		};
	}

	it('sets every figure on the amount step at the card’s own base', async () => {
		const { shadow, card } = await mount();
		const { tile, figure } = amount(shadow);

		expect(px(card)).toBe(16);
		expect(px(figure)).toBe(px(card));
		expect(px(tile)).toBe(px(card));
	});

	// the symbol is drawn at the figure's size so the two read as one amount, which is a relationship
	// rather than a value: it has to survive the figure moving.
	it('keeps the currency symbol at the figure’s own size', async () => {
		const { shadow } = await mount();
		const { figure, mark } = amount(shadow);

		expect(mark.textContent).toBe('$');
		expect(px(mark)).toBe(px(figure));
	});

	// the two ends of the rule, on the same card as the base above: a step's heading stands at
	// the base — nothing on the card goes over it — and a refusal under it.
	it('puts the heading at that base and the error under it', async () => {
		const { shadow, card } = await mount();
		const heading = shadow.querySelector(".step:not([hidden]) [part~='heading']") as HTMLElement;
		const message = shadow.querySelector('.message') as HTMLElement;

		expect(px(heading)).toBe(px(card));
		expect(px(message)).toBeLessThan(px(card));
	});

	/** every element under `roots`, through each nested shadow root and each light-DOM host in turn. */
	function everyElement(...roots: ParentNode[]): Element[] {
		const found: Element[] = [];
		const walk = (root: ParentNode): void => {
			for (const node of root.querySelectorAll('*')) {
				found.push(node);
				if (node.shadowRoot !== null) walk(node.shadowRoot);
			}
		};
		for (const root of roots) walk(root);
		return found;
	}

	/** the elements under `roots` computing over the card's 16px, named with the size they took. */
	function over16(...roots: ParentNode[]): string[] {
		return everyElement(...roots)
			.filter((node) => parseFloat(getComputedStyle(node).fontSize) > 16)
			.map((node) => `${node.tagName}.${node.className} ${getComputedStyle(node).fontSize}`);
	}

	// no text the card draws renders above 16px at any host root (../styles/tokens.css), the
	// registry's large button and bottom-sheet title included (the card-scoped hold in
	// ./parts.css): at a host root of 40px every element the card drew, in its own root, in
	// the nested roots it placed inside it and in the host's light DOM where its rows and
	// panels live, computes to 16px or under — on the review step and again on the takeover
	// a submit lands on, where the receipt's total is the figure at the collapsed `--_t-xl`.
	it('draws nothing over 16px on a host whose root is 40px', async () => {
		document.documentElement.style.fontSize = '40px';
		const { host, shadow } = await mount(CONFIG, {}, true);
		await atReview(shadow);

		expect(over16(shadow, host)).toEqual([]);

		const action = shadow.querySelector('.ds-btn-lg') as HTMLElement;
		const sheetTitle = shadow.querySelector('.ds-bottom-sheet-title') as HTMLElement;
		expect(action, 'the card drew no large button').not.toBeNull();
		expect(sheetTitle, 'the card drew no bottom-sheet title').not.toBeNull();
		expect(px(action)).toBeLessThanOrEqual(16);
		expect(px(sheetTitle)).toBeLessThanOrEqual(16);

		(shadow.querySelector(".step:not([hidden]) [part~='submit']") as HTMLElement).click();
		await settle();
		await settle();

		const total = shadow.querySelector('.takeover:not([hidden]) .row.total .figure') as HTMLElement;
		expect(total, 'the submit drew no takeover total').not.toBeNull();
		expect(total.getClientRects().length, 'the takeover total is not rendered').toBeGreaterThan(0);
		expect(px(total)).toBeLessThanOrEqual(16);
		expect(over16(shadow, host)).toEqual([]);
	});

	// the same hold against a host rule that matches the element itself rather than the
	// document root: a page rule on the element outranks the `:host` reset
	// (../styles/tokens.css), so the size the card inherits is the page's until the card
	// node states the clamped root again.
	it('draws nothing over 16px under a host rule on the element itself', async () => {
		const { host, shadow } = await mount();
		host.style.fontSize = '40px';

		expect(px(host)).toBe(40);
		expect(over16(shadow, host)).toEqual([]);
	});

	// the bottom sheet's head as well as its title, measured with the method drawer open: a
	// closed sheet's head is a declaration no donor reads, and its size is the registry's
	// step over the base until the card-scoped hold in ./parts.css takes it.
	it('draws nothing over 16px with the method drawer open, on a host whose root is 40px', async () => {
		document.documentElement.style.fontSize = '40px';
		const { host, shadow } = await mount();
		await userEvent.click(shadow.querySelector('.ds-avatar-trigger') as HTMLElement);
		await settle();
		const layer = shadow.querySelector('.ds-bottom-sheet-layer') as HTMLElement;
		await Promise.all(layer.getAnimations({ subtree: true }).map((motion) => motion.finished));

		const head = shadow.querySelector('.ds-bottom-sheet-head') as HTMLElement;
		const title = shadow.querySelector('.ds-bottom-sheet-title') as HTMLElement;
		expect(head, 'the drawer drew no head').not.toBeNull();
		expect(title, 'the drawer drew no title').not.toBeNull();
		expect(head.getClientRects().length, 'the drawer head is not rendered').toBeGreaterThan(0);
		expect(px(head)).toBeLessThanOrEqual(16);
		expect(px(title)).toBeLessThanOrEqual(16);
		expect(over16(shadow, host)).toEqual([]);
	});

	// the IRA (QCD) custodian on the review step (`custodianOnReview` above): its panel and
	// its row live in the host's light DOM and in roots nested under it, which a walk of the
	// card's own root alone never reaches.
	it('draws nothing over 16px on the IRA custodian’s review, on a host whose root is 40px', async () => {
		document.documentElement.style.fontSize = '40px';
		const { shadow, iraHost } = await custodianOnReview();
		const rowHost = (iraHost.parentElement ?? iraHost) as HTMLElement;

		expect(iraHost.shadowRoot?.querySelector('#custodian')).not.toBeNull();
		expect(over16(shadow, rowHost)).toEqual([]);
	});

	// iOS Safari zooms the host's page when a focused control computes below 16px. the registry's
	// standalone text box is drawn at `0.875rem` and held at 16px by `./parts.css`; the grouped
	// `.ds-float-input` is held there only on a touch screen, measured below.
	for (const root of ['16px', '10px']) {
		it(`draws no standalone box a donor types or picks in under 16px, on a host whose root is ${root}`, async () => {
			document.documentElement.style.fontSize = root;
			const { shadow } = await mount();
			const boxes = Array.from(
				shadow.querySelectorAll("[part~='field']:not(.ds-float-input), .ds-field-input")
			) as HTMLElement[];

			expect(
				boxes.filter((box) => box.classList.contains('ds-field-input')).length
			).toBeGreaterThan(3);
			expect(
				shadow.querySelector("[data-scope='select'][data-part='trigger'].ds-field-input")
			).not.toBeNull();
			for (const box of boxes) expect(px(box), box.id || box.className).toBeGreaterThanOrEqual(16);
		});
	}

	// the grouped boxes, the two under `Your name` and the IRA (QCD) custodian box in its own shadow
	// root (../ira-panel.ts), take no floor from `./parts.css`: their 16px is the registry's
	// `@media (pointer: coarse)` rule in `input-group-css.css` alone, which any local rule that wins
	// the cascade on a touch screen would undo with every fine-pointer case still green.
	//
	// the touch case swaps the sheets' pointer and hover conditions rather than emulating touch:
	// chromium's touch emulation leaves `hover: none` behind once it is turned off, which takes every
	// later hover case in this run with it, and its media emulation does not take `pointer`.
	describe('the grouped boxes a donor types in', () => {
		function groupedBoxes(shadow: ShadowRoot, iraHost: HTMLElement): HTMLElement[] {
			return [
				...Array.from(shadow.querySelectorAll<HTMLElement>('.ds-float-input')),
				...Array.from(
					(iraHost.shadowRoot as ShadowRoot).querySelectorAll<HTMLElement>('.ds-float-input')
				)
			];
		}

		/**
		 * adopts `scope`'s sheets as an iPhone reads them, each pointer and hover condition and the
		 * iOS-only `@supports (-webkit-touch-callout: none)` swapped for one that always or never
		 * holds, so the browser's own cascade, with every local rule, selector and container condition
		 * in it, decides what the boxes draw at. returns the undo.
		 */
		function asTouch(scope: ShadowRoot): () => void {
			// a copy: the getter hands back the live list, which the swap below would overwrite.
			const original = [...scope.adoptedStyleSheets];
			const always = '(width >= 0px)';
			const never = '(width < 0px)';
			scope.adoptedStyleSheets = original.map((sheet) => {
				const touch = new CSSStyleSheet();
				touch.replaceSync(
					Array.from(sheet.cssRules, (rule) => rule.cssText)
						.join('\n')
						.replace(/\((any-)?pointer:\s*coarse\)/g, always)
						.replace(/\((any-)?pointer:\s*(fine|none)\)/g, never)
						.replace(/\((any-)?hover:\s*none\)/g, always)
						.replace(/\((any-)?hover:\s*hover\)/g, never)
						.replace(/\((any-)?pointer\)/g, always)
						.replace(/\((any-)?hover\)/g, never)
						.replace(/\(-webkit-touch-callout:\s*none\)/g, '(display: block)')
				);
				return touch;
			});
			return () => {
				scope.adoptedStyleSheets = original;
			};
		}

		for (const root of ['16px', '10px']) {
			it(`draws them at the registry’s small step off the card’s clamped root under a fine pointer, on a host whose root is ${root}`, async () => {
				document.documentElement.style.fontSize = root;
				const { shadow, iraHost } = await custodianOnReview();
				const grouped = groupedBoxes(shadow, iraHost);

				expect(matchMedia('(pointer: coarse)').matches, 'the pointer is fine').toBe(false);
				expect(grouped.map((box) => box.id)).toEqual(['first-name', 'last-name', 'custodian']);
				for (const box of grouped) {
					expect(px(box), box.id).toBeCloseTo(step(shadow, '--ds-rem') * 0.875, 1);
				}
			});

			// a 480px host gives the card its designed width, as on a tablet, wide of every `donate`
			// container breakpoint; 335px is the interior a 375px page leaves it, where the narrow ones
			// hold. the root's clamp sets only the card's type, so each width holds at either root.
			for (const width of ['480px', '335px']) {
				it(`holds them at 16px on a touch screen, on a host whose root is ${root} and that is ${width} wide`, async () => {
					document.documentElement.style.fontSize = root;
					// each box on the step a donor types into it: the review step that draws the
					// custodian box hides the name pair, and a hidden box takes no caret.
					const { shadow: details } = await mount();
					await atDetails(details);
					const { shadow, iraHost } = await custodianOnReview();
					for (const scope of [details, shadow]) {
						(scope.host as HTMLElement).style.inlineSize = width;
					}
					const grouped = groupedBoxes(details, iraHost);

					expect(grouped.map((box) => box.id)).toEqual(['first-name', 'last-name', 'custodian']);
					for (const box of grouped) expect(px(box), box.id).toBeLessThan(16);

					const undo = [details, shadow, iraHost.shadowRoot as ShadowRoot].map(asTouch);
					try {
						// read with the caret in each box, the state iOS judges its zoom by.
						for (const box of grouped) {
							box.focus();
							expect(box.matches(':focus'), box.id).toBe(true);
							expect(px(box), box.id).toBe(16);
						}
					} finally {
						for (const back of undo) back();
					}
				});
			}
		}
	});

	// the registry's controls state their spacing step, type sizes and corners in `rem`, which a host
	// that shrank its root shrinks with them: on a `10px` root they would draw the action 32px tall
	// with an 11px label and the tick box at 10px. the registry reads those figures through its
	// `--ds-rem`, which ./tokens.css sets to the card's clamped root, and the colour layer there
	// takes the corners off it; that host's root leaves it at the clamp's 15px floor.
	it('draws the registry’s controls off the card’s clamped root, on a host whose root is 10px', async () => {
		document.documentElement.style.fontSize = '10px';
		const { shadow, card } = await mount();
		const root = step(shadow, '--_root-size');
		const action = shadow.querySelector(
			".step:not([hidden]) [part~='action'].ds-btn"
		) as HTMLElement;
		const tick = shadow.querySelector('.ds-checkbox') as HTMLElement;

		expect(root).toBe(15);
		expect(step(shadow, '--ds-rem')).toBe(root);
		expect(action.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		expect(px(action)).toBeCloseTo(root, 1);
		// four of the registry's spacing steps, which is one root.
		expect(parseFloat(getComputedStyle(tick).inlineSize)).toBeCloseTo(root, 1);
		expect(parseFloat(getComputedStyle(tick).borderTopLeftRadius)).toBeCloseTo(root * 0.375, 1);
		expect(parseFloat(getComputedStyle(card).borderTopLeftRadius)).toBeCloseTo(root * 0.75, 1);
	});

	// and the consequence of the base: with the tile and the field at one size, nothing about the
	// type separates a shortcut from the control it is a shortcut past, and nothing about the box
	// does either — every box in the block is drawn at the one floor (`--_row-min` in
	// ../styles/tokens.css), and the entry is told apart by the marks in it and its caret. this is
	// the assertion that goes red if the entry is given a floor of its own again.
	it('draws the free entry at the preset’s own floor, on the narrow card', async () => {
		const { host, shadow } = await mount();
		host.style.inlineSize = '375px';
		const { tile, box, figure } = amount(shadow);
		// the box is closed until the other tile opens it (../views.ts), and a closed box has no
		// height to measure.
		(shadow.querySelector('.other input') as HTMLInputElement).click();
		await settle();

		expect(px(tile)).toBe(px(figure));
		// measured on the drawn boxes rather than read off the tokens that state them. a shortcut is
		// drawn at the target floor exactly — its block padding is a step the figure stands inside
		// and has 20px of the floor to spend, so it adds nothing — and the entry's line at 1 and its
		// padding come to less than the floor too, so the floor is what both are drawn at.
		const shortcut = tile.getBoundingClientRect().height;
		const entry = box.getBoundingClientRect().height;

		expect(shortcut).toBe(44);
		expect(entry).toBe(shortcut);
		const cadence = shadow.querySelector("[part~='frequency-option']") as HTMLElement;
		expect(cadence.getBoundingClientRect().height).toBe(shortcut);
	});

	// the inset a donor reads around what they typed is the same on every side of a standalone
	// one-line box, or the floor's slack above and below it — never a block step wider than the inline
	// one. grouped `.ds-float-input` boxes follow `input-group-css.css` instead: 25px top / 9px bottom
	// inside a 56px `.ds-float-box` to make room for the inset floating label above the value.
	it('pads no standalone box a donor types in more above and below the words than beside them', async () => {
		const { shadow } = await mount();
		const boxes = Array.from(
			shadow.querySelectorAll(
				"input[part~='field']:not(.ds-float-input), select[part~='field'], [part~='amount-input'] input"
			)
		) as HTMLElement[];

		expect(boxes.length).toBeGreaterThan(2);
		for (const box of boxes) {
			const style = getComputedStyle(box);
			const block = parseFloat(style.paddingBlockStart);
			expect(block, box.id).toBe(parseFloat(style.paddingBlockEnd));
			expect(block, box.id).toBeLessThanOrEqual(parseFloat(style.paddingInlineStart));
			expect(block, box.id).toBeLessThanOrEqual(parseFloat(style.paddingInlineEnd));
		}

		const grouped = Array.from(shadow.querySelectorAll('.ds-float-input')) as HTMLElement[];
		expect(grouped.length).toBeGreaterThanOrEqual(2);
		for (const box of grouped) {
			const style = getComputedStyle(box);
			expect(parseFloat(style.paddingBlockStart), box.id).toBeCloseTo(25, 1);
			expect(parseFloat(style.paddingBlockEnd), box.id).toBeCloseTo(9, 1);
			expect(parseFloat(style.paddingInlineStart), box.id).toBeCloseTo(12, 1);
		}
	});
});

// the last row may have empty cells, but its dividers still span all three columns.
describe('the amount tray’s cells', () => {
	afterEach(() => {
		document.body.style.inlineSize = '';
	});

	/** the tray of a form suggesting `count` amounts, on a host `width` wide from its first paint. */
	async function tray(count: number, width: string): Promise<HTMLElement> {
		document.body.style.inlineSize = width;
		const amounts = Array.from({ length: count }, (_, at) => (at + 1) * 2500);
		const { shadow } = await mount({
			...CONFIG,
			currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: amounts }]
		});
		await new Promise(requestAnimationFrame);
		return shadow.querySelector('.tiles') as HTMLElement;
	}

	/** the tray's content box, inside the pad and the hairline the boxes never reach. */
	function content(tiles: HTMLElement): { left: number; right: number } {
		const box = tiles.getBoundingClientRect();
		const drawn = getComputedStyle(tiles);
		return {
			left: box.left + parseFloat(drawn.borderLeftWidth) + parseFloat(drawn.paddingLeft),
			right: box.right - parseFloat(drawn.borderRightWidth) - parseFloat(drawn.paddingRight)
		};
	}

	/** the tiles on screen, grouped into the rows the engine flowed them into. */
	function rowsOf(tiles: HTMLElement): HTMLElement[][] {
		const rows = new Map<number, HTMLElement[]>();
		for (const tile of Array.from(tiles.querySelectorAll<HTMLElement>(':scope > label'))) {
			const top = Math.round(tile.getBoundingClientRect().top);
			rows.set(top, [...(rows.get(top) ?? []), tile]);
		}
		return Array.from(rows.values());
	}

	const CASES = [
		{ count: 2, width: '1440px', rows: [3] },
		{ count: 3, width: '1440px', rows: [3, 1] },
		{ count: 4, width: '1440px', rows: [3, 2] },
		{ count: 5, width: '1440px', rows: [3, 3] },
		{ count: 6, width: '1440px', rows: [3, 3, 1] },
		{ count: 2, width: '375px', rows: [3] },
		{ count: 3, width: '375px', rows: [3, 1] },
		{ count: 4, width: '375px', rows: [3, 2] },
		{ count: 5, width: '375px', rows: [3, 3] },
		{ count: 6, width: '375px', rows: [3, 3, 1] }
	];

	it.each(CASES)('flows $count amounts and other into rows of $rows at $width', async (shape) => {
		const tiles = await tray(shape.count, shape.width);

		expect(rowsOf(tiles).map((row) => row.length)).toEqual(shape.rows);
	});

	// no span: other is one cell like the amounts, standing in the cell after the last of them, and
	// a short last row leaves what it does not fill empty.
	it.each(CASES)('sets other in the cell after the amounts for $count at $width', async (shape) => {
		const tiles = await tray(shape.count, shape.width);
		const edge = content(tiles);
		const cells = rowsOf(tiles).flat();
		const width = cells[0]?.getBoundingClientRect().width ?? 0;

		for (const row of rowsOf(tiles)) {
			expect(row[0]?.getBoundingClientRect().left).toBeCloseTo(edge.left, 0);
		}
		for (const cell of cells) expect(cell.getBoundingClientRect().width).toBeCloseTo(width, 0);
		expect(cells[cells.length - 1]?.classList.contains('other')).toBe(true);
		expect(tiles.lastElementChild?.previousElementSibling?.classList.contains('other')).toBe(true);
	});

	type Box = { left: number; top: number; right: number; bottom: number };

	/**
	 * every line the tray's boxes draw, as a box on the page. a pseudo-element has no rect of its own,
	 * so each is its resolved offsets and size laid on the padding box of the box drawing it. the
	 * entry's `::before` is its focus ring's layer, not a line, so the entry is read for `::after`.
	 */
	function ruled(tiles: HTMLElement): { name: string; box: Box }[] {
		const found: { name: string; box: Box }[] = [];
		for (const owner of Array.from(tiles.querySelectorAll<HTMLElement>(':scope > *'))) {
			if (owner.getClientRects().length === 0) continue;
			const at = owner.getBoundingClientRect();
			for (const pseudo of owner.matches('.entry') ? ['::after'] : ['::before', '::after']) {
				const line = getComputedStyle(owner, pseudo);
				if (line.content === 'none') continue;
				const left = at.left + parseFloat(line.left);
				const top = at.top + parseFloat(line.top);
				found.push({
					name: `${owner.textContent?.trim() || owner.className}${pseudo}`,
					box: {
						left,
						top,
						right: left + parseFloat(line.width),
						bottom: top + parseFloat(line.height)
					}
				});
			}
		}
		return found;
	}

	/** the horizontals' pieces at one height joined into the one rule they draw, in page order. */
	function joined(pieces: Box[]): Box[] {
		const rules: Box[] = [];
		for (const piece of [...pieces].sort((a, b) => a.top - b.top || a.left - b.left)) {
			const last = rules[rules.length - 1];
			if (
				last &&
				Math.abs(last.top - piece.top) < SUBPIXEL &&
				piece.left <= last.right + SUBPIXEL
			) {
				last.right = Math.max(last.right, piece.right);
			} else rules.push({ ...piece });
		}
		return rules;
	}

	// measure the gaps from the first row and the bounds from the tray. a short row
	// has the same two dividers even when only its first cell holds a choice.
	function owed(tiles: HTMLElement): { verticals: Box[]; horizontals: Box[] } {
		const edge = content(tiles);
		const rows = rowsOf(tiles).map((row) => row.map((tile) => tile.getBoundingClientRect()));
		const first = rows[0] as DOMRect[];
		const entry = tiles.querySelector<HTMLElement>(':scope > .entry');
		const open = entry && entry.getClientRects().length > 0;
		const belowRows = rows.slice(1);
		if (open) belowRows.push([entry.getBoundingClientRect()]);
		const horizontals = belowRows.map((below, at) => {
			const above = rows[at] as DOMRect[];
			const middle = ((above[0] as DOMRect).bottom + (below[0] as DOMRect).top) / 2;
			return { ...edge, top: middle - 0.5, bottom: middle + 0.5 };
		});
		const verticals = rows.flatMap((row, at) =>
			first.slice(1).map((cell, column) => {
				const middle = ((first[column] as DOMRect).right + cell.left) / 2;
				return {
					left: middle - 0.5,
					right: middle + 0.5,
					top: horizontals[at - 1]?.top ?? (row[0] as DOMRect).top,
					bottom: horizontals[at]?.bottom ?? (row[0] as DOMRect).bottom
				};
			})
		);
		return { verticals, horizontals };
	}

	// computed lengths are floats summed from layout units of 1/64px; a line's end is judged to
	// within 0.02px, far under the 0.5px the hairline's half is.
	const SUBPIXEL = 0.02;

	function near(drawn: Box[], expected: Box[], name: string): void {
		expect(drawn, name).toHaveLength(expected.length);
		drawn.forEach((box, at) => {
			const want = expected[at] as Box;
			for (const side of ['left', 'top', 'right', 'bottom'] as const) {
				expect(Math.abs(box[side] - want[side]), `${name} ${at} ${side}`).toBeLessThan(0.05);
			}
		});
	}

	const OPEN = CASES.flatMap((shape) => [false, true].map((open) => ({ ...shape, open })));

	async function opened(shape: (typeof OPEN)[number]): Promise<HTMLElement> {
		const tiles = await tray(shape.count, shape.width);
		if (shape.open) {
			(tiles.querySelector('.other input') as HTMLInputElement).click();
			await settle();
			(tiles.querySelector('.entry input') as HTMLInputElement).blur();
		}
		return tiles;
	}

	it.each([0, 1])('leaves the bare input unruled with %i suggested amounts', async (count) => {
		const tiles = await tray(count, '375px');
		expect(tiles.classList.contains('bare')).toBe(true);
		expect(ruled(tiles)).toHaveLength(0);
	});

	it.each(OPEN)(
		'spans all three columns for $count amounts at $width, entry open $open',
		async (shape) => {
			const tiles = await opened(shape);
			expect(tiles.querySelectorAll('input[type=radio]')).toHaveLength(shape.count + 1);
			const entry = tiles.querySelector('.entry') as HTMLElement;
			expect(entry.getClientRects().length > 0).toBe(shape.open);
			const lines = ruled(tiles).map(({ box }) => box);
			const expected = owed(tiles);
			const byLeft = (a: Box, b: Box) => a.top - b.top || a.left - b.left;

			expect(getComputedStyle(tiles).backgroundImage).toBe('none');
			near(
				lines.filter((box) => box.bottom - box.top > box.right - box.left).sort(byLeft),
				expected.verticals.sort(byLeft),
				'vertical'
			);
			near(
				joined(lines.filter((box) => box.right - box.left > box.bottom - box.top)),
				expected.horizontals,
				'horizontal'
			);
		}
	);

	// nothing ruled between two boxes reaches into the tray's pad or the hairline around it.
	it.each(OPEN)(
		'keeps every line inside the tray’s pad, $count amounts at $width, entry open $open',
		async (shape) => {
			const tiles = await opened(shape);
			const drawn = getComputedStyle(tiles);
			const at = tiles.getBoundingClientRect();
			const inset = parseFloat(drawn.borderTopWidth) + parseFloat(drawn.paddingTop);

			expect(ruled(tiles).length).toBeGreaterThan(0);
			for (const { name, box } of ruled(tiles)) {
				expect(box.left, name).toBeGreaterThanOrEqual(at.left + inset - SUBPIXEL);
				expect(box.top, name).toBeGreaterThanOrEqual(at.top + inset - SUBPIXEL);
				expect(box.right, name).toBeLessThanOrEqual(at.right - inset + SUBPIXEL);
				expect(box.bottom, name).toBeLessThanOrEqual(at.bottom - inset + SUBPIXEL);
			}
		}
	);

	// a vertical reaching into a gap crosses the whole hairline ruled across it, and each end of a
	// vertical is the tray's inset or the far edge of a rule, so the board meets at its crossings.
	it.each(OPEN)(
		'meets each horizontal with the verticals that reach it, $count amounts at $width, entry open $open',
		async (shape) => {
			const tiles = await opened(shape);
			const lines = ruled(tiles).map(({ box }) => box);
			const rules = joined(lines.filter((box) => box.right - box.left > box.bottom - box.top));
			const uprights = lines.filter((box) => box.bottom - box.top > box.right - box.left);
			const drawn = getComputedStyle(tiles);
			const inset = parseFloat(drawn.borderTopWidth) + parseFloat(drawn.paddingTop);
			const edge = tiles.getBoundingClientRect();
			const crosses = (line: Box, rule: Box) =>
				rule.left <= line.left + SUBPIXEL && rule.right >= line.right - SUBPIXEL;

			for (const line of uprights) {
				const top = Math.abs(line.top - (edge.top + inset)) < 0.05;
				const bottom = Math.abs(line.bottom - (edge.bottom - inset)) < 0.05;
				const startsOn = rules.some(
					(rule) => Math.abs(rule.top - line.top) < 0.05 && crosses(line, rule)
				);
				const endsOn = rules.some(
					(rule) => Math.abs(rule.bottom - line.bottom) < 0.05 && crosses(line, rule)
				);
				expect(top || startsOn, `a vertical starting at ${line.top}`).toBe(true);
				expect(bottom || endsOn, `a vertical ending at ${line.bottom}`).toBe(true);
			}
			// even a row of one meets the rule above the open entry.
			const gap = parseFloat(drawn.rowGap);
			for (const rule of rules) {
				const above = rowsOf(tiles).find((row) => {
					const foot = (row[0] as HTMLElement).getBoundingClientRect().bottom;
					return foot < rule.top && rule.top - foot < gap;
				});
				expect(above).toBeDefined();
				expect(
					uprights.some(
						(line) =>
							line.top <= rule.top + SUBPIXEL &&
							line.bottom >= rule.bottom - SUBPIXEL &&
							crosses(line, rule)
					),
					`the rule at ${rule.top}`
				).toBe(true);
			}
		}
	);

	// the tiles stand as far from each other, on both axes, as the first row and column stand from
	// the tray's hairline: the gap is the tray's own pad.
	it.each(['1440px', '375px'])('stands the tiles a pad apart at %s', async (width) => {
		const tiles = await tray(5, width);
		const pad = parseFloat(getComputedStyle(tiles).paddingTop);
		const [first = [], second = []] = rowsOf(tiles);
		const box = (tile: HTMLElement | undefined) => (tile as HTMLElement).getBoundingClientRect();

		expect(pad).toBe(4);
		expect(box(first[1]).left - box(first[0]).right).toBeCloseTo(pad, 1);
		expect(box(first[2]).left - box(first[1]).right).toBeCloseTo(pad, 1);
		expect(box(second[0]).top - box(first[0]).bottom).toBeCloseTo(pad, 1);
		expect(content(tiles).left - box(first[0]).left).toBeCloseTo(0, 1);
	});

	// the chosen tile is a pill: the card's own face on the tray, rounded at the inner corner and
	// raised by the lift, with no edge drawn around it; the rest rest bare on the fill and step it
	// one rung under the pointer.
	it('raises the chosen tile as a rounded face and steps a resting one under the pointer', async () => {
		const tiles = await tray(5, '1440px');
		const labels = Array.from(tiles.querySelectorAll<HTMLElement>(':scope > label'));
		const chosen = labels.find((tile) =>
			(tile.getAttribute('part') ?? '').split(' ').includes('selected')
		) as HTMLElement;
		const resting = labels.find((tile) => tile !== chosen) as HTMLElement;
		const card = getComputedStyle(tiles.closest('[part~="card"]') as HTMLElement);
		const drawn = getComputedStyle(chosen);

		expect(drawn.backgroundColor).toBe(card.backgroundColor);
		expect(drawn.borderTopLeftRadius).toBe(getComputedStyle(resting).borderTopLeftRadius);
		expect(parseFloat(drawn.borderTopLeftRadius)).toBeGreaterThan(0);
		expect(drawn.boxShadow).not.toBe('none');
		expect(drawn.borderTopWidth).toBe('0px');
		expect(getComputedStyle(resting).backgroundColor).toBe('rgba(0, 0, 0, 0)');

		await userEvent.hover(resting);
		expect(getComputedStyle(resting).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
		expect(getComputedStyle(resting).backgroundColor).not.toBe(
			getComputedStyle(tiles).backgroundColor
		);
		await userEvent.unhover(resting);
	});

	// the ring the registry's button draws: two pixels of the focus ring, laid against the tile, on a
	// resting tile and on the chosen one alike, and the chosen one keeps its lift under it.
	it('rings a tile the keys reach with two pixels against its edge, chosen or not', async () => {
		const tiles = await tray(5, '1440px');
		const inputs = Array.from(tiles.querySelectorAll<HTMLInputElement>(':scope > label input'));
		const chosen = inputs.find((input) => input.checked) as HTMLInputElement;
		chosen.focus();
		await userEvent.keyboard('{ArrowRight}');
		const now = inputs.find((input) => input.checked) as HTMLInputElement;
		const tile = now.closest('label') as HTMLElement;
		const drawn = getComputedStyle(tile);

		expect(now).not.toBe(chosen);
		expect(tiles.getRootNode() instanceof ShadowRoot).toBe(true);
		expect((tiles.getRootNode() as ShadowRoot).activeElement).toBe(now);
		expect(drawn.outlineStyle).toBe('solid');
		expect(drawn.outlineWidth).toBe('2px');
		expect(drawn.outlineOffset).toBe('0px');
		expect(drawn.boxShadow).not.toBe('none');
	});

	// the tiles stand a pad apart, so a focused tile's ring reaches no further than that pad and never
	// over the tile beside it or the one under it.
	it.each(['1440px', '375px'])(
		'keeps a focused tile’s ring off its neighbours at %s',
		async (width) => {
			const tiles = await tray(5, width);
			const [first = [], second = []] = rowsOf(tiles);
			const tile = first[1] as HTMLElement;
			(tile.querySelector('input') as HTMLInputElement).focus();
			await userEvent.keyboard('{ArrowLeft}{ArrowRight}');
			const drawn = getComputedStyle(tile);
			const reach = Number.parseFloat(drawn.outlineOffset) + Number.parseFloat(drawn.outlineWidth);
			const box = tile.getBoundingClientRect();
			const after = (first[2] as HTMLElement).getBoundingClientRect();
			const before = (first[0] as HTMLElement).getBoundingClientRect();
			const under = (second[1] as HTMLElement).getBoundingClientRect();

			expect(tile.matches(':has(:focus-visible)')).toBe(true);
			expect(drawn.outlineStyle).toBe('solid');
			expect(box.right + reach).toBeLessThan(after.left);
			expect(box.left - reach).toBeGreaterThan(before.right);
			expect(box.bottom + reach).toBeLessThan(under.top);
		}
	);

	// the design sets the figures at the regular weight and the chosen one a step heavier: the face
	// and the lift are not the only things that say chosen.
	it('draws the amounts at the regular weight and the chosen one at the medium', async () => {
		const tiles = await tray(5, '1440px');
		const weights = () =>
			Array.from(tiles.querySelectorAll<HTMLElement>(':scope > label'), (tile) => ({
				chosen: (tile.getAttribute('part') ?? '').split(' ').includes('selected'),
				weight: getComputedStyle(tile).fontWeight
			}));

		expect(weights().filter((tile) => tile.chosen)).toHaveLength(1);
		for (const tile of weights()) expect(tile.weight).toBe(tile.chosen ? '500' : '400');
		(
			tiles.querySelectorAll<HTMLInputElement>(':scope > label input')[1] as HTMLInputElement
		).click();
		await settle();
		expect(weights().map((tile) => tile.weight)).toEqual([
			'400',
			'500',
			'400',
			'400',
			'400',
			'400'
		]);
	});

	it.each(['label', '.other'])('keeps dividers still while pressing %s', async (selector) => {
		const tiles = await tray(3, '375px');
		const tile = tiles.querySelector(selector) as HTMLElement;
		const before = tile.getBoundingClientRect();

		const state = await pressed(tile, () => {
			const held = tile.getBoundingClientRect();
			expect(held.left).toBe(before.left);
			expect(held.width).toBe(before.width);
			expect(held.height).toBe(before.height);
			return tile.matches(':active') ? 'pressed' : 'idle';
		});
		expect(state).toBe('pressed');
	});

	// other chosen: the entry opens under the tray's tiles on a row of its own.
	it('opens the entry across a whole row under the tiles once other is chosen', async () => {
		const tiles = await tray(6, '1440px');
		(tiles.querySelector('.other input') as HTMLInputElement).click();
		await settle();
		const entry = tiles.querySelector('.entry') as HTMLElement;
		const edge = content(tiles);
		const box = entry.getBoundingClientRect();
		const lowest = Math.max(
			...rowsOf(tiles)
				.flat()
				.map((tile) => tile.getBoundingClientRect().bottom)
		);

		expect(box.left).toBeCloseTo(edge.left, 0);
		expect(box.right).toBeCloseTo(edge.right, 0);
		expect(box.top).toBeGreaterThan(lowest);
	});
});

// the lines between the options on a tray stop at its inner pad: nothing ruled between two options
// reaches into the pad or the hairline around it, on either axis, at either side of the wide
// breakpoint. a pseudo-element has no rect of its own, so each line's box is its resolved offsets
// and size laid on the padding box of the option drawing it.
describe('the lines between a tray’s options', () => {
	afterEach(async () => {
		document.body.style.inlineSize = '';
		await cdp().send('Emulation.setEmulatedMedia', { features: [] });
	});

	type Box = { left: number; top: number; right: number; bottom: number };

	/** the tray's content box: inside its hairline and its pad. */
	function inner(tray: HTMLElement): Box {
		const box = tray.getBoundingClientRect();
		const drawn = getComputedStyle(tray);
		return {
			left: box.left + parseFloat(drawn.borderLeftWidth) + parseFloat(drawn.paddingLeft),
			top: box.top + parseFloat(drawn.borderTopWidth) + parseFloat(drawn.paddingTop),
			right: box.right - parseFloat(drawn.borderRightWidth) - parseFloat(drawn.paddingRight),
			bottom: box.bottom - parseFloat(drawn.borderBottomWidth) - parseFloat(drawn.paddingBottom)
		};
	}

	/** every line the tray's children draw, as a named box on the page. */
	function lines(tray: HTMLElement): { name: string; box: Box }[] {
		const found: { name: string; box: Box }[] = [];
		for (const option of Array.from(
			tray.querySelectorAll<HTMLElement>(':scope > label, :scope > .entry')
		)) {
			const at = option.getBoundingClientRect();
			const own = getComputedStyle(option);
			if (own.display === 'none') continue;
			const left = at.left + parseFloat(own.borderLeftWidth);
			const top = at.top + parseFloat(own.borderTopWidth);
			for (const pseudo of ['::before', '::after'] as const) {
				const line = getComputedStyle(option, pseudo);
				if (line.content === 'none') continue;
				const x = left + parseFloat(line.left);
				const y = top + parseFloat(line.top);
				found.push({
					name: `${option.textContent?.trim() || option.className}${pseudo}`,
					box: {
						left: x,
						top: y,
						right: x + parseFloat(line.width),
						bottom: y + parseFloat(line.height)
					}
				});
			}
		}
		return found;
	}

	// computed lengths are floats summed from layout units of 1/64px; a line reaching across a rule
	// is judged to within 0.02px, far under the 0.5px the hairline's half is.
	const SUBPIXEL = 0.02;

	/** what each line lies outside the tray's content box by, on each side — all zero when inside. */
	function overreach(tray: HTMLElement): Record<string, Box> {
		const edge = inner(tray);
		const over = (by: number): number => (by > SUBPIXEL ? by : 0);
		return Object.fromEntries(
			lines(tray).map(({ name, box }) => [
				name,
				{
					left: over(edge.left - box.left),
					top: over(edge.top - box.top),
					right: over(box.right - edge.right),
					bottom: over(box.bottom - edge.bottom)
				}
			])
		);
	}

	const INSIDE = { left: 0, top: 0, right: 0, bottom: 0 };

	// one card on each side of the wide breakpoint at a 16px root, the amount tray's lines inside its
	// pad at either; the next case reads the columns at the breakpoint's edge.
	it.each([
		{ card: '416px', columns: 3, rows: 2 },
		{ card: '300px', columns: 3, rows: 2 }
	])(
		'sets 3 amounts and other $columns across on a $card card, its lines inside the pad',
		async ({ card, columns, rows }) => {
			const { host, shadow } = await mount({
				...CONFIG,
				currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [2500, 5000, 10_000] }]
			});
			host.style.display = 'block';
			host.style.inlineSize = card;
			await settle();
			await new Promise(requestAnimationFrame);
			const tiles = shadow.querySelector('.tiles') as HTMLElement;
			const tops = new Set(
				Array.from(tiles.querySelectorAll(':scope > label'), (tile) =>
					Math.round(tile.getBoundingClientRect().top)
				)
			);

			expect(getComputedStyle(tiles).gridTemplateColumns.split(' ')).toHaveLength(columns);
			expect(tops.size).toBe(rows);
			// two verticals per row and three pieces of the horizontal between them.
			const reach = overreach(tiles);
			expect(Object.keys(reach)).toHaveLength(7);
			for (const [name, by] of Object.entries(reach)) expect(by, name).toEqual(INSIDE);
		}
	);

	// the card's wide breakpoint is 26em of its own clamped root, so its edge is a card 390px across
	// at the 15px floor and 416px at the 16px ceiling. the tray is three across on
	// both sides of it, with both dividers continuing beside other.
	it.each([
		{ root: '12px', clamped: 15, card: 390 },
		{ root: '16px', clamped: 16, card: 416 },
		{ root: '24px', clamped: 16, card: 416 }
	])(
		'keeps the amounts three across either side of a $card px card at a $clamped px root',
		async ({ root, clamped, card }) => {
			const board = async (width: number) => {
				document.documentElement.style.fontSize = root;
				const mounted = await mount({
					...CONFIG,
					currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [2500, 5000, 10_000] }]
				});
				mounted.host.style.display = 'block';
				mounted.host.style.inlineSize = `${width}px`;
				await settle();
				await new Promise(requestAnimationFrame);
				const tiles = mounted.shadow.querySelector('.tiles') as HTMLElement;
				const dividers = lines(tiles).map(({ box }) => box);
				return {
					root: parseFloat(getComputedStyle(mounted.card).fontSize),
					columns: getComputedStyle(tiles).gridTemplateColumns.split(' ').length,
					verticals: dividers.filter((box) => box.bottom - box.top > box.right - box.left),
					horizontals: dividers.filter((box) => box.bottom - box.top < box.right - box.left)
				};
			};

			for (const width of [card - 1, card]) {
				const drawn = await board(width);
				expect(drawn.root, `the card's root clamps ${root} to ${clamped}px`).toBe(clamped);
				expect(drawn.columns, `${width}px`).toBe(3);
				expect(drawn.verticals, `${width}px`).toHaveLength(4);
				expect(drawn.horizontals, `${width}px`).toHaveLength(3);
			}
		}
	);

	async function mountAt(config: FormConfig, width: string, scheme: string): Promise<ShadowRoot> {
		await cdp().send('Emulation.setEmulatedMedia', {
			features: [{ name: 'prefers-color-scheme', value: scheme }]
		});
		document.body.style.inlineSize = width;
		const { shadow } = await mount(config);
		await new Promise(requestAnimationFrame);
		return shadow;
	}

	const CADENCES = [
		{ frequencies: ['one_time', 'monthly'] as const },
		{ frequencies: ['one_time', 'monthly', 'yearly'] as const }
	].flatMap(({ frequencies }) =>
		['1440px', '375px', '300px', '200px'].flatMap((width) =>
			['light', 'dark'].map((scheme) => ({ frequencies, width, scheme }))
		)
	);

	it.each(CADENCES)(
		'keeps the How often tray’s lines inside its pad for $frequencies at $width, $scheme',
		async ({ frequencies, width, scheme }) => {
			const shadow = await mountAt({ ...CONFIG, frequencies: [...frequencies] }, width, scheme);
			const track = shadow.querySelector('.segment') as HTMLElement;
			const reach = overreach(track);
			const cells = Array.from(track.querySelectorAll(':scope > label'), (option) =>
				option.getBoundingClientRect()
			);
			const rows = [...new Set(cells.map((cell) => cell.top))];
			const columns = cells.filter((cell) => cell.top === rows[0]);
			const bounds = inner(track);
			const drawn = lines(track).map(({ box }) => box);
			const across = drawn.filter((box) => box.bottom - box.top === 1);
			const down = drawn.filter((box) => box.right - box.left === 1);
			expect(cells).toHaveLength(frequencies.length);
			expect(across).toHaveLength(rows.length - 1);
			for (const [i, line] of across.entries()) {
				const above = cells.find((cell) => cell.top === rows[i]) as DOMRect;
				expect(line.top + 0.5).toBeCloseTo((above.bottom + (rows[i + 1] as number)) / 2, 1);
				expect(line.left).toBeCloseTo(bounds.left, 1);
				expect(line.right).toBeCloseTo(bounds.right, 1);
			}
			expect(down).toHaveLength((columns.length - 1) * rows.length);
			for (const [i, line] of down.entries()) {
				const row = Math.floor(i / (columns.length - 1));
				const column = i % (columns.length - 1);
				const gap =
					((columns[column] as DOMRect).right + (columns[column + 1] as DOMRect).left) / 2;
				expect(line.left + 0.5).toBeCloseTo(gap, 1);
				expect(line.top).toBeCloseTo(across[row - 1]?.top ?? bounds.top, 1);
				expect(line.bottom).toBeCloseTo(across[row]?.bottom ?? bounds.bottom, 1);
			}
			for (const [name, by] of Object.entries(reach)) expect(by, name).toEqual(INSIDE);
		}
	);

	it('keeps the wrapped How often grid still while pressing Yearly', async () => {
		const shadow = await mountAt(
			{ ...CONFIG, frequencies: ['one_time', 'monthly', 'yearly'] },
			'300px',
			'light'
		);
		const track = shadow.querySelector('.segment') as HTMLElement;
		const yearly = track.querySelector('label:last-child') as HTMLElement;
		const before = lines(track);
		expect(before).toHaveLength(3);
		expect(
			await pressed(yearly, () => {
				expect(lines(track)).toEqual(before);
				return yearly.matches(':active') ? 'pressed' : 'idle';
			})
		).toBe('pressed');
	});

	// the track's lines turn at `@container (width < 17.5em)` and `(width < 11.5em)` in ./parts.css,
	// three and two of `.segment`'s track minimum in ./layout.css and the `--_sp2` gaps between them,
	// written by hand because a container condition cannot read `var()` ("turns the How often lines
	// at the widths its track wraps at" in ../element.dom.spec.ts recomputes them). the track's own
	// content box is sized a px under each edge, at it and a px over it, and the rows and the lines
	// are read together: a literal that drifted from the grid draws a line in the pad before a
	// wrapped option, or drops one between two options on a row. `em` in all three is the track's
	// own font-size. the card's chrome around the track is measured on a card under the wide
	// breakpoint, which every width here stays under.
	it.each([
		{
			edge: 17.5,
			frequencies: ['one_time', 'monthly', 'yearly'] as const,
			wrapped: [false, true, true],
			across: [false, true, true]
		},
		{
			edge: 11.5,
			frequencies: ['one_time', 'monthly'] as const,
			wrapped: [false, false],
			across: [false, true]
		}
	])(
		'wraps the How often track and its lines at a $edge em content box, and not a px over it',
		async ({ edge, frequencies, wrapped, across }) => {
			const { host, shadow } = await mount({ ...CONFIG, frequencies: [...frequencies] });
			host.style.display = 'block';
			const track = shadow.querySelector('.segment') as HTMLElement;
			const options = Array.from(track.querySelectorAll<HTMLElement>(':scope > label'));
			const sized = async (card: number) => {
				host.style.inlineSize = `${card}px`;
				await new Promise(requestAnimationFrame);
				const box = inner(track);
				return {
					width: box.right - box.left,
					rows: new Set(options.map((option) => Math.round(option.getBoundingClientRect().top)))
						.size,
					verticals: options.map(
						(option) => getComputedStyle(option, '::before').content !== 'none'
					),
					reach: overreach(track)
				};
			};

			const probe = 320;
			const chrome = probe - (await sized(probe)).width;
			const target = edge * parseFloat(getComputedStyle(track).fontSize);
			for (const [by, rows, verticals] of [
				[-1, 2, wrapped],
				[0, 1, across],
				[1, 1, across]
			] as const) {
				const at = await sized(target + by + chrome);
				const label = `${by}px from ${target}px`;

				expect(Math.abs(at.width - (target + by)), label).toBeLessThanOrEqual(SUBPIXEL);
				expect(at.rows, label).toBe(rows);
				expect(at.verticals, label).toEqual(verticals);
				expect(Object.keys(at.reach), label).toHaveLength(
					verticals.filter(Boolean).length + rows - 1
				);
				for (const [name, reach] of Object.entries(at.reach)) {
					expect(reach, `${name}, ${label}`).toEqual(INSIDE);
				}
			}
		}
	);
});

describe('the free entry as laid out', () => {
	// the input covers every pixel of the surface it is typed on (`[part~='amount-input']` in
	// ../styles/parts.css), on a tray of tiles and on a bare one alike. measured on the input and not
	// the tile: the tile spanning the row says nothing about the figure inside it, and a rule from
	// another block reaching `.entry` holds the input to one column of the tray's grid, cutting
	// `Amount` short while the tile still spans the row. both axes, because a press on the surface
	// above or below a figure held to its own line lands on no input at all.
	it('gives the figure the whole of the free entry, with presets and without', async () => {
		const presetless: FormConfig = {
			...CONFIG,
			currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [] }]
		};
		for (const config of [CONFIG, presetless]) {
			const { host, shadow } = await mount(config);
			try {
				host.style.inlineSize = '375px';
				const other = shadow.querySelector('.other input') as HTMLInputElement | null;
				other?.click();
				await settle();
				const box = shadow.querySelector("[part~='amount-input']") as HTMLElement;
				const figure = (
					shadow.querySelector("[part~='amount-input'] input") as HTMLElement
				).getBoundingClientRect();
				const presets = `${config.currencies[0].suggestedAmountsMinor.length} presets`;

				expect(box.clientWidth, presets).toBeGreaterThan(0);
				expect(Math.abs(figure.width - box.clientWidth), `${presets}: width`).toBeLessThanOrEqual(
					DEVICE_PIXEL
				);
				expect(
					Math.abs(figure.height - box.clientHeight),
					`${presets}: height`
				).toBeLessThanOrEqual(DEVICE_PIXEL);
			} finally {
				host.remove();
			}
		}
	});
});

/*
 * the pair of boxes under "Your name", whose labels stand inside them.
 *
 * a floating label is a label that moved, so what is measured is where its words are drawn rather
 * than whether a rule declaring it exists: resting they sit vertically centred inside the 56px
 * `.ds-float-box` at 14px, and once the box has the caret or a value they sit inset near its top at
 * 12px/500 while the box keeps its 56px height. the refusal the box is carrying is no part of that
 * — it stands 4px under the box in `.ds-group-item` without stretching its sibling. a lightweight
 * DOM lays out none of it, and a rule that floated nothing would read as a fix.
 */
describe('the labels on the pair under the name', () => {
	function field(
		shadow: ShadowRoot,
		id: string
	): {
		input: HTMLElement;
		box: HTMLElement;
		label: HTMLElement;
		item: HTMLElement;
		refusal: HTMLElement;
	} {
		const input = shadow.querySelector(id) as HTMLElement;
		const label = shadow.querySelector(`label[for="${id.slice(1)}"]`) as HTMLElement;
		return {
			input,
			box: (input.closest('.ds-float-box') ?? input) as HTMLElement,
			label,
			item: (input.closest('.ds-group-item') ?? input.closest('.field-row')) as HTMLElement,
			refusal: shadow.querySelector(`${id}-problem`) as HTMLElement
		};
	}

	/** the text words' drawn box inside a label, read by a Range so `text-align: start` is measured. */
	function ink(label: HTMLElement): DOMRect {
		const range = document.createRange();
		range.selectNodeContents(label);
		return range.getBoundingClientRect();
	}

	/**
	 * a weight token as the engine resolved it, read the way `step` above reads a size: what a
	 * control is measured against is the token the sheet spends, not a number restated here.
	 */
	function weight(shadow: ShadowRoot, token: string): string {
		const probe = document.createElement('div');
		probe.style.cssText = `font-weight: var(${token})`;
		themed(shadow).appendChild(probe);
		const resolved = getComputedStyle(probe).fontWeight;
		probe.remove();
		return resolved;
	}

	it('draws the Your name legend 4px above a 2-column 8px grid of 56px boxes', async () => {
		const { shadow } = await mount();
		await atDetails(shadow);
		const fieldset = shadow.querySelector('fieldset.ds-input-group-fieldset') as HTMLElement;
		const legend = fieldset.querySelector(':scope > legend.ds-input-group-legend') as HTMLElement;
		const grid = fieldset.querySelector(
			':scope > .ds-input-group.ds-input-group-pair'
		) as HTMLElement;
		const first = field(shadow, '#first-name');
		const last = field(shadow, '#last-name');

		expect(legend.textContent).toBe('Your name');
		expect(parseFloat(getComputedStyle(legend).fontSize)).toBeCloseTo(14, 1);
		expect(getComputedStyle(legend).fontWeight).toBe('500');
		expect(getComputedStyle(legend).color).toBe(used(shadow, '--_n12'));
		expect(grid.getBoundingClientRect().top - legend.getBoundingClientRect().bottom).toBeCloseTo(
			4,
			0
		);
		expect(first.box.getBoundingClientRect().height).toBeCloseTo(56, 1);
		expect(last.box.getBoundingClientRect().height).toBeCloseTo(56, 1);
		expect(
			last.box.getBoundingClientRect().left - first.box.getBoundingClientRect().right
		).toBeCloseTo(8, 0);
	});

	// resting inside the empty unfocused box at 14px/400/`--gray-11` (17px inside the 1px border,
	// 18px from box top), rising inset near the top of the box at 12px/500 (7px inside the 1px
	// border, 8px from box top) when filled or focused (`--accent-11` while focused, `--gray-11`
	// when filled and unfocused).
	it('floats the inset label from 14px resting to 12px at the top of the box on focus and fill', async () => {
		const { shadow } = await mount();
		await atDetails(shadow);
		const { input, box, label } = field(shadow, '#first-name');

		const restingStyle = getComputedStyle(label);
		const restingTop = label.getBoundingClientRect().top - box.getBoundingClientRect().top;
		expect(parseFloat(restingStyle.fontSize)).toBeCloseTo(14, 1);
		expect(restingStyle.fontWeight).toBe('400');
		expect(paintedBytes(restingStyle.color)).toEqual(paintedBytes(used(shadow, '--_n11')));
		expect(restingTop).toBeCloseTo(18, 1);

		await caretOn(input);
		void getComputedStyle(label).insetBlockStart;
		await landed(label);
		const focusedStyle = getComputedStyle(label);
		const focusedTop = label.getBoundingClientRect().top - box.getBoundingClientRect().top;
		expect(parseFloat(focusedStyle.fontSize)).toBeCloseTo(12, 1);
		expect(focusedStyle.fontWeight).toBe('500');
		expect(paintedBytes(focusedStyle.color)).toEqual(paintedBytes(used(shadow, '--_a11')));
		expect(focusedTop).toBeCloseTo(8, 1);
		expect(focusedTop).toBeLessThan(restingTop);

		fill(shadow, '#first-name', 'Ada');
		(shadow.activeElement as HTMLElement | null)?.blur();
		void getComputedStyle(label).insetBlockStart;
		await landed(label);
		const filledStyle = getComputedStyle(label);
		const filledTop = label.getBoundingClientRect().top - box.getBoundingClientRect().top;
		expect(parseFloat(filledStyle.fontSize)).toBeCloseTo(12, 1);
		expect(filledStyle.fontWeight).toBe('500');
		expect(paintedBytes(filledStyle.color)).toEqual(paintedBytes(used(shadow, '--_n11')));
		expect(filledTop).toBeCloseTo(8, 1);
	});

	// the floor under the floated label on the smallest root the card allows: this label is the
	// field's own visible name — what a donor checks a typed value against — rather than fine print,
	// so `./parts.css` holds `.ds-float-label`'s `--ds-text-xs` at 12px instead of letting it drop
	// to 11.25px at the clamp's 15px floor.
	it('holds the floated label at its floor on the smallest root the card allows', async () => {
		document.documentElement.style.fontSize = '15px';
		const { shadow } = await mount();
		await atDetails(shadow);
		const { label } = field(shadow, '#first-name');

		fill(shadow, '#first-name', 'Ada');
		void getComputedStyle(label).fontSize;
		await landed(label);

		// and it is a case only while the step itself is genuinely under the floor here.
		expect(step(shadow, '--_t-xs')).toBeLessThan(12);
		expect(parseFloat(getComputedStyle(label).fontSize)).toBeGreaterThanOrEqual(12);
	});

	// and the names a saved pledge's transfer details are read by (`.pledge-details .pledge-label` in
	// ./parts.css), on the same root: each is what tells a donor which value they are copying, so it
	// takes the same floor rather than the bottom of the band.
	it('holds a pledge’s detail labels at the floor on the smallest root the card allows', async () => {
		document.documentElement.style.fontSize = '15px';
		const { shadow, card } = await mount();
		const block = createPledgeBlock(document, () => {});
		card.appendChild(block.root);
		block.update({
			notice: null,
			summary: [{ label: 'Shares', value: '25' }],
			details: [
				{ label: 'Account number', value: '0123456789', copy: 'account number', mono: true }
			],
			benefits: null
		});
		const label = shadow.querySelector('.pledge-details .pledge-label') as HTMLElement;

		expect(step(shadow, '--_t-xs')).toBeLessThan(12);
		expect(parseFloat(getComputedStyle(label).fontSize)).toBeGreaterThanOrEqual(12);
	});

	it('draws the focus ring on .ds-float-box and none on .ds-float-input', async () => {
		const { shadow } = await mount();
		await atDetails(shadow);
		const { input, box } = field(shadow, '#first-name');

		await caretOn(input);
		void getComputedStyle(box).outlineColor;
		await landed(box);

		const boxStyle = getComputedStyle(box);
		const inputStyle = getComputedStyle(input);
		expect(boxStyle.outlineWidth).toBe('2px');
		expect(boxStyle.outlineOffset).toBe('2px');
		expect(paintedBytes(boxStyle.outlineColor)).toEqual(
			paintedBytes(used(shadow, '--_focus-ring'))
		);
		expect(inputStyle.boxShadow).toBe('none');
		expect(inputStyle.outlineStyle).toBe('none');
		expect(inputStyle.borderTopWidth).toBe('0px');
	});

	it('draws invalid border, label and 4px per-box error without stretching the sibling box', async () => {
		const { shadow } = await mount();
		await atDetails(shadow);
		fill(shadow, '#email', 'donor@example.org');
		fill(shadow, '#last-name', 'Lovelace');
		onward(shadow);
		await settle();

		const first = field(shadow, '#first-name');
		const last = field(shadow, '#last-name');
		(shadow.activeElement as HTMLElement | null)?.blur();
		void getComputedStyle(first.box).borderTopColor;
		void getComputedStyle(first.label).color;
		await landed(first.box);
		await landed(first.label);

		expect(first.refusal.hidden).toBe(false);
		expect(last.refusal.hidden).toBe(true);
		expect(paintedBytes(getComputedStyle(first.box).borderTopColor)).toEqual(
			paintedBytes(used(shadow, '--_bad-edge'))
		);
		expect(paintedBytes(getComputedStyle(first.label).color)).toEqual(
			paintedBytes(used(shadow, '--_bad'))
		);
		expect(paintedBytes(getComputedStyle(first.refusal).color)).toEqual(
			paintedBytes(used(shadow, '--_bad'))
		);
		expect(parseFloat(getComputedStyle(first.refusal).fontSize)).toBeCloseTo(12, 1);
		expect(parseFloat(getComputedStyle(first.refusal).lineHeight)).toBeCloseTo(16, 1);
		expect(
			first.refusal.getBoundingClientRect().top - first.box.getBoundingClientRect().bottom
		).toBeCloseTo(4, 0);
		expect(first.box.getBoundingClientRect().height).toBeCloseTo(56, 1);
		expect(last.box.getBoundingClientRect().height).toBeCloseTo(56, 1);

		await caretOn(first.input);
		void getComputedStyle(first.box).borderTopColor;
		void getComputedStyle(first.label).color;
		await landed(first.box);
		await landed(first.label);

		expect(paintedBytes(getComputedStyle(first.box).borderTopColor)).toEqual(
			paintedBytes(used(shadow, '--_bad-edge'))
		);
		expect(getComputedStyle(first.box).outlineWidth).toBe('2px');
		expect(paintedBytes(getComputedStyle(first.box).outlineColor)).toEqual(
			paintedBytes(used(shadow, '--_focus-ring'))
		);
		expect(paintedBytes(getComputedStyle(first.label).color)).toEqual(
			paintedBytes(used(shadow, '--_bad'))
		);
		expect(getComputedStyle(first.input).boxShadow).toBe('none');
	});

	// `.ds-float-box` follows `--donate-corner` through `--radius`.
	for (const [preset, expected] of [
		['square', '0px'],
		['soft', '6px'],
		['round', '12px']
	] as const) {
		it(`rounds .ds-float-box to ${expected} under --donate-corner: ${preset}`, async () => {
			page(`body { --donate-corner: ${preset}; }`);
			const { shadow } = await mount();
			await atDetails(shadow);
			const { box } = field(shadow, '#first-name');

			expect(getComputedStyle(box).borderTopLeftRadius).toBe(expected);
		});
	}

	// the refusal sits outside `::part(label)` so a host's label colour never recolours an error
	// sentence.
	it('hands a host’s one ::part(label) rule the ink in both positions', async () => {
		const { tag, shadow } = await mount();
		await atDetails(shadow);
		onward(shadow);
		await settle();
		const { input, label, refusal } = field(shadow, '#first-name');
		// the case's own literals, and neither rung the sheet spends: a position still taking its own
		// declaration reads as that rung rather than as this one. the label rests at 400 and floats
		// at 500, so 700 is neither position's own weight.
		const host = 'rgb(0, 128, 0)';
		const heavy = '700';
		page(`${tag}::part(label) { color: ${host}; font-weight: ${heavy}; }`);

		expect(host).not.toBe(used(shadow, '--_n11'));
		expect(host).not.toBe(used(shadow, '--_bad'));
		expect(refusal.hidden).toBe(false);
		void getComputedStyle(label).color;
		await landed(label);
		expect(getComputedStyle(label).color).toBe(host);
		expect(getComputedStyle(label).fontWeight).toBe(heavy);
		expect(getComputedStyle(refusal).color).toBe(used(shadow, '--_bad'));

		// the caret rather than a value: a value would answer the refusal and take the sentence away
		// before the floated position could be read with it.
		await caretOn(input);
		void getComputedStyle(label).insetBlockStart;
		await landed(label);

		expect(getComputedStyle(label).color).toBe(host);
		expect(getComputedStyle(label).fontWeight).toBe(heavy);
		expect(getComputedStyle(refusal).color).toBe(used(shadow, '--_bad'));
	});

	it('draws the box at one height in both states and leaves the step where it is', async () => {
		const { shadow } = await mount();
		await atDetails(shadow);
		const { box, label } = field(shadow, '#first-name');
		const stepNode = shadow.querySelector('.step-details') as HTMLElement;
		const drawn = box.getBoundingClientRect().height;
		const standing = stepNode.getBoundingClientRect().height;

		fill(shadow, '#first-name', 'Ada');
		void getComputedStyle(label).insetBlockStart;
		await landed(label);

		expect(box.getBoundingClientRect().height).toBe(drawn);
		expect(stepNode.getBoundingClientRect().height).toBe(standing);
	});

	it('draws the details step’s refusals at the regular weight, under a label over the box and one inside it', async () => {
		const { shadow } = await mount();
		await atDetails(shadow);
		onward(shadow);
		await settle();

		for (const id of ['#first-name', '#last-name', '#email']) {
			const { refusal } = field(shadow, id);
			expect(refusal.hidden).toBe(false);
			expect(getComputedStyle(refusal).fontWeight).toBe(weight(shadow, '--_w-normal'));
		}
	});

	it('draws the email box’s label over it, in the row’s own flow', async () => {
		const { shadow } = await mount();
		await atDetails(shadow);
		onward(shadow);
		await settle();
		const { input, label, item, refusal } = field(shadow, '#email');
		const style = getComputedStyle(label);

		expect(style.position).toBe('static');
		expect(style.backgroundImage).toBe('none');
		expect(label.getBoundingClientRect().bottom).toBeLessThanOrEqual(
			input.getBoundingClientRect().top
		);
		expect(input.hasAttribute('placeholder')).toBe(false);
		expect(input.closest('.ds-float-box')).toBe(null);
		expect(refusal.hidden).toBe(false);
		expect(refusal.parentElement).toBe(item);
		expect(refusal.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			input.getBoundingClientRect().bottom
		);
	});

	// logical inline insets align the resting and floated label with the inline-start edge in RTL.
	it('starts the label at the inline-start inset in a right-to-left document', async () => {
		document.documentElement.setAttribute('dir', 'rtl');
		const { shadow } = await mount();
		await atDetails(shadow);
		const { input, box, label } = field(shadow, '#first-name');
		const boxStyle = getComputedStyle(box);
		const inputStyle = getComputedStyle(input);
		// read in the same frame as the label each time: the step slides in from `translate: 0.75em 0`
		// (12px, ./motion.css) and may still be moving when it is read, which shifts the box and the
		// label together and says nothing about the label's inset.
		const rightInset = () =>
			box.getBoundingClientRect().right -
			parseFloat(boxStyle.borderRightWidth) -
			parseFloat(inputStyle.paddingInlineStart);

		expect(boxStyle.direction).toBe('rtl');
		expect(Math.abs(ink(label).right - rightInset())).toBeLessThanOrEqual(DEVICE_PIXEL);

		fill(shadow, '#first-name', 'Ada');
		void getComputedStyle(label).insetBlockStart;
		await landed(label);

		expect(Math.abs(ink(label).right - rightInset())).toBeLessThanOrEqual(DEVICE_PIXEL);
	});

	// long labels truncate inside `.ds-float-box` with an ellipsis rather than overflowing the box.
	it('cuts a long label with an ellipsis without overflowing .ds-float-box', async () => {
		const { shadow } = await mount();
		await atDetails(shadow);
		const { box, label } = field(shadow, '#first-name');
		label.textContent = 'A first name far too long to stand inside the box it names '.repeat(3);

		fill(shadow, '#first-name', 'Ada');
		void getComputedStyle(label).insetBlockStart;
		await landed(label);

		expect(getComputedStyle(label).textOverflow).toBe('ellipsis');
		expect(label.scrollWidth).toBeGreaterThan(label.clientWidth);
		expect(label.getBoundingClientRect().left).toBeGreaterThanOrEqual(
			box.getBoundingClientRect().left
		);
		expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(
			box.getBoundingClientRect().right
		);
	});

	// the IRA (QCD) panel (`../ira-panel.ts`) stands inside its own shadow root in the `payment`
	// slot, reusing the registry `.ds-float-box` and locking `.ira-panel` to `--_root-size` when a
	// host stylesheet matches `div`.
	it('draws the IRA (QCD) custodian box at 56px, marks empty submits invalid, and locks .ira-panel font size', async () => {
		const { shadow, iraHost } = await custodianOnReview();
		const iraShadow = iraHost.shadowRoot as ShadowRoot;
		const iraPanel = iraShadow.querySelector('.ira-panel') as HTMLElement;
		const box = iraShadow.querySelector('.ds-float-box') as HTMLElement;
		const custodian = iraShadow.querySelector('#custodian') as HTMLInputElement;
		const label = iraShadow.querySelector('label[for="custodian"]') as HTMLElement;
		const problem = iraShadow.querySelector('#custodian-problem') as HTMLElement;

		expect(box.getBoundingClientRect().height).toBeCloseTo(56, 1);
		expect(label.getBoundingClientRect().top - box.getBoundingClientRect().top).toBeCloseTo(18, 1);
		expect(label.getBoundingClientRect().bottom).toBeLessThanOrEqual(
			box.getBoundingClientRect().bottom
		);

		(shadow.querySelector("[part~='submit']") as HTMLElement).click();
		await settle();
		(iraShadow.activeElement as HTMLElement | null)?.blur();
		void getComputedStyle(box).borderTopColor;
		void getComputedStyle(label).color;
		await landed(box);
		await landed(label);

		expect(custodian.getAttribute('aria-invalid')).toBe('true');
		expect(custodian.getAttribute('aria-errormessage')).toBe('custodian-problem');
		expect(problem.hidden).toBe(false);
		expect(paintedBytes(getComputedStyle(box).borderTopColor)).toEqual(
			paintedBytes(used(shadow, '--_bad-edge'))
		);
		expect(paintedBytes(getComputedStyle(label).color)).toEqual(
			paintedBytes(used(shadow, '--_bad'))
		);

		page('div { font-size: 28px; }');
		expect(parseFloat(getComputedStyle(iraHost).fontSize)).toBe(28);
		expect(parseFloat(getComputedStyle(iraPanel).fontSize)).toBe(step(shadow, '--_root-size'));
	});
});

// the step marks, measured rather than declared. a mark is two boxes — the target a finger lands on
// and the shape an eye reads — held to two different floors on purpose (`--_target-min`,
// `--_row-min` and `--_mark` in ../styles/tokens.css), and what settles whether either floor is
// actually met is the laid-out box. a lightweight DOM hands back the `calc()` it was given and lays
// nothing out, so this is the only pool that can tell a target from a declaration about one.
describe('the step marks as laid out', () => {
	/** the marks on the first step's head, which is the one a fresh card shows. */
	function marks(shadow: ShadowRoot): HTMLElement[] {
		return Array.from(shadow.querySelectorAll('.step:not([hidden]) .step-dot'));
	}

	// 2.5.8's own minimum, met by each target rather than through the spacing exception, and the
	// card's own row floor in the other axis. the three stand at the end of a line that also holds
	// the step's heading, so an inline floor raised to match the block one is what pushes the
	// heading off a narrow card — the asymmetry is the decision, and this is where it is real.
	it('gives every mark a target at the floors the token file states', async () => {
		const { shadow } = await mount();

		for (const mark of marks(shadow)) {
			const box = mark.getBoundingClientRect();
			expect(box.width).toBeGreaterThanOrEqual(24);
			expect(box.height).toBeGreaterThanOrEqual(44);
		}
	});

	// the marks abut, so no two targets overlap and no strip of the line belongs to no mark. a gap
	// between them would be the second of those, and an overlap the first — a donor pressing one
	// mark and moving to the step beside it.
	it('lays the targets edge to edge, neither overlapping nor leaving a strip between', async () => {
		const { shadow } = await mount();
		const boxes = marks(shadow).map((mark) => mark.getBoundingClientRect());

		expect(boxes).toHaveLength(3);
		expect(boxes[1]?.left).toBeCloseTo(boxes[0]?.right ?? 0, 1);
		expect(boxes[2]?.left).toBeCloseTo(boxes[1]?.right ?? 0, 1);
	});

	// the drawn shape is the smaller of the two boxes and is never the target. tying them together
	// is what would either draw a mark the size of a button or shrink the target to a dot.
	it('draws a shape well inside the target it is centred in', async () => {
		const { shadow } = await mount();
		const target = marks(shadow)[0]?.getBoundingClientRect();
		const shape = marks(shadow)[0]?.querySelector('.step-mark')?.getBoundingClientRect();

		expect(shape?.width).toBeGreaterThan(0);
		expect(shape?.width).toBeLessThan(target?.width ?? 0);
		expect(shape?.height).toBeLessThan(target?.height ?? 0);
	});

	// the design's numbered circles: 24px across, the inside step apart, the last one on the head's end edge, at the default root.
	it('draws 24px circles 6px apart, the last on the end of the head', async () => {
		const { shadow } = await mount();
		const shapes = marks(shadow).map((mark) =>
			(mark.querySelector('.step-mark') as HTMLElement).getBoundingClientRect()
		);
		const head = shadow.querySelector('.step:not([hidden]) .step-head') as HTMLElement;

		for (const shape of shapes) {
			expect(shape.width).toBeCloseTo(24, 1);
			expect(shape.height).toBeCloseTo(24, 1);
		}
		expect((shapes[1]?.left ?? 0) - (shapes[0]?.right ?? 0)).toBeCloseTo(6, 1);
		expect((shapes[2]?.left ?? 0) - (shapes[1]?.right ?? 0)).toBeCloseTo(6, 1);
		expect(shapes[2]?.right).toBeCloseTo(head.getBoundingClientRect().right, 1);
	});

	// three states, three looks, off the words the accessibility tree reads: the step the donor
	// stands on is the brand's fill; a step behind them is unfilled with its number in the brand's
	// text step inside a step-7 edge; a step they cannot reach yet is unfilled with its number in the
	// quiet text step inside a dashed grey edge, all the way round.
	it('draws the current, a passed and an unreachable mark apart', async () => {
		const shapes = (shadow: ShadowRoot) =>
			marks(shadow).map((mark) =>
				getComputedStyle(mark.querySelector('.step-mark') as HTMLElement)
			);
		const none = 'rgba(0, 0, 0, 0)';
		const fresh = (await mount()).shadow;
		// the card opens one press from the second step (`settledDraft` in ../checkout.machine.ts),
		// so the seeded amount is taken back first: the other tile clears it, and both marks ahead
		// are then unreachable.
		(fresh.querySelector('.other input') as HTMLInputElement).click();
		await settle();

		const [first, ...ahead] = shapes(fresh);
		expect(first?.backgroundColor).toBe(used(fresh, '--_p'));
		expect(first?.color).toBe(used(fresh, '--_on-p'));
		for (const mark of ahead) {
			expect(mark.backgroundColor).toBe(none);
			expect(mark.color).toBe(used(fresh, '--_n11'));
			for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
				expect(mark[`border${side}Style`]).toBe('dashed');
				expect(mark[`border${side}Color`]).toBe(used(fresh, '--_n7'));
			}
		}

		const reviewing = (await mount()).shadow;
		await atReview(reviewing);
		const [passed, also, current] = shapes(reviewing);
		for (const mark of [passed, also]) {
			expect(mark?.backgroundColor).toBe(none);
			expect(mark?.color).toBe(used(reviewing, '--_a11'));
			expect(mark?.borderTopStyle).toBe('solid');
			expect(mark?.borderTopColor).toBe(used(reviewing, '--_a7'));
		}
		expect(current?.backgroundColor).toBe(used(reviewing, '--_p'));
	});

	// a passed mark under the pointer steps its edge and its number and takes no fill, which is what
	// says current.
	it('steps a passed mark’s edge and number under the pointer, and fills nothing', async () => {
		const { shadow } = await mount();
		await atReview(shadow);
		const button = marks(shadow)[0] as HTMLElement;
		const shape = button.querySelector('.step-mark') as HTMLElement;

		await userEvent.hover(button);
		const drawn = getComputedStyle(shape);
		expect(drawn.backgroundColor).toBe('rgba(0, 0, 0, 0)');
		expect(drawn.borderTopColor).toBe(used(shadow, '--_a8'));
		expect(drawn.color).toBe(used(shadow, '--_a12'));
		await userEvent.unhover(button);
	});

	// a pale seed's fill is near the card's own face, so the fill alone no longer separates solid from
	// hollow: the current mark carries the ink the fill takes, `--_on-p`, as a rim — the generator's
	// dark tint of the seed there, and a near-white that vanishes into the card on a seed dark enough
	// to carry white.
	it('rims the current mark in the ink its fill takes, so a pale seed still reads solid', async () => {
		const { host, shadow } = await mount();
		await reseed(host, '--donate-primary: #ffe629;');
		const current = shadow.querySelector('.step:not([hidden]) .step-dot.current .step-mark');
		const drawn = getComputedStyle(current as HTMLElement);
		const ink = used(shadow, '--_on-p');

		expect(ink).not.toBe(used(shadow, '--_p'));
		expect(ink).not.toBe('rgb(255, 255, 255)');
		expect(drawn.boxShadow).toContain(ink);
	});

	// the ring is on the shape rather than on the target. the target is `--_target-min` by
	// `--_row-min` around a mark a fraction of that, so the ring goes on the mark — the one control
	// on the card where the element that takes the caret is not the one that reports it.
	it('rings the mark itself when its button holds the caret, and the ring is a circle', async () => {
		const { shadow } = await mount();
		const ring = used(shadow, '--_focus-ring');
		const button = marks(shadow)[1] as HTMLElement;
		const shape = button.querySelector('.step-mark') as HTMLElement;

		const onButton = await caretOn(button);
		expect(onButton.boxShadow).toBe('none');
		expect(onButton.outlineStyle).toBe('none');

		const onShape = getComputedStyle(shape);
		expect(onShape.outlineStyle).toBe('solid');
		expect(onShape.outlineWidth).toBe('1px');
		expect(onShape.outlineColor).toBe(ring);
		expect(onShape.outlineOffset).toBe('0px');
		// a circle by construction, and the ring follows it round.
		const box = shape.getBoundingClientRect();
		expect(onShape.borderRadius).toBe('50%');
		// and the ring, a pixel out from the shape, stands well inside the target it is not on.
		const target = button.getBoundingClientRect();
		expect(box.left - 1).toBeGreaterThan(target.left);
		expect(box.right + 1).toBeLessThan(target.right);
		expect(box.top - 2).toBeGreaterThan(target.top);
		expect(box.bottom + 2).toBeLessThan(target.bottom);
	});
});

// the two asks under the amount, as the design draws them: the small type step in the card's own
// ink, one row apart.
describe('the note and the dedication rows', () => {
	it('sets their words at the small step in the card’s ink, a row apart', async () => {
		const { shadow } = await mount();
		const words = Array.from(
			shadow.querySelectorAll<HTMLElement>('.step:not([hidden]) .disclosure > .check-row')
		);
		const card = getComputedStyle(shadow.querySelector('[part~="card"]') as HTMLElement);

		expect(words).toHaveLength(2);
		for (const row of words) {
			expect(getComputedStyle(row).color).toBe(used(shadow, '--_n12'));
			expect(parseFloat(getComputedStyle(row).fontSize)).toBeCloseTo(
				parseFloat(card.fontSize) * 0.875,
				1
			);
		}
		const [note, tribute] = words.map((row) => row.getBoundingClientRect());
		// a row apart less the `--_sp4` the two overlap by (`.disclosure + .disclosure` in
		// ./layout.css): 28px, the pair's spacing. 44 was #114's gap, the defect this spacing fixes.
		expect((tribute?.top ?? 0) - (note?.top ?? 0)).toBeCloseTo(28, 0);
	});
});

// the skeleton, measured against the step it stands in for. what it has to be is the height a form
// suggesting amounts comes out at, so the reflow when the configuration lands is a change of content
// and not of height — and that is a laid-out fact about two trees under one set of tokens, which a
// lightweight DOM cannot see.
describe('the shape drawn before the org’s own is known', () => {
	/** the form a deployment starts with: three suggestions, which the shape is drawn for. */
	const DEFAULT: FormConfig = {
		...CONFIG,
		currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [2500, 5000, 10_000] }]
	};

	/** the skeleton, drawn inside the same card and under the same sheets as the step it mirrors. */
	function skeleton(card: HTMLElement): HTMLElement {
		card.appendChild(createSkeleton(document));
		return card.querySelector('.skeleton') as HTMLElement;
	}

	it('mirrors the first step of the default form, top to bottom', async () => {
		const { card } = await mount(DEFAULT);
		const shape = skeleton(card);
		const drawn = Array.from(shape.children).map((child) => child.className);

		expect(drawn).toEqual([
			'step-head',
			'group',
			'group',
			'skeleton-block skeleton-row',
			'skeleton-block skeleton-row',
			'skeleton-block skeleton-action'
		]);
		// and inside the two groups, a label's line over each tray, with the entry alone on its own.
		const groups = Array.from(shape.querySelectorAll('.group')).map((group) =>
			Array.from(group.children).map((child) => child.className)
		);
		expect(groups).toEqual([
			['skeleton-block skeleton-label', 'segment'],
			['skeleton-block skeleton-label', 'tiles']
		]);
		// four shortcuts on the real grid, which is what wraps them into the rows a loaded tray has.
		const tiles = shape.querySelector('.tiles') as HTMLElement;
		expect(Array.from(tiles.children).map((child) => child.className)).toEqual(
			Array.from({ length: 4 }, () => 'skeleton-block skeleton-tile')
		);
	});

	// within a row, not to the pixel: the shape stands in for the tray a form usually draws and the
	// fixture's own tile count is the org's, so what is held here is that the card does not jump by
	// a row's worth when the configuration lands.
	it('comes out within a row of that step', async () => {
		const { host, shadow, card } = await mount(DEFAULT);
		host.style.inlineSize = '375px';
		const step = shadow.querySelector('.step:not([hidden])') as HTMLElement;
		const shape = skeleton(card);
		const row = Number.parseFloat(
			getComputedStyle(shadow.querySelector('.tiles') as HTMLElement).getPropertyValue('--_row-min')
		);

		const off = Math.abs(
			shape.getBoundingClientRect().height - step.getBoundingClientRect().height
		);
		expect(off, `${off}px apart`).toBeLessThan(row);
	});

	// the registry's button states its height on its own class, so the placeholder restates it
	// (`.skeleton-action` in ../styles/parts.css), and this is what keeps the two from drifting.
	it('draws the action’s placeholder at the action’s own height', async () => {
		const { shadow, card } = await mount(DEFAULT);
		const action = shadow.querySelector(".step:not([hidden]) [part~='action']") as HTMLElement;
		const shape = skeleton(card);
		const placeholder = shape.querySelector('.skeleton-action') as HTMLElement;

		expect(placeholder.getBoundingClientRect().height).toBe(action.getBoundingClientRect().height);
	});

	it('draws the head at the real head’s height, with three marks at its end', async () => {
		const { shadow, card } = await mount(DEFAULT);
		const head = shadow.querySelector('.step:not([hidden]) .step-head') as HTMLElement;
		const shape = skeleton(card);
		const drawnHead = shape.querySelector('.step-head') as HTMLElement;
		const drawnMarks = Array.from(drawnHead.querySelectorAll('.skeleton-mark'));
		const realMark = shadow.querySelector('.step:not([hidden]) .step-mark') as HTMLElement;

		expect(drawnHead.getBoundingClientRect().height).toBeCloseTo(
			head.getBoundingClientRect().height,
			0
		);
		expect(drawnMarks).toHaveLength(3);
		for (const mark of drawnMarks) {
			expect(mark.getBoundingClientRect().width).toBeCloseTo(
				realMark.getBoundingClientRect().width,
				1
			);
		}
	});
});

// the box the provider's own fields appear in, which reserves two rows of the card and must not
// reserve them before there is anything to put in them.
//
// this is the browser pool's question rather than a lightweight DOM's for the same reason every
// case above is: the box holds a `<slot>` from the first paint of the card, so what is or is not
// inside it is a question about the flattened tree and about used height, and `:empty` reads
// neither.
describe('the box a payment provider paints in', () => {
	/** the payment box, off the part name a host page styles it by. */
	function paymentBox(shadow: ShadowRoot): HTMLElement {
		const box = shadow.querySelector("[part~='payment']");
		if (box === null) throw new Error('the card drew no payment box');
		return box as HTMLElement;
	}

	/** the light-DOM node the element hands a provider, which is what a provider paints into. */
	function mountNode(host: HTMLElement): HTMLElement {
		const node = host.querySelector('[slot="payment"]');
		if (node === null) throw new Error('the element opened no payment mount');
		return node as HTMLElement;
	}

	// the reserve, measured: the provider's frame arrives whole tasks after the step is drawn, and a
	// box that grows from nothing under a donor's eyes moves the button they are reaching for.
	it('holds its reserved height on the step it is drawn on', async () => {
		const { host, shadow } = await mount();
		await atReview(shadow);
		const box = paymentBox(shadow);

		expect(getComputedStyle(box).display).not.toBe('none');
		expect(box.getBoundingClientRect().height).toBeGreaterThanOrEqual(88);
		// and the node the provider is handed is inside it, which is what makes that box the one a
		// frame would be measured against.
		expect(mountNode(host).getBoundingClientRect().width).toBeGreaterThan(0);
	});
});

// the address screen: the account of what is being sent, and under it the one thing the donor is
// asked to do. its values are what a donor retypes or checks, where `0` and `O`, `l` and `1` must
// not share a shape; the words around them stay in the card's face.
describe('the address screen', () => {
	const mounts: HTMLElement[] = [];
	const blocks: DepositView[] = [];
	afterEach(() => {
		for (const block of blocks.splice(0)) block.stop();
		for (const node of mounts.splice(0)) node.remove();
		vi.restoreAllMocks();
	});

	/** longer than any sentence this card draws at one line of the address's own size. */
	const LONG =
		'addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgs68faae';

	function drawn({
		width = '375px',
		address = LONG,
		seed
	}: {
		width?: string;
		address?: string;
		seed?: string;
	} = {}): HTMLElement {
		const mount = document.createElement('div');
		const shadow = mount.attachShadow({ mode: 'open' });
		shadow.adoptedStyleSheets = [tokens, partSheet, layoutSheet].map((css) => {
			const sheet = new CSSStyleSheet();
			sheet.replaceSync(css);
			return sheet;
		});
		const block = createDepositBlock(document, () => {});
		blocks.push(block);
		// the block stands where the card's root does, so it carries the theme the card's root does.
		block.root.setAttribute('data-theme', CARD_THEME);
		shadow.appendChild(block.root);
		// the card's inset, which a Copy's target reaches into past the sentence's end.
		mount.style.cssText = `display: block; box-sizing: border-box; inline-size: ${width}; padding: var(--_inset);`;
		if (seed !== undefined) {
			// a host that inks its own page light-on-dark, which the card's text inherits from.
			mount.style.setProperty('--donate-primary', seed);
			mount.style.color = 'white';
			mount.style.background = 'black';
		}
		document.body.appendChild(mount);
		mounts.push(mount);
		block.update({
			ticker: 'XRP',
			network: 'Ripple',
			networkWarning: 'Send on this network only, or your gift may not reach Acme Relief Fund.',
			gift: { figure: '19.36', worth: '$25.00' },
			fee: { figure: '0.70', worth: '$0.90' },
			total: { figure: '20.06', worth: '$25.90' },
			instruction: {
				lead: 'Send ',
				toAddress: ' to this address ',
				andMemo: ' and include memo '
			},
			address,
			memo: '3198472051',
			qr: ['1110111', '1010101', '1110111', '0001000', '1110111', '1010101', '1110111'],
			expiry: {
				left: 6 * 24 * 60 * 60 * 1000,
				moment: 'September 24, 2026 at 3:42 PM',
				words: (left, unit) => `Expires in ${left} ${unit}${left === 1 ? '' : 's'}`
			},
			status: 'Waiting for your gift'
		});
		return block.root;
	}

	/**
	 * what a piece draws across, which a full-width block's own box does not say: a box for a drawn
	 * object, the two halves' boxes for a cut line (whose range would span the characters it hides),
	 * and the laid-out text for the rest.
	 */
	const drawnExtent = (piece: HTMLElement): { left: number; right: number } => {
		if (piece.matches('.qr, button')) return piece.getBoundingClientRect();
		if (piece.matches('.line')) {
			const [head, tail] = [...piece.children].map((half) => half.getBoundingClientRect());
			return { left: (head as DOMRect).left, right: (tail as DOMRect).right };
		}
		const range = document.createRange();
		range.selectNodeContents(piece);
		return range.getBoundingClientRect();
	};

	/** a used colour as the sRGB bytes a screen, and a camera, would see. */
	const bytes = (color: string): readonly number[] => {
		const canvas = document.createElement('canvas');
		canvas.width = 1;
		canvas.height = 1;
		const context = canvas.getContext('2d') as CanvasRenderingContext2D;
		context.fillStyle = color;
		context.fillRect(0, 0, 1, 1);
		return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
	};

	/**
	 * the two values inside the sentence. each highlighted run is itself the control that copies it,
	 * so these are the buttons.
	 */
	const runs = (root: HTMLElement) => {
		const [address, memo] = [...root.querySelectorAll<HTMLButtonElement>('button.run')];
		return { address: address as HTMLButtonElement, memo: memo as HTMLButtonElement };
	};

	// the deposit screen under the card's cap: the block stands where the card's root does in
	// this harness (`drawn` above), so it takes the card part the collapse in ./tokens.css is
	// scoped to, and at a 40px host root nothing it drew computes over 16px.
	it('draws nothing over 16px on the address screen, on a host whose root is 40px', () => {
		document.documentElement.style.fontSize = '40px';
		const root = drawn();
		root.setAttribute('part', 'card');

		const over = [...root.querySelectorAll('*')]
			.filter((node) => parseFloat(getComputedStyle(node).fontSize) > 16)
			.map((node) => `${node.tagName}.${node.className} ${getComputedStyle(node).fontSize}`);
		expect(root.querySelector('.entry.total .value.amount')).not.toBeNull();
		expect(over).toEqual([]);
	});

	it('sets every figure, the address and the memo in the monospace stack', () => {
		const values = [...drawn().querySelectorAll('.value:not(.name)')].map(
			(node) => getComputedStyle(node).fontFamily
		);

		// the three entries, the figure inside the sentence, and the two values copied out of it.
		expect(values).toHaveLength(6);
		for (const stack of values) {
			expect(stack).toContain('ui-monospace');
			expect(stack.endsWith('monospace')).toBe(true);
		}
	});

	it('ranks the ticker under the figure it follows, on the figure’s own line', () => {
		const root = drawn();
		const amount = root.querySelector('.entry.total .value.amount') as HTMLElement;
		const figure = amount.querySelector('.figure') as HTMLElement;
		const ticker = amount.querySelector('.ticker') as HTMLElement;
		const read = (node: HTMLElement) => {
			const style = getComputedStyle(node);
			return { size: Number.parseFloat(style.fontSize), weight: Number(style.fontWeight) };
		};

		const value = read(figure);
		const unit = read(ticker);
		expect(unit.size).toBeLessThan(value.size);
		expect(unit.weight).toBeLessThan(value.weight);
		// both halves are one string to anything reading the card rather than looking at it.
		expect(amount.textContent).toBe('20.06 XRP');
		// one line, the ticker after the figure and sharing its line rather than sitting under it.
		const [left, right] = [figure.getBoundingClientRect(), ticker.getBoundingClientRect()];
		expect(right.left).toBeGreaterThanOrEqual(left.right - 1);
		expect(right.top).toBeLessThan(left.bottom);
		expect(left.top).toBeLessThan(right.bottom);
	});

	it('ranks the total over the entries it totals, and its worth under both', () => {
		const root = drawn();
		const size = (selector: string) =>
			Number.parseFloat(getComputedStyle(root.querySelector(selector) as Element).fontSize);

		expect(size('.entry.total .value.amount')).toBeGreaterThan(size('.entry .value.amount'));
		expect(size('.entry .worth')).toBeLessThan(size('.entry .value.amount'));
	});

	it('leaves the network’s name, the labels and the sentence in the card’s face', () => {
		const root = drawn();
		const family = (selector: string) =>
			getComputedStyle(root.querySelector(selector) as Element).fontFamily;

		for (const selector of ['.value.name', '[part~="label"]', '.instruction']) {
			expect(family(selector), selector).toBe(getComputedStyle(root).fontFamily);
		}
	});

	it.each(['375px', '560px'])(
		'stands every piece of the instruction on one centre line at %s',
		(width) => {
			const root = drawn({ width });
			const box = root.getBoundingClientRect();
			const centre = box.left + box.width / 2;
			const pieces = [...root.querySelectorAll<HTMLElement>('.qr, .expiry, .status')];

			expect(pieces).toHaveLength(3);
			for (const piece of pieces) {
				const ink = drawnExtent(piece);
				const named = piece.className;
				expect({ named, centred: Math.abs((ink.left + ink.right) / 2 - centre) < 1.5 }).toEqual({
					named,
					centred: true
				});
			}
			// the sentence takes the whole column and centres its own lines, which is what keeps a
			// value that drops to a line of its own on the same centre as the code under it.
			const sentence = root.querySelector('.instruction') as HTMLElement;
			expect(getComputedStyle(sentence).textAlign).toBe('center');
			expect(sentence.getBoundingClientRect().width).toBeCloseTo(box.width, 0);
		}
	);

	it('reads the account, then the sentence, the code, the send-by and the status', () => {
		const root = drawn();
		const box = (selector: string) =>
			(root.querySelector(selector) as HTMLElement).getBoundingClientRect();
		const entries = [...root.querySelectorAll<HTMLElement>('.entry')].map(
			(row) => row.getBoundingClientRect().top
		);

		const order = [
			...entries,
			box('.instruction').top,
			box('.qr').top,
			box('.expiry').top,
			box('.status').top
		];
		expect(order).toEqual([...order].sort((a, b) => a - b));
		// the send-by stands on the code it closes: nearer the modules over it than the status under it.
		const onTheCode = box('.expiry').top - box('.qr').bottom;
		const offTheStatus = box('.status').top - box('.expiry').bottom;
		expect(onTheCode).toBeLessThan(offTheStatus);
	});

	it.each(['375px', '560px'])(
		'sets every entry on one row, on one set of columns at %s',
		(width) => {
			const root = drawn({ width });
			const rows = [...root.querySelectorAll<HTMLElement>('.entry:not(.network)')];
			const edges = new Set<number>();

			expect(rows).toHaveLength(3);
			for (const row of rows) {
				const named = (row.querySelector('[part~="label"]') as HTMLElement).textContent;
				const label = (row.querySelector('[part~="label"]') as HTMLElement).getBoundingClientRect();
				const value = (row.querySelector('.value') as HTMLElement).getBoundingClientRect();
				const worth = (row.querySelector('.worth') as HTMLElement).getBoundingClientRect();
				edges.add(Math.round(worth.right));

				// three boxes across in that order and all three on the one line: no row is propped open
				// and none wraps.
				const shares = (one: DOMRect, two: DOMRect) => one.top < two.bottom && two.top < one.bottom;
				expect({
					named,
					across: label.right <= value.left + 1 && value.right <= worth.left + 1,
					together: shares(label, worth) && shares(value, worth),
					inside: worth.right <= root.getBoundingClientRect().right + 1
				}).toEqual({ named, across: true, together: true, inside: true });
			}
			// one grid: every row's last column ends on the same edge.
			expect(edges.size).toBe(1);
		}
	);

	it('separates the rows by the block’s own gap and props none of them open', () => {
		const root = drawn();
		const rows = [...root.querySelectorAll<HTMLElement>('.entry:not(.network):not(.total)')];
		const line = (row: HTMLElement) =>
			Number.parseFloat(getComputedStyle(row.querySelector('.value') as Element).lineHeight);

		for (const row of rows) {
			// one line of text and nothing more: no padding of its own, no height it is held to.
			expect(row.getBoundingClientRect().height).toBeCloseTo(line(row), 0);
		}
	});

	it('lays the network’s caution over the rows under it rather than among them', async () => {
		const root = drawn();
		const mark = root.querySelector('.caution') as HTMLButtonElement;
		const caution = root.querySelector('.attention') as HTMLElement;
		const under = root.querySelector('.entry:not(.network)') as HTMLElement;
		const before = under.getBoundingClientRect().top;

		await userEvent.click(mark);

		const band = caution.getBoundingClientRect();
		// the mark held open takes the fill a control with no ground of its own shows first, rung 3.
		expect(bytes(getComputedStyle(mark).backgroundColor)).toEqual(
			bytes(used(root.getRootNode() as ShadowRoot, '--_n3'))
		);
		expect(under.getBoundingClientRect().top).toBeCloseTo(before, 0);
		// it stands on the warning band's own ground, over the rows it covers.
		expect(band.bottom).toBeGreaterThan(before);
		expect(bytes(getComputedStyle(caution).backgroundColor)).not.toEqual(
			bytes(getComputedStyle(root).backgroundColor)
		);
		const middle = band.left + band.width / 2;
		expect(
			(root.getRootNode() as ShadowRoot).elementFromPoint(middle, band.top + band.height / 2)
		).toBe(caution);
	});

	it('narrows the value rather than the mark beside it when the card narrows', () => {
		const wide = runs(drawn({ width: '560px' })).address;
		const narrow = runs(drawn({ width: '375px' })).address;
		const width = (run: HTMLElement, selector: string) =>
			(run.querySelector(selector) as HTMLElement).getBoundingClientRect().width;

		expect(width(narrow, '.mark')).toBeCloseTo(width(wide, '.mark'), 0);
		expect(width(narrow, '.line')).toBeLessThan(width(wide, '.line'));
	});

	it('keeps a long address on one line, with both of its ends in view', () => {
		const root = drawn();
		const line = runs(root).address.querySelector('.line') as HTMLElement;
		const head = line.querySelector('.head') as HTMLElement;
		const tail = line.querySelector('.tail') as HTMLElement;
		const edge = root.getBoundingClientRect();

		expect(line.textContent).toBe(LONG);
		expect(line.getBoundingClientRect().height).toBeLessThan(
			Number.parseFloat(getComputedStyle(line).fontSize) * 2
		);
		expect(head.scrollWidth).toBeGreaterThan(head.clientWidth);
		expect(LONG.startsWith(head.textContent ?? '')).toBe(true);
		expect(tail.textContent?.length).toBeGreaterThan(0);
		expect(tail.scrollWidth).toBeLessThanOrEqual(tail.clientWidth);
		expect(head.getBoundingClientRect().left).toBeGreaterThanOrEqual(edge.left);
		expect(tail.getBoundingClientRect().right).toBeLessThanOrEqual(edge.right);
	});

	it('draws an address that fits whole, with nothing cut', () => {
		const root = drawn({ width: '560px', address: 'rDEVxFAKExADDRESSxNOTxREALxXRP0000' });
		const head = runs(root).address.querySelector('.head') as HTMLElement;

		expect(head.scrollWidth).toBeLessThanOrEqual(head.clientWidth);
	});

	it('draws the QR dark on white, four modules of ground around it and two underneath', () => {
		const root = drawn({ seed: '#0a0a0a' });
		const qr = root.querySelector('.qr') as HTMLElement;
		const style = getComputedStyle(qr);

		for (const channel of bytes(style.backgroundColor)) expect(channel).toBeGreaterThanOrEqual(245);
		for (const channel of bytes(getComputedStyle(qr.querySelector('path') as Element).fill)) {
			expect(channel).toBeLessThanOrEqual(80);
		}
		// the fixture's first and last row and column each hold a dark module, so the path spans the
		// code and the ground around it is the quiet zone itself.
		const code = (qr.querySelector('path') as SVGPathElement).getBoundingClientRect();
		const ground = qr.getBoundingClientRect();
		const module = code.width / 7;
		expect(code.left - ground.left).toBeCloseTo(4 * module, 0);
		expect(ground.right - code.right).toBeCloseTo(4 * module, 0);
		expect(code.top - ground.top).toBeCloseTo(4 * module, 0);
		// two underneath, so the send-by sits on the code rather than a second line height away.
		expect(ground.bottom - code.bottom).toBeCloseTo(2 * module, 0);
	});

	it('sizes the code so its own margin is the line height between it and the words', () => {
		const root = drawn();
		const qr = root.querySelector('.qr') as HTMLElement;
		const code = (qr.querySelector('path') as SVGPathElement).getBoundingClientRect();
		const line = Number.parseFloat(
			getComputedStyle(root.querySelector('.instruction') as Element).lineHeight
		);

		expect((code.width / 7) * 4).toBeCloseTo(line, 0);
	});

	it('makes the whole run the control, with the mark inside it as affordance alone', () => {
		const root = drawn();
		const { address } = runs(root);
		const shadow = root.getRootNode() as ShadowRoot;
		const line = Number.parseFloat(
			getComputedStyle(root.querySelector('.instruction') as Element).lineHeight
		);
		const box = address.getBoundingClientRect();
		const mark = address.querySelector('.mark') as HTMLElement;

		// one control per value and no control inside it: the mark is decoration and carries no target
		// of its own, so two runs cannot cover the same pixel however the sentence wraps.
		expect(address.querySelectorAll('button')).toHaveLength(0);
		expect(mark.getAttribute('aria-hidden')).toBe('true');
		expect(address.getAttribute('aria-label')).toBe('Copy address');
		// the value is the control's description, so a reader is told what it copies as well as that
		// it copies.
		const value = address.querySelector('.line') as HTMLElement;
		expect(address.getAttribute('aria-describedby')).toBe(value.id);
		// the run is one line box of the sentence and the mark is the glyph's own size inside it.
		expect(box.height).toBeCloseTo(line, 0);
		// and the line it sits on keeps the prose's own leading: this fixture puts the two runs on
		// consecutive lines, and a control that bent the text would show up as the gap between them.
		const below = runs(root).memo.getBoundingClientRect();
		expect(below.top - box.top).toBeLessThanOrEqual(line + 1.5);
		expect(mark.getBoundingClientRect().width).toBeLessThan(box.width);
		// a press lands on the control anywhere on its ground — on the value, and on the mark.
		for (const x of [box.left + 2, box.right - 2]) {
			expect(shadow.elementFromPoint(x, box.top + box.height / 2)?.closest('button')).toBe(address);
		}
	});

	it('never covers one run’s ground with the other’s, at any value length', () => {
		const overlap = (address: string, memo: string): number => {
			const root = drawn({ address });
			(runs(root).memo.querySelector('.line') as HTMLElement).textContent = memo;
			const [one, two] = [runs(root).address, runs(root).memo].map((run) =>
				run.getBoundingClientRect()
			);
			const across =
				Math.min((one as DOMRect).right, (two as DOMRect).right) -
				Math.max((one as DOMRect).left, (two as DOMRect).left);
			const down =
				Math.min((one as DOMRect).bottom, (two as DOMRect).bottom) -
				Math.max((one as DOMRect).top, (two as DOMRect).top);
			return Math.min(across, down);
		};

		// the two controls are inline boxes of the same paragraph, so whatever the values are and
		// wherever the sentence breaks, neither reaches into the other.
		for (const [address, memo] of [
			['rDEVxFAKExADDRESSxNOTxREALxXRP0000', '104729'],
			['rDEVxFAKExADDRESSxNOTxREALxXRP0000', '9876543210987654'],
			['rDEVxFAKEXRP0000', '104729'],
			['rDEVxFAKEXRP0000', '10']
		]) {
			expect({
				address,
				memo,
				overlapping: overlap(address as string, memo as string) > 0
			}).toEqual({ address, memo, overlapping: false });
		}
	});

	it('holds the run’s mark through every outcome, with a mark and no word in each', () => {
		const button = runs(drawn()).address;
		const shown = () =>
			[...button.querySelectorAll<HTMLElement>('.copy-face')].filter(
				(face) => getComputedStyle(face).visibility === 'visible'
			);
		const first = (button.querySelector('.mark') as HTMLElement).getBoundingClientRect();

		for (const outcome of ['ready', 'copied', 'failed']) {
			button.dataset.outcome = outcome;
			expect(shown()).toHaveLength(1);
			expect(shown()[0]?.querySelector('svg')?.getBoundingClientRect().width).toBeGreaterThan(0);
			const box = (button.querySelector('.mark') as HTMLElement).getBoundingClientRect();
			// the same box in every state, so no word in the sentence moves on a press.
			expect({
				outcome,
				words: shown()[0]?.textContent,
				width: box.width,
				height: box.height
			}).toEqual({ outcome, words: '', width: first.width, height: first.height });
		}
	});

	it('rings the run on its own edge, and paints its ground under a press', async () => {
		const root = drawn();
		const button = runs(root).address;
		const resting = getComputedStyle(button).backgroundColor;
		const ring = await caretOn(button);
		const shadow = root.getRootNode() as ShadowRoot;

		// the ring hugs the ground a donor presses, with no gap and in the card's own ring colour
		// rather than in anything the control's own tone changes.
		expect(ring.boxShadow).toContain(used(shadow, '--_focus-ring'));
		expect(ring.outlineOffset === '' || Number.parseFloat(ring.outlineOffset) === 0).toBe(true);
		expect(bytes(resting)).toEqual(bytes(used(shadow, '--_n3')));
		expect(bytes(resting)).not.toEqual(bytes(used(shadow, '--_n4')));
	});

	it('leaves no ring on a run a pointer pressed', async () => {
		const button = runs(drawn()).address;
		await userEvent.click(button);

		expect(getComputedStyle(button).boxShadow).toBe('none');
		// the pointer outlives this test, and the run is wide enough to park it over whatever the next
		// card draws in that column — which would be read as a hover state nobody asked for.
		await userEvent.unhover(button);
	});

	it('shows the whole address, selected, when the clipboard refuses', async () => {
		const root = drawn();
		const button = runs(root).address;
		const line = button.querySelector('.line') as HTMLElement;
		vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));

		button.click();
		await vi.waitFor(() => expect(button.dataset.outcome).toBe('failed'));

		const edge = root.getBoundingClientRect();
		expect(line.getBoundingClientRect().height).toBeGreaterThan(
			Number.parseFloat(getComputedStyle(line).fontSize) * 2
		);
		expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
		expect(line.getBoundingClientRect().right).toBeLessThanOrEqual(edge.right);
		expect(document.getSelection()?.toString().replace(/\s/g, '')).toBe(LONG);
	});
});

// the rows drawn beside the provider's frame (../embed/rows.ts) adopt a sheet of their own, and a
// closed row that still draws its panel puts a processor's branded button on screen under a name
// nobody opened. `hidden` is an attribute and whether it hides is a cascade, so only a real engine
// can say.
describe('a payment row drawn beside the provider’s frame', () => {
	/** the rails that draw a row of their own (../embed/rows.ts). */
	type RowRail = 'paypal' | 'venmo' | 'daf' | 'ira_qcd';
	const mounts: HTMLElement[] = [];
	afterEach(() => {
		for (const node of mounts.splice(0)) node.remove();
	});

	function drawn(mark: RowRail = 'paypal'): {
		mount: HTMLElement;
		panel: HTMLElement;
		content: HTMLElement;
		row: Row;
	} {
		const mount = document.createElement('div');
		document.body.appendChild(mount);
		mounts.push(mount);
		const content = document.createElement('button');
		content.textContent = 'PayPal';
		const row = createRows(mount).draw('PayPal', mark, content);
		const panel = mount.firstElementChild?.shadowRoot?.querySelector('#panel');
		if (!(panel instanceof HTMLElement)) throw new Error('the row drew no panel');
		return { mount, panel, content, row };
	}

	it('draws nothing of its panel while closed', () => {
		const { panel, content } = drawn();

		expect(getComputedStyle(panel).display).toBe('none');
		expect(content.getBoundingClientRect().height).toBe(0);
	});

	it('draws the panel once opened, and hides it again on close', () => {
		const { panel, content, row } = drawn();

		row.expand();
		expect(getComputedStyle(panel).display).not.toBe('none');
		expect(content.getBoundingClientRect().height).toBeGreaterThan(0);

		row.collapse();
		expect(getComputedStyle(panel).display).toBe('none');
	});

	// the name starts where the provider's own rows start theirs, `PROVIDER_NAME_OFFSET_PX` in from the
	// mark's start (../embed/rows.measured.ts) — measured against its frame, which no test can reach
	// into. the offset is the glyph and the head's gap after it (`.head` and `.mark` in ./rows.css).
	// every row is measured, the fund's and the IRA's included: one mark box for all four is what keeps
	// the name at one x, and the name is the last thing in every head.
	it.each(['paypal', 'venmo', 'daf', 'ira_qcd'] as const)(
		'draws the %s mark at the padding edge and the name a gap after it',
		(mark) => {
			const { head } = measured(mark);
			const glyph = head.querySelector('.mark') as Element;
			const name = head.querySelector('.name') as HTMLElement;
			const headStyle = getComputedStyle(head);
			const paddingEdge =
				head.getBoundingClientRect().left + parseFloat(headStyle.paddingInlineStart);
			const offset = name.getBoundingClientRect().left - paddingEdge;

			expect(head.firstElementChild).toBe(glyph);
			expect(head.lastElementChild).toBe(name);
			expect(glyph.getBoundingClientRect().left).toBeCloseTo(paddingEdge, 1);
			expect(offset).toBeCloseTo(
				glyph.getBoundingClientRect().width + parseFloat(headStyle.columnGap),
				1
			);
			expect(Math.abs(offset - PROVIDER_NAME_OFFSET_PX)).toBeLessThanOrEqual(1);
		}
	);

	// the open row is said in ink and edge and in nothing else: the face is the white every choice
	// stands on, open or closed (./rows.css), and the edge is the primary's. a name that went bold on the press
	// would be re-laid out under the pointer that pressed it, which is the rule
	// `[part~='amount-option']` in ./parts.css is held to and the whole reason `--_w-medium` exists
	// (./tokens.css). read on the drawn word as well as on the declaration, because a weight the
	// stack's tail resolves to the same glyphs would pass one and not the other.
	it('opens a row in ink and edge alone, at the weight the closed row draws its name at', () => {
		const { head, row } = measured('daf');
		const name = head.querySelector('.name') as HTMLElement;
		const band = head.parentElement as HTMLElement;
		const closed = getComputedStyle(head);
		const weight = closed.fontWeight;
		const ink = closed.color;
		const ground = getComputedStyle(band).backgroundColor;
		const edge = getComputedStyle(band).borderTopColor;
		const edgeWidth = getComputedStyle(band).borderTopWidth;
		const resting = name.getBoundingClientRect().width;

		row.expand();

		expect(getComputedStyle(head).fontWeight).toBe(weight);
		expect(name.getBoundingClientRect().width).toBe(resting);
		expect(getComputedStyle(head).color).not.toBe(ink);
		expect(getComputedStyle(band).backgroundColor).toBe(ground);
		expect(getComputedStyle(band).borderTopColor).not.toBe(edge);
		// one weight open and closed, so opening a row reflows nothing beside it.
		expect(getComputedStyle(band).borderTopWidth).toBe(edgeWidth);
	});

	// forced colours paint every border in the user's one text colour, so the primary edge that marks
	// the open row is gone there. the mode's own `Highlight` says it instead, thicker than the closed
	// row's edge and drawn as an outline, so opening a row still moves nothing.
	it('marks the open row where the system forces its own colours, and moves nothing', async () => {
		const session = cdp();
		await session.send('Emulation.setEmulatedMedia', {
			features: [{ name: 'forced-colors', value: 'active' }]
		});
		try {
			expect(matchMedia('(forced-colors: active)').matches, 'the mode is on').toBe(true);
			const { head, row } = measured('paypal');
			const band = head.parentElement as HTMLElement;
			const probe = document.createElement('div');
			probe.style.color = 'Highlight';
			document.body.appendChild(probe);
			const highlight = getComputedStyle(probe).color;
			probe.remove();
			const closed = getComputedStyle(band);
			const closedOutline = closed.outlineStyle;
			const closedBox = band.getBoundingClientRect();

			row.expand();
			const open = getComputedStyle(band);

			expect(closedOutline).toBe('none');
			expect(open.outlineStyle).toBe('solid');
			expect(open.outlineColor).toBe(highlight);
			expect(open.borderTopColor).toBe(highlight);
			expect(Number.parseFloat(open.outlineWidth)).toBeGreaterThan(0);
			expect(band.getBoundingClientRect().top).toBe(closedBox.top);
			expect(band.getBoundingClientRect().width).toBe(closedBox.width);
			expect(open.borderTopWidth).toBe(closed.borderTopWidth);
		} finally {
			await session.send('Emulation.setEmulatedMedia', { features: [] });
		}
	});

	// each row is a box of its own and the next stands the item gap under it, `--_sp5` at the default
	// root, with the first row in the node taking none (`:host(:not(:first-child))` in ./rows.css).
	it('stands one row’s box the item gap under the one above it', () => {
		document.documentElement.style.fontSize = '16px';
		page(tokens);
		const { mount } = drawn('paypal');
		mount.setAttribute('data-donate-root', '');
		createRows(mount).draw('Venmo', 'venmo', document.createElement('button'));
		const [first, second] = [...mount.children].map(
			(host) => host.shadowRoot?.querySelector('.band') as HTMLElement
		) as [HTMLElement, HTMLElement];

		expect(first.getBoundingClientRect().top).toBe(mount.getBoundingClientRect().top);
		expect(second.getBoundingClientRect().top - first.getBoundingClientRect().bottom).toBe(20);
	});

	// the row's host is a light-DOM `div` (../embed/rows.ts), so a host page's generic `div` rule
	// reaches it and the head inherits its size (`font: inherit` in ./rows.css): the band holds
	// its own root the way `.ira-panel` in ./parts.css does, so no text in the row's shadow tree
	// renders above the card's 16px (./tokens.css).
	it('draws nothing over 16px in its shadow tree under a host div rule', () => {
		const { head } = measured('paypal');
		const rowShadow = head.getRootNode() as ShadowRoot;
		const rowHost = rowShadow.host as HTMLElement;

		page('div { font-size: 28px; }');

		const over = Array.from(rowShadow.querySelectorAll('*'))
			.filter((node) => parseFloat(getComputedStyle(node).fontSize) > 16)
			.map((node) => `${node.tagName}.${node.className} ${getComputedStyle(node).fontSize}`);
		expect(parseFloat(getComputedStyle(rowHost).fontSize)).toBe(28);
		expect(over).toEqual([]);
	});

	// a row draws its rail's own mark from the shared method-marks table (../method-marks.ts).
	it.each(['paypal', 'venmo', 'daf', 'ira_qcd'] as const)(
		'draws the %s row’s mark as its rail’s own',
		(mark) => {
			const { head } = measured(mark);
			const drawn = head.querySelector('.mark') as Element;
			const table = methodMark(document, mark);
			table.classList.add('mark');

			expect(drawn.outerHTML).toBe(table.outerHTML);
		}
	);

	function measured(mark: RowRail): { head: HTMLElement; row: Row } {
		document.documentElement.style.fontSize = '16px';
		// the card's tokens reach a row through its slot; `[data-donate-root]` is the light-dom scope
		// the same sheet declares them on.
		page(tokens);
		const { mount, panel, row } = drawn(mark);
		mount.setAttribute('data-donate-root', '');
		return {
			head: (panel.getRootNode() as ShadowRoot).querySelector('.head') as HTMLElement,
			row
		};
	}
});

// a used size rather than a declared one, which is the other thing only a real engine hands back:
// the switch is a drawn track a little over an em tall, and what carries it to a target is the label
// around it — whose height is a line of text against a stated floor, and which of the two wins is a
// layout only a real engine performs.
describe('the target under the fee decision', () => {
	/**
	 * the fee row's rule and the lines either side of it, each read off its own box: the gift's row,
	 * whose one line is its box, and the decision's, which is the label's — the target around it is
	 * drawn out of the flow, and the words stand in the line a step smaller than it.
	 */
	function aroundTheRule(shadow: ShadowRoot): { above: number; below: number; words: HTMLElement } {
		const row = shadow.querySelector('.row.fee') as HTMLElement;
		const gift = row.previousElementSibling as HTMLElement;
		const decision = row.querySelector('.fee-decision') as HTMLElement;
		const words = decision.querySelector('.row-label') as HTMLElement;
		const rule = row.getBoundingClientRect().top;
		const edge = rule + parseFloat(getComputedStyle(row).borderTopWidth);
		return {
			above: rule - gift.getBoundingClientRect().bottom,
			below: decision.getBoundingClientRect().top - edge,
			words
		};
	}

	// the rule sets the decision apart from the gift above it, so it stands as far from one row's
	// line as from the other's. measured at both ends of the clamp band and at the default root.
	it.each([['15px'], ['16px'], ['18px']])(
		'stands the rule midway between the gift and the words, at a %s root',
		async (root) => {
			document.documentElement.style.fontSize = root;
			const { shadow } = await mount();
			await atReview(shadow);
			const { above, below } = aroundTheRule(shadow);

			expect(above).toBeGreaterThan(0);
			expect(
				Math.abs(above - below),
				`${above} over the rule, ${below} under it`
			).toBeLessThanOrEqual(DEVICE_PIXEL);
		}
	);

	// a host column narrow enough to wrap the decision's words, which then fill the target's height
	// themselves and leave no room over them to take back: the rule stays where it stood, and so does
	// the sentence under them.
	it('keeps the rule and the sentence off the words once they wrap', async () => {
		const { host, shadow } = await mount();
		host.style.cssText = 'display: block; inline-size: 200px';
		await atReview(shadow);
		const { above, below, words } = aroundTheRule(shadow);
		const range = document.createRange();
		range.selectNodeContents(words);
		const note = shadow.querySelector('.fee-note') as HTMLElement;

		expect(range.getClientRects().length, 'wrapped').toBeGreaterThan(1);
		expect(
			Math.abs(above - below),
			`${above} over the rule, ${below} under it`
		).toBeLessThanOrEqual(DEVICE_PIXEL);
		expect(note.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			words.getBoundingClientRect().bottom
		);
	});

	// 44px is the floor this component lays every target against (`--_row-min` in ./tokens.css),
	// measured on the smallest root the card allows, which is where a floor stated in px and a line
	// of text set in em are furthest apart.
	it('clears the floor, on the smallest root the card allows', async () => {
		document.documentElement.style.fontSize = '15px';
		const { shadow } = await mount();
		await atReview(shadow);
		const decision = shadow.querySelector('.fee-decision') as HTMLElement;
		expect(decision.hidden).toBe(false);

		// the sentence under the words stands inside the target's reach and lets the press through.
		const note = shadow.querySelector('.fee-note') as HTMLElement;
		const drawn = note.getBoundingClientRect();
		expect(decision.contains(shadow.elementFromPoint(drawn.left + 1, drawn.top + 1))).toBe(true);

		// the target is what a press lands on, not the box the words are laid out in, so it is read
		// by pressing: down the switch's column and the words'. read with the sentence and the figure
		// under it drawn, because those take their own presses and the floor is what is left clear of
		// them, and again with both taken off the page, so the target's own reach is counted too.
		const words = decision.querySelector('.row-label') as HTMLElement;
		const gift = (decision.closest('.row.fee') as HTMLElement)
			.previousElementSibling as HTMLElement;
		const middle = (rect: DOMRect) => [(rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2];
		const reached = (state: string) => {
			for (const [x = 0, y = 0] of [
				middle(words.getBoundingClientRect()),
				middle((decision.querySelector('.switch') as HTMLElement).getBoundingClientRect())
			]) {
				const pressed = (at: number) => decision.contains(shadow.elementFromPoint(x, at));
				let top = y;
				while (pressed(top - 0.5)) top -= 0.5;
				let bottom = y;
				while (pressed(bottom + 0.5)) bottom += 0.5;
				expect(bottom - top, `${state}, the target at x=${x}`).toBeGreaterThanOrEqual(
					44 - DEVICE_PIXEL
				);
				// and short of the gift's row, which keeps every press of its own.
				expect(top, state).toBeGreaterThan(gift.getBoundingClientRect().bottom);
			}
		};

		reached('the sentence drawn');
		for (const beside of shadow.querySelectorAll<HTMLElement>('.fee-note, .row.fee .figure')) {
			beside.style.visibility = 'hidden';
		}
		reached('the sentence taken off');
	});

	// the thumb is placed with logical insets and moved with a physical `translate`, so which way it
	// travels is the one thing about this control that a mirrored document can get wrong — and it
	// gets it wrong by carrying the thumb off the end of its own track, which no computed style
	// reports and only a laid-out box shows.
	it.each([['ltr'], ['rtl']])('keeps the thumb inside its track in a %s document', async (dir) => {
		document.documentElement.setAttribute('dir', dir);
		const { shadow } = await mount();
		await atReview(shadow);
		const track = shadow.querySelector('.fee-decision [part~="checkbox"]') as HTMLInputElement;
		const thumb = shadow.querySelector('.fee-decision .switch-thumb') as HTMLElement;

		// on by default, which is the end the travel is spent reaching.
		expect(track.checked).toBe(true);
		expect(thumb.getBoundingClientRect().left).toBeGreaterThanOrEqual(
			track.getBoundingClientRect().left
		);
		expect(thumb.getBoundingClientRect().right).toBeLessThanOrEqual(
			track.getBoundingClientRect().right
		);
	});

	// the pill, on the drawn track rather than on the token that states it — the one shape on this
	// card outside the two corners `--_r` and `--_r-in` state (`--_switch-radius` in ./tokens.css).
	// read against a box at `--_r-in` beside it, because a track that quietly fell back to that
	// corner would be a rounded rectangle nobody notices until it is next to the thing it must not
	// look like.
	it('draws the track as a pill and nothing else on the card with it', async () => {
		const { shadow } = await mount();
		await atReview(shadow);
		const track = shadow.querySelector('.fee-decision [part~="checkbox"]') as HTMLElement;
		const tile = shadow.querySelector('[part~="amount-option"]') as HTMLElement;
		const radius = (element: HTMLElement) =>
			parseFloat(getComputedStyle(element).borderTopLeftRadius);

		expect(radius(track)).toBeCloseTo(track.getBoundingClientRect().height / 2, 1);
		expect(radius(track)).toBeGreaterThan(radius(tile));
		expect(radius(tile)).toBe(6);
	});

	// and the track is deliberately under it. a hit box grown around the switch itself would be a
	// second target inside the first, overlapping the sentence under the row — the label is the
	// target, and the drawn control is what the target contains.
	it('leaves the track itself under the floor, because the label is the target', async () => {
		document.documentElement.style.fontSize = '15px';
		const { shadow } = await mount();
		await atReview(shadow);
		const track = shadow.querySelector('.fee-decision [part~="checkbox"]') as HTMLElement;
		const box = track.getBoundingClientRect();

		expect(box.height).toBeLessThan(44);
		expect(box.width).toBeLessThan(44);
		// and it is a drawn shape rather than the platform's box, which is the whole reason this one
		// carries geometry of its own.
		expect(getComputedStyle(track).appearance).toBe('none');
	});
});

// the decision's one line, laid out the way the gift's and the total's are: the words, the switch
// that answers to them straight after, and the figure at the row's far edge on the words' baseline,
// with the sentence under the lot. where the switch lands is a line break only a real engine takes.
describe('the fee decision’s line', () => {
	const SIZES = [
		['375px', '15px'],
		['375px', '16px'],
		['375px', '18px'],
		['1280px', '15px'],
		['1280px', '16px'],
		['1280px', '18px']
	] as const;

	type Decision = {
		readonly row: HTMLElement;
		readonly decision: HTMLElement;
		readonly words: HTMLElement;
		readonly track: HTMLElement;
		readonly note: HTMLElement;
		readonly figure: HTMLElement;
	};

	function decisionOf(shadow: ShadowRoot): Decision {
		return {
			row: shadow.querySelector('.row.fee') as HTMLElement,
			decision: shadow.querySelector('.fee-decision') as HTMLElement,
			words: shadow.querySelector('.fee-decision > .row-label') as HTMLElement,
			track: shadow.querySelector('.fee-decision [part~="checkbox"]') as HTMLElement,
			note: shadow.querySelector('.fee-note') as HTMLElement,
			figure: shadow.querySelector('.row.fee .figure') as HTMLElement
		};
	}

	/**
	 * one rect per line of text, which a border box cannot give. text alone: the switch stands inside
	 * the words' element, and a range over the element would hand back the track's rect as a line.
	 */
	function lines(node: Element): DOMRect[] {
		const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
		const rects: DOMRect[] = [];
		const range = document.createRange();
		for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
			range.selectNodeContents(text);
			rects.push(...Array.from(range.getClientRects()));
		}
		const rows = new Map<number, DOMRect>();
		for (const rect of rects) {
			const row = Math.round(rect.bottom);
			const seen = rows.get(row);
			rows.set(
				row,
				seen === undefined
					? rect
					: new DOMRect(seen.left, seen.top, rect.right - seen.left, seen.height)
			);
		}
		return [...rows.values()];
	}

	/**
	 * one length token as the px it resolves to at the words' own size, which is where the gap beside
	 * them is spent — the same size `.check-row` spends its box's gap at.
	 */
	function stepAt(words: HTMLElement, token: string): number {
		const probe = document.createElement('span');
		probe.style.cssText = `display: inline-block; inline-size: var(${token})`;
		words.appendChild(probe);
		const size = probe.getBoundingClientRect().width;
		probe.remove();
		return size;
	}

	/**
	 * where one element's first line sits, read off a zero-size inline box put at its start: an empty
	 * inline-block's baseline is its bottom edge, so the box stands on the line's baseline.
	 */
	function baseline(node: Element): number {
		const probe = document.createElement('span');
		probe.style.cssText = 'display: inline-block; inline-size: 0; block-size: 0';
		node.prepend(probe);
		const at = probe.getBoundingClientRect().top;
		probe.remove();
		return at;
	}

	/** the donor on the review step, on a card of one width under a root of one size. */
	async function at(width: string, root: string): Promise<Decision> {
		document.documentElement.style.fontSize = root;
		const { host, shadow } = await mount();
		host.style.cssText = `display: block; inline-size: ${width}`;
		await atReview(shadow);
		return decisionOf(shadow);
	}

	it.each(SIZES)(
		'sets the switch a `--_sp3` after the words, on their last line, %s wide at a %s root',
		async (width, root) => {
			const { words, track } = await at(width, root);
			const drawn = lines(words);
			const last = drawn[drawn.length - 1] as DOMRect;
			const box = track.getBoundingClientRect();

			const gap = box.left - last.right;
			expect(
				Math.abs(gap - stepAt(words, '--_sp3')),
				`${gap} between the words and the switch`
			).toBeLessThanOrEqual(DEVICE_PIXEL);
			const off = (box.top + box.bottom) / 2 - (last.top + last.bottom) / 2;
			expect(Math.abs(off), `${off} off the words' line`).toBeLessThanOrEqual(DEVICE_PIXEL);
		}
	);

	// the column every figure in the receipt stands in, and the line it is read on: the words' first,
	// the way the gift's figure stands on its words' line above.
	it.each(SIZES)(
		'stands the figure at the row’s far edge on the words’ baseline, %s wide at a %s root',
		async (width, root) => {
			const { row, words, figure } = await at(width, root);

			expect(figure.textContent).not.toBe('');
			expect(figure.getBoundingClientRect().right).toBeCloseTo(
				row.getBoundingClientRect().right,
				0
			);
			const off = baseline(figure) - baseline(words);
			expect(Math.abs(off), `${off} off the words' baseline`).toBeLessThanOrEqual(DEVICE_PIXEL);
		}
	);

	// the sentence is the next line of the row, a row's own gap under the decision's line, while the
	// fee is covered; declined, the row states no sentence at all (`feeNote` in ../views.ts).
	it.each(SIZES)(
		'stands the sentence a row’s gap under the words, then draws none once declined, %s wide at a %s root',
		async (width, root) => {
			const { row, decision, track, note } = await at(width, root);
			const gap = parseFloat(getComputedStyle(row).rowGap);
			const under = () =>
				note.getBoundingClientRect().top - decision.getBoundingClientRect().bottom;

			expect(gap).toBeGreaterThan(0);
			expect(Math.abs(under() - gap), `${under()} under the words, covered`).toBeLessThanOrEqual(
				DEVICE_PIXEL
			);
			track.click();
			await settle();
			expect(note.hidden, 'the declined reading states no sentence').toBe(true);
			expect(note.getBoundingClientRect().height, 'and takes no room').toBe(0);
		}
	);

	// a card narrow enough to wrap the words: the switch goes down with their last word rather than
	// standing on a line of its own under them.
	it('keeps the switch at the end of the words’ last line once they wrap', async () => {
		const { words, track } = await at('200px', '16px');
		const drawn = lines(words);
		const last = drawn[drawn.length - 1] as DOMRect;
		const box = track.getBoundingClientRect();

		expect(drawn.length, 'wrapped').toBeGreaterThan(1);
		expect(last.width, 'words on the switch’s line').toBeGreaterThan(0);
		expect(Math.abs(box.left - last.right - stepAt(words, '--_sp3'))).toBeLessThanOrEqual(
			DEVICE_PIXEL
		);
		const off = (box.top + box.bottom) / 2 - (last.top + last.bottom) / 2;
		expect(Math.abs(off), `${off} off the words' last line`).toBeLessThanOrEqual(DEVICE_PIXEL);
	});

	// the press blanks the figure beside the words, and the words and the switch stay where they were:
	// a control that moves under the press that set it is one a donor chases.
	//
	// 375px at an 18px root is left out: the words there wrap only while the figure stands beside
	// them, so the press that blanks it lets them back onto one line and the switch rises with them —
	// the declined reading draws no figure to hold the column (`feeFigure` in ../views.ts).
	it.each(SIZES.filter(([width, root]) => width !== '375px' || root !== '18px'))(
		'holds the words and the switch still through the press, %s wide at a %s root',
		async (width, root) => {
			const { words, track, figure } = await at(width, root);
			const before = [words.getBoundingClientRect().top, track.getBoundingClientRect().top];

			track.click();
			await settle();

			expect(figure.textContent, 'the declined reading draws no figure').toBe('');
			expect(words.getBoundingClientRect().top).toBeCloseTo(before[0] as number, 1);
			expect(track.getBoundingClientRect().top).toBeCloseTo(before[1] as number, 1);
		}
	);
});

// one treatment across every surface a donor operates, measured off the drawn box rather than read
// off the sheet. a fill and a hairline are both `var()` chains a lightweight DOM hands back as the
// string it was given, and what is at stake is whether the same two values landed on all four
// controls — which is a comparison between resolved colours and nothing else.
describe('the surfaces a donor operates', () => {
	/** one token as the `rgb(…)` an engine reports a used colour in, resolved inside the card. */
	function token(shadow: ShadowRoot, name: string): string {
		const probe = document.createElement('div');
		probe.style.cssText = `color: var(${name})`;
		themed(shadow).appendChild(probe);
		const colour = getComputedStyle(probe).color;
		probe.remove();
		return colour;
	}

	/**
	 * every control a donor types into or sets, one per kind.
	 *
	 * taken from the whole card rather than from the step on screen: the two stand on two different
	 * screens, and a computed fill is a computed value on a hidden element as much as on a drawn one.
	 *
	 * the frequency track is not one of them and is asserted below instead. it is a container of
	 * controls rather than a control, which is the half of `--_edge-control`'s argument the receipt
	 * also falls under.
	 */
	function operated(shadow: ShadowRoot): HTMLElement[] {
		return [shadow.querySelector('[part~="field"]')].filter(
			(node): node is HTMLElement => node !== null
		);
	}

	it('gives both trays one control’s rung, and a field and the free entry the card’s', async () => {
		const { shadow } = await mount();
		// a tile nobody has chosen: the first is chosen from the first paint and stands raised.
		const tile = shadow.querySelector(
			'[part~="amount-option"]:not([part~="selected"])'
		) as HTMLElement;

		// both trays carry rung 3 edge to edge, one over the other, and a resting tile draws no ground
		// of its own.
		expect(getComputedStyle(tile).backgroundColor).toBe('rgba(0, 0, 0, 0)');
		const tiles = shadow.querySelector('.tiles') as HTMLElement;
		expect(getComputedStyle(tiles).backgroundColor).toBe(token(shadow, '--_n3'));
		const segment = shadow.querySelector('.segment') as HTMLElement;
		expect(getComputedStyle(segment).backgroundColor).toBe(getComputedStyle(tiles).backgroundColor);
		const chosen = shadow.querySelector('[part~="amount-option"][part~="selected"]') as HTMLElement;
		expect(getComputedStyle(chosen).backgroundColor).toBe(token(shadow, '--_n1'));
		// a text box takes the card's own white face inside the outline that finds it.
		const field = shadow.querySelector('[part~="field"]') as HTMLElement;
		expect(getComputedStyle(field).backgroundColor).toBe(token(shadow, '--_n1'));
		// the entry stands on the tray at the ground a chosen tile rises to, not on the tray's own fill.
		const entry = shadow.querySelector('[part~="amount-input"]') as HTMLElement;
		expect(getComputedStyle(entry).backgroundColor).toBe(token(shadow, '--_n1'));
	});

	it('keeps a hairline at the control edge on every one of them', async () => {
		const { shadow } = await mount();
		const edge = token(shadow, '--_edge-control');

		expect(operated(shadow)).toHaveLength(1);
		for (const control of operated(shadow)) {
			const drawn = getComputedStyle(control);
			expect(drawn.borderTopColor).toBe(edge);
			expect(Number.parseFloat(drawn.borderTopWidth)).toBe(1);
		}
	});

	// and the container half of the same decision, which goes the other way: a container's edge
	// identifies nothing, so the receipt is no frame and no fill at all (../styles/tokens.css argues
	// both halves at `--_edge-control`).
	//
	// the two trays are that same half and they draw a frame anyway, at step 7, radix's border for
	// what holds controls a donor operates — the step a field's outline is drawn at — while the card
	// itself, which holds nothing a donor operates, takes step 6. what identifies a chosen option is
	// its face and its lift, and no tile on either tray draws a border.
	it('frames both trays at step 7, the card at step 6, and no tile on them', async () => {
		const { shadow, card } = await mount();
		const tile = shadow.querySelector('[part~="amount-option"]') as HTMLElement;
		const field = shadow.querySelector('[part~="field"]') as HTMLElement;
		const fieldEdge = getComputedStyle(field).borderTopColor;

		expect(fieldEdge).toBe(token(shadow, '--_n7'));
		expect(getComputedStyle(card).borderTopColor).toBe(token(shadow, '--_n6'));
		for (const tray of ['.segment', '.tiles']) {
			const drawn = getComputedStyle(shadow.querySelector(tray) as HTMLElement);
			expect(Number.parseFloat(drawn.borderTopWidth), tray).toBe(1);
			expect(drawn.borderTopColor, tray).toBe(token(shadow, '--_n7'));
		}
		expect(Number.parseFloat(getComputedStyle(tile).borderTopWidth)).toBe(0);
	});

	// a tray holds its boxes behind the smallest pad, so its corner is theirs grown by that pad and
	// its own hairline: the arc inside the tray's edge is then concentric with the arc of a box
	// standing in its corner. one corner on both would read as two boxes and not one inside the other.
	it('rounds both trays around the corner of the boxes standing in them', async () => {
		const { shadow } = await mount();
		const radius = (element: Element | null) =>
			parseFloat(getComputedStyle(element as HTMLElement).borderTopLeftRadius);

		for (const [tray, box] of [
			['.segment', '[part~="frequency-option"]'],
			['.tiles', '[part~="amount-option"]']
		] as const) {
			const drawn = shadow.querySelector(tray) as HTMLElement;
			const style = getComputedStyle(drawn);
			const around =
				radius(drawn.querySelector(box)) +
				parseFloat(style.paddingTop) +
				parseFloat(style.borderTopWidth);

			expect(radius(drawn), tray).toBeCloseTo(around, 4);
		}
	});

	// both trays keep the same dividers when a refused amount changes the outer edge.
	it('rules the cadence gaps and the amount gaps each in a border step that shows on its ground, refused or not', async () => {
		const { shadow } = await mount();
		const second = shadow.querySelector('.segment > label + label') as HTMLElement;

		expect(getComputedStyle(second, '::before').backgroundColor).toBe(token(shadow, '--_n7'));

		(shadow.querySelector('.other input') as HTMLInputElement).click();
		await settle();
		const tray = shadow.querySelector('.tiles') as HTMLElement;
		// the entry's `::before` is its focus ring's layer, not a line.
		const drawn = () =>
			Array.from(tray.querySelectorAll(':scope > label, :scope > .entry')).flatMap((box) =>
				(box.matches('label') ? ['::before', '::after'] : ['::after'])
					.map((end) => getComputedStyle(box, end))
					.filter((line) => line.content !== 'none')
					.map((line) => line.backgroundColor)
			);
		const lines = drawn();
		expect(lines.length).toBeGreaterThan(0);
		expect(new Set(lines)).toEqual(new Set([token(shadow, '--_n7')]));

		// the free entry stands open and empty, so the press is refused for the amount.
		onward(shadow);
		await settle();

		expect(getComputedStyle(tray).borderTopColor).toBe(token(shadow, '--_bad-edge'));
		expect(drawn()).toEqual(lines);
	});

	it('leaves the receipt bare: no fill, no frame, no pad', async () => {
		const { shadow } = await mount();
		await atReview(shadow);
		const receipt = shadow.querySelector('[part~="summary"]') as HTMLElement;
		const drawn = getComputedStyle(receipt);

		expect(drawn.backgroundColor).toBe('rgba(0, 0, 0, 0)');
		expect(Number.parseFloat(drawn.borderTopWidth)).toBe(0);
		expect(Number.parseFloat(drawn.paddingLeft)).toBe(0);
		// the rules inside it are not the frame and stay: the block is read as a statement of account.
		const total = shadow.querySelector('.row.total') as HTMLElement;
		expect(Number.parseFloat(getComputedStyle(total).borderTopWidth)).toBe(1);
	});

	// a corrected total tints the block and a step past its rows. the step is a spread ring rather
	// than an outline: forced-colors repaints an outline as a frame in the user's text colour and
	// drops a ring, and the tint is a ground — the mode's own to take away.
	it('tints a corrected receipt a step past its rows, and frames it in no mode', async () => {
		const { shadow } = await mount();
		await atReview(shadow);
		const receipt = shadow.querySelector('[part~="summary"]') as HTMLElement;
		(shadow.querySelector('.row.total .figure') as HTMLElement).setAttribute('data-changed', '');
		const tint = used(shadow, '--_warn-tint');
		const drawn = getComputedStyle(receipt);

		expect(drawn.backgroundColor).toBe(tint);
		expect(drawn.outlineStyle).toBe('none');
		expect(drawn.boxShadow).toBe(`${tint} 0px 0px 0px ${step(shadow, '--_sp2')}px`);

		const session = cdp();
		await session.send('Emulation.setEmulatedMedia', {
			features: [{ name: 'forced-colors', value: 'active' }]
		});
		try {
			expect(matchMedia('(forced-colors: active)').matches, 'the mode is on').toBe(true);
			expect(getComputedStyle(receipt).outlineStyle).toBe('none');
		} finally {
			await session.send('Emulation.setEmulatedMedia', { features: [] });
		}
	});
});

// the chip is the track's own `::before` rather than any option, drawn flat: the card's face inside
// the brand's step-8 edge. what makes this the browser pool's question three times over: an edge is
// a resolved colour, the state that would drop it is a `:focus-visible` match that needs a real
// keyboard, and where the chip stands is a used position nothing else in this repo lays out.
describe('the chip the chosen cadence stands under', () => {
	function options(shadow: ShadowRoot): HTMLElement[] {
		return Array.from(shadow.querySelectorAll('.step:not([hidden]) [part~="frequency-option"]'));
	}

	function track(shadow: ShadowRoot): HTMLElement {
		return shadow.querySelector('.step:not([hidden]) .segment') as HTMLElement;
	}

	/** the chip, as the engine placed and painted it. */
	function chip(shadow: ShadowRoot): CSSStyleDeclaration {
		return getComputedStyle(track(shadow), '::before');
	}

	// the card opens with a cadence chosen (`settledDraft` in ../checkout.machine.ts), so the chip is
	// on the track from the first paint. it is placed there rather than travelled to: a chip sliding
	// in from the leading edge as a card appears is an animation reporting a decision nobody made.
	it('stands under the cadence the card opened on, without travelling to it', async () => {
		const { shadow } = await mount();
		const first = options(shadow)[0] as HTMLElement;

		expect(track(shadow).hasAttribute('data-thumb')).toBe(true);
		expect(track(shadow).hasAttribute('data-sliding')).toBe(false);
		expect(first.getAttribute('part')).toContain('selected');
		expect(chip(shadow).translate).toBe(`${first.offsetLeft}px ${first.offsetTop}px`);
	});

	it('stands over the chosen option, raised and with no edge', async () => {
		const { shadow } = await mount();
		const drawn = options(shadow);
		const chosen = drawn[1] as HTMLElement;
		(chosen.querySelector('input') as HTMLInputElement).click();
		await settle();
		// the chip travels to a cadence a donor picks, so its position is read after the travel has
		// finished — `getComputedStyle` mid-transition reports the interpolated value, which at the
		// first frame is still the option it left. `subtree` is what reaches it: the transition runs
		// on the track's `::before`, and `getAnimations()` without it returns the element's own only.
		await Promise.all(
			track(shadow)
				.getAnimations({ subtree: true })
				.map((animation) => animation.finished.catch(() => undefined))
		);
		const painted = chip(shadow);

		expect(chosen.getAttribute('part')).toContain('selected');
		// the chip is the option's own box, moved: same width, same height, and standing where the
		// option stands within the track.
		expect(Number.parseFloat(painted.width)).toBe(chosen.offsetWidth);
		expect(Number.parseFloat(painted.height)).toBe(chosen.offsetHeight);
		expect(painted.translate).toBe(`${chosen.offsetLeft}px ${chosen.offsetTop}px`);
		expect(lift(shadow)).not.toBe('none');
		expect(painted.boxShadow).toBe(lift(shadow));
		expect(painted.backgroundColor).toBe(used(shadow, '--_n1'));
		expect(painted.outlineColor).toBe('rgba(0, 0, 0, 0)');
		// and the options themselves carry none of it, so an option drawing its own would be a second
		// chip under the first.
		for (const option of drawn) expect(getComputedStyle(option).boxShadow).toBe('none');
	});

	// the trap this case exists for, in the shape it takes now: every ring in ../styles/parts.css is
	// a `box-shadow`, and so is the chip's lift, so a rule ringing the option a donor tabbed onto
	// must not be able to reach the chip — and the chip's face and lift have to survive a focus they
	// are no longer on the same element as. a chip that lost its lift while its option stayed marked
	// and ringed is something no computed colour, no snapshot and no other pool in this repo can see.
	it('keeps the chip whole while its option holds the caret', async () => {
		const { shadow } = await mount();
		const chosen = options(shadow)[0] as HTMLElement;
		const radio = chosen.querySelector('input') as HTMLInputElement;
		radio.click();
		await settle();
		await userEvent.keyboard('{Tab}');
		radio.focus();

		const painted = chip(shadow);
		expect(painted.boxShadow).toBe(lift(shadow));
		// the hairline forced-colors paints is laid inside the chip, transparent, and focus does not
		// move it.
		expect(painted.outlineColor).toBe('rgba(0, 0, 0, 0)');
		expect(Number.parseFloat(painted.outlineOffset)).toBeLessThan(0);
		expect(Number.parseFloat(painted.outlineWidth)).toBeGreaterThan(0);
		// and the ring is on the option, which is the control that actually holds the caret.
		expect(getComputedStyle(chosen).boxShadow).not.toBe('none');
	});

	/**
	 * the track narrowed until its options rewrap, which is the one layout this fixture has to force.
	 *
	 * on the track rather than on the host, and that is a fact about the card rather than a shortcut:
	 * the card does not lay out below its own content, so at every host width this element accepts,
	 * three cadences at `.segment`'s own floor share one row. `FREQUENCIES` has exactly three
	 * members, so the wrap a donor actually meets is a rewrap under a resize — which the test below
	 * this one is — and this is how the chip's behaviour across one is reached at all.
	 */
	function wrap(shadow: ShadowRoot): void {
		track(shadow).style.inlineSize = '160px';
		options(shadow)[0]?.offsetTop;
	}

	// the movement, and the one limit on it. the chip travels along a row because a donor can follow
	// it there; across a wrap there is no path to follow, so the switch is plain. the wrap is read
	// off where the options were actually laid out, because the cadence count is the deployment's
	// and the width is the host page's — neither is knowable from here.
	it('travels along a row and switches plainly across a wrap', async () => {
		const { shadow } = await mount();
		const inputs = options(shadow).map(
			(option) => option.querySelector('input') as HTMLInputElement
		);

		inputs[0]?.click();
		await settle();
		expect(track(shadow).hasAttribute('data-sliding')).toBe(false);

		inputs[1]?.click();
		await settle();
		expect(track(shadow).hasAttribute('data-sliding')).toBe(true);

		// narrow enough that the three cadences no longer share one row. the track is narrowed rather
		// than the host, because the card will not lay out below its own content: at every host width
		// this element accepts, three cadences at the floor `.segment` gives them fit on one row.
		wrap(shadow);
		const rows = new Set(options(shadow).map((option) => option.offsetTop));
		expect(rows.size).toBeGreaterThan(1);

		inputs[2]?.click();
		await settle();
		expect(track(shadow).hasAttribute('data-sliding')).toBe(false);
	});

	// the move no press causes. a phone turning or a window being dragged rewraps the track under a
	// chip placed against the old layout, and the flow sends nothing when it does — so the card
	// listens for the one rewrap it can hear and puts the chip back on the next frame. it never
	// travels there: a donor who rotated their phone did not switch cadence, and a chip animating
	// across a layout change would read as the form choosing for them.
	it('puts the chip back where the options went when the window changes size', async () => {
		const { shadow } = await mount();
		const inputs = options(shadow).map(
			(option) => option.querySelector('input') as HTMLInputElement
		);
		inputs[0]?.click();
		await settle();
		inputs[2]?.click();
		await settle();
		expect(track(shadow).hasAttribute('data-sliding')).toBe(true);

		// a layout the chip was not placed against: the options rewrap under it and the flow sends
		// nothing when they do.
		wrap(shadow);
		const chosen = options(shadow)[2] as HTMLElement;
		expect(new Set(options(shadow).map((option) => option.offsetTop)).size).toBeGreaterThan(1);

		window.dispatchEvent(new Event('resize'));
		await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

		expect(chip(shadow).translate).toBe(`${chosen.offsetLeft}px ${chosen.offsetTop}px`);
		expect(track(shadow).hasAttribute('data-sliding')).toBe(false);
	});
});

// the chosen option, which the brand marks rather than fills: step 1 under it, the brand's step-8
// edge around it and its step-11 word, on the track's chip and on the tile alike. what makes this a browser question rather than a
// declaration one is the cascade: a chosen option is
// matched by its unselected neighbour's `:hover` rule, by the segment's ring rule and by the base
// focus rule, all at the same specificity or higher, and which of them keeps `background`,
// `outline` and `box-shadow` is settled by order in a sheet no lightweight DOM assembles.
describe('the option a donor chose', () => {
	/** one token as the used color an engine reports it in. */
	function used(shadow: ShadowRoot, token: string): string {
		const probe = document.createElement('div');
		probe.style.cssText = `color: var(${token})`;
		themed(shadow).appendChild(probe);
		const color = getComputedStyle(probe).color;
		probe.remove();
		return color;
	}

	// the face is on the option in the amount grid and on the track's own chip in the frequency
	// segment — one box that travels between the cadences rather than three that appear and
	// disappear (`.segment[data-thumb]::before` in ../styles/parts.css). both are raised by the lift
	// and edged by nothing, so choosing reflows nothing. this reads the surface under the word,
	// whichever element draws it.
	it.each([
		[
			'the frequency track',
			"[part~='frequency-option']",
			(shadow: ShadowRoot) =>
				getComputedStyle(
					shadow.querySelector('.step:not([hidden]) .segment') as HTMLElement,
					'::before'
				)
		],
		['the amount grid', "[part~='amount-option']", null]
	])('is raised rather than edged or filled on %s', async (_name, selector, surfaceOf) => {
		// ../styles/motion.css fades the ground and the edge over `--_dur-fast`, so every colour below
		// is read after the transitions land rather than at the tick the click returned on — which is
		// mid-fade, and reads as whatever the option was before the donor chose it.
		const { host, shadow } = await mount();
		// a seeded card, so the brand's steps are the seed's and a step of the default accent cannot
		// stand in for one by accident.
		await reseed(host, '--donate-primary: oklch(0.45 0.18 25);');
		const drawn = Array.from(
			shadow.querySelectorAll(`.step:not([hidden]) ${selector}`)
		) as HTMLElement[];
		const chosen = drawn[0] as HTMLElement;
		const neighbour = drawn[1] as HTMLElement;
		(chosen.querySelector('input') as HTMLInputElement).click();
		await settle();
		await landed(chosen);

		const surface = surfaceOf === null ? getComputedStyle(chosen) : surfaceOf(shadow);
		expect(chosen.getAttribute('part')).toContain('selected');
		// the grey's step 1, the card's own face, and not the brand's 9: the brand fills nothing a donor
		// picks from a set.
		expect(surface.backgroundColor).toBe(used(shadow, '--_n1'));
		expect(surface.backgroundColor).not.toBe(used(shadow, '--_p'));
		// the word is the option's on both, because the word is the thing that has to be read, and it
		// is the neutral's step 12: the brand is in no chosen word.
		expect(getComputedStyle(chosen).color).toBe(used(shadow, '--_n12'));
		expect(getComputedStyle(chosen).color).not.toBe(used(shadow, '--_a11'));
		// no brand edge: the one-pixel hairline laid inside the box is transparent, there for
		// forced-colors to paint and for nothing else.
		expect(surface.outlineColor).toBe('rgba(0, 0, 0, 0)');
		expect(surface.outlineWidth).toBe('1px');
		expect(Number.parseFloat(surface.outlineOffset)).toBeLessThan(0);
		// and raised: the lift under it, the one cast shadow the card draws.
		expect(surface.boxShadow).toBe(lift(shadow));
		expect(chosen.getBoundingClientRect().height).toBe(neighbour.getBoundingClientRect().height);
	});

	// one weight resting and chosen on the cadence track, which is what keeps the press from moving
	// anything there: the box is a grid column either way, so what has to be measured is the word
	// inside it. the amount grid takes the design's medium on its chosen figure instead ("draws the
	// amounts at the regular weight and the chosen one at the medium" above).
	it.each([['the frequency track', "[part~='frequency-option']"]])(
		'draws a chosen word at the width it rested at on %s',
		async (_name, selector) => {
			const { host, shadow } = await mount();
			await reseed(host, '--donate-primary: oklch(0.45 0.18 25);');
			const drawn = Array.from(
				shadow.querySelectorAll(`.step:not([hidden]) ${selector}`)
			) as HTMLElement[];
			// the second, because the first is chosen from the first paint and has no resting width to
			// have been measured at.
			const option = drawn[1] as HTMLElement;
			const word = option.querySelector('span') as HTMLElement;
			const resting = word.getBoundingClientRect().width;
			const weight = getComputedStyle(option).fontWeight;

			(option.querySelector('input') as HTMLInputElement).click();
			await settle();
			await landed(option);

			expect(option.getAttribute('part')).toContain('selected');
			expect(word.getBoundingClientRect().width).toBe(resting);
			expect(getComputedStyle(option).fontWeight).toBe(weight);
		}
	);
});

// the three controls that answered a pointer with nothing until the rule at `--_p-hover` in
// ../styles/tokens.css was stated. every one of them is a selector that renders perfectly while
// matching nothing a donor can reach, so ../element.dom.spec.ts asserting the rule exists is half
// of it: this is the half that puts a real pointer on the real element the flow draws.
describe('what a pointer is answered with', () => {
	/** the element under a real pointer, with whatever the hover moved settled. */
	async function hovered(element: HTMLElement): Promise<CSSStyleDeclaration> {
		await userEvent.hover(element);
		await landed(element);
		return getComputedStyle(element);
	}

	// the note and the tribute stand on the amount step, so a fresh card already draws two of them.
	// unticked the box carries the step-7 edge every box a donor operates carries, and steps it to 8.
	it('steps the tick box from its step-7 edge to step 8', async () => {
		const { shadow } = await mount();
		const box = shadow.querySelector(".step:not([hidden]) [part~='checkbox']") as HTMLInputElement;

		expect(getComputedStyle(box).borderTopColor).toBe(used(shadow, '--_n7'));
		expect((await hovered(box)).borderTopColor).toBe(used(shadow, '--_n8'));
		expect(used(shadow, '--_n8')).not.toBe(used(shadow, '--_n7'));
	});

	// the quiet action is the brand drawn as ink, step 11, so it steps to the brand's 12. the card is
	// seeded, so the two steps are the seed's rather than the default accent's.
	//
	// the notify press inside the tribute is the one of the two this control is drawn as that a
	// donor can reach on a step: the other is the takeover's second button, which is hidden until
	// a screen has a use for it. so the tribute is opened and the press it reveals is the target.
	it('steps the quiet action from the brand’s step 11 to its 12', async () => {
		const { host, shadow } = await mount();
		await reseed(host, '--donate-primary: oklch(0.45 0.18 25);');
		const tribute = shadow.querySelectorAll(
			".step:not([hidden]) [part~='checkbox']"
		)[1] as HTMLInputElement;
		tribute.click();
		await settle();
		const notify = shadow.querySelector(
			".step:not([hidden]) [part~='action-quiet']"
		) as HTMLElement;

		expect(getComputedStyle(notify).color).toBe(used(shadow, '--_a11'));
		expect((await hovered(notify)).color).toBe(used(shadow, '--_a12'));
		expect(used(shadow, '--_a12')).not.toBe(used(shadow, '--_a11'));
	});

	// a form suggesting nothing draws the entry alone on a bare tray, which is the one shape this
	// box has an edge in — on a tray of tiles it is the box already chosen and is exempt at the
	// rule. so the bare card is the card this has to be measured on, and it steps the outline a
	// field steps.
	it('steps the free entry on a bare tray to that same edge', async () => {
		const { shadow } = await mount({
			...CONFIG,
			currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [] }]
		});
		const entry = shadow.querySelector(
			".step:not([hidden]) .bare > [part~='amount-input']"
		) as HTMLElement;

		expect((await hovered(entry)).borderTopColor).toBe(used(shadow, '--_n8'));
		expect(used(shadow, '--_n8')).not.toBe(used(shadow, '--_edge-control'));
	});

	// both trays are rung 3, a control's own ground, so an unchosen tile and an unchosen cadence
	// both step to rung 4 under the pointer — a step off the tray either way.
	it('steps an unchosen tile and an unchosen cadence to rung 4', async () => {
		const { shadow } = await mount();
		const tile = shadow.querySelector(
			".step:not([hidden]) [part~='amount-option']:not([part~='selected'])"
		) as HTMLElement;
		const cadence = shadow.querySelector(
			".step:not([hidden]) [part~='frequency-option']:not([part~='selected'])"
		) as HTMLElement;

		expect((await hovered(tile)).backgroundColor).toBe(used(shadow, '--_n4'));
		expect((await hovered(cadence)).backgroundColor).toBe(used(shadow, '--_n4'));
		await userEvent.unhover(cadence);
	});

	it('steps a payment row to rung 3 under the pointer and rung 4 under a press', async () => {
		const { shadow } = await mount();
		await userEvent.click(shadow.querySelector('.ds-avatar-trigger') as HTMLElement);
		await settle();
		const layer = shadow.querySelector('.ds-bottom-sheet-layer') as HTMLElement;
		await Promise.all(layer.getAnimations({ subtree: true }).map((motion) => motion.finished));
		const row = shadow.querySelector('.ds-option-row[data-method="ach"]') as HTMLElement;

		expect((await hovered(row)).backgroundColor).toBe(used(shadow, '--_n3'));
		expect(await pressed(row)).toBe(used(shadow, '--_n4'));
		expect(used(shadow, '--_n4')).not.toBe(used(shadow, '--_n3'));
		await userEvent.unhover(row);
	});
});

describe('the ring and the brand never touch', () => {
	// a brand at the band's ceiling, so it is as far from the ring's own darkest rung as the clamp
	// allows and a ring drawn from the wrong token is a different string rather than a near miss.
	const SEEDS = '--donate-primary: oklch(0.5 0.18 25);';

	it('rings every control the primary has not filled in a rung of the ladder', async () => {
		const { host, shadow } = await mount();
		await reseed(host, SEEDS);
		await atReview(shadow);
		const primary = used(shadow, '--_p');
		const ring = used(shadow, '--_focus-ring');
		const boxes = Array.from(shadow.querySelectorAll("[part~='checkbox']")).filter(
			(box) => (box as HTMLElement).getClientRects().length > 0
		);

		// the platform's own box and the switch drawn over one are both here, and the rule is the
		// same for both: the ring outside, and the primary that fills a checked box or a set track
		// nowhere in the ring at all.
		expect(boxes.length).toBeGreaterThan(0);
		for (const box of boxes) {
			const drawn = (await caretOn(box as HTMLElement)).boxShadow;
			expect(drawn).toContain(ring);
			expect(drawn).not.toContain(primary);
		}
	});

	// the registry's text box states its ring's colour and no ring (../registry/styles/field-css.css),
	// so left to it a keyboard donor gets the engine's own outline, a different mark in every
	// browser. the closed choices' buttons are drawn as that box and are measured with it.
	it('rings every registry text box the keys reach in the card’s own ring', async () => {
		const { host, shadow } = await mount({
			...CONFIG,
			program: { mode: 'choice', options: [{ id: 'prg_water', name: 'Clean water' }] }
		});
		await reseed(host, SEEDS);
		const ring = used(shadow, '--_focus-ring');
		const ringed: string[] = [];
		async function ringVisible(): Promise<void> {
			for (const box of shadow.querySelectorAll<HTMLElement>('.ds-field-input')) {
				if (box.getClientRects().length === 0) continue;
				expect((await caretOn(box)).boxShadow, box.id).toContain(ring);
				ringed.push(box.id);
			}
		}

		await ringVisible();
		await atDetails(shadow);
		await ringVisible();

		expect(ringed).toContain('program');
		expect(ringed).toContain('email');
	});

	// the other half of the invariant: a control the primary *marks* has two dark edges a pixel apart
	// at its own edge, so the ring is laid outside a band of the ladder rather than taken back. that
	// the band is listed first is what makes it the separator — a band drawn outside the ring
	// separates nothing. the fee switch set on shows it here: its track is the primary from edge to
	// edge. the chosen tile, raised rather than filled, is the case after this one.
	it('rings a control the primary marks with a band of the ladder between the two', async () => {
		const { host, shadow } = await mount();
		await reseed(host, SEEDS);
		await atReview(shadow);
		const primary = used(shadow, '--_p');
		const ring = used(shadow, '--_focus-ring');
		const band = used(shadow, '--_n1');

		const track = shadow.querySelector('.fee-decision [part~="checkbox"]') as HTMLInputElement;
		expect(track.checked).toBe(true);
		const drawn = await caretOn(track);

		// the mark survives the ring: the fill is the mark, and the ring is laid past a band of it.
		expect(drawn.backgroundColor).toBe(primary);
		expect(drawn.boxShadow).toContain(ring);
		expect(drawn.boxShadow).toContain(band);
		expect(drawn.boxShadow.indexOf(band)).toBeLessThan(drawn.boxShadow.indexOf(ring));
	});

	// the chosen tile is where a Tab into the amounts lands, and its lift is the mark: under the caret
	// it keeps the lift and takes the ring as an outline laid against its face, which keeps the ring
	// inside the pad between it and the next tile. no brand edge is drawn, focused or not.
	it('rings the chosen tile against its face and keeps it raised, with no edge', async () => {
		const { host, shadow } = await mount();
		await reseed(host, SEEDS);
		const tile = shadow.querySelector(
			".step:not([hidden]) [part~='amount-option'][part~='selected']"
		) as HTMLElement;
		await caretOn(tile.querySelector('input') as HTMLInputElement);
		const drawn = getComputedStyle(tile);

		expect(drawn.outlineStyle).toBe('solid');
		expect(drawn.outlineColor).toBe(used(shadow, '--_focus-ring'));
		expect(drawn.outlineOffset).toBe('0px');
		expect(drawn.boxShadow).toBe(lift(shadow));
		expect(drawn.borderTopWidth).toBe('0px');
	});

	// the one control the primary fills is the registry's button, and it rings itself the
	// registry's way (`.ds-btn:focus-visible` in ../registry/styles/button-css.css): an outline in
	// the registry's ring, stood off the fill by an offset, so the card's own face shows between the
	// two and the ring never touches the fill.
	it('rings a control the primary has filled outside itself, past a band of the card', async () => {
		const { host, shadow } = await mount();
		await reseed(host, SEEDS);
		await atReview(shadow);
		// the Donate press on the step the donor is standing on. every earlier step keeps its own, hidden,
		// and so does the one-time offer above it on this step; `focus()` on a control with no layout box
		// does nothing at all — which would read here as a button that draws no ring rather than as the
		// wrong button.
		const action = shadow.querySelector(
			".step:not([hidden]) [part~='action'][part~='submit']"
		) as HTMLElement;
		const drawn = await caretOn(action);

		expect(drawn.outlineStyle).toBe('solid');
		expect(drawn.outlineColor).toBe(used(shadow, '--ring'));
		expect(drawn.outlineColor).not.toBe(used(shadow, '--_p'));
		expect(drawn.boxShadow).toBe('none');
		expect(Number.parseFloat(drawn.outlineOffset)).toBeGreaterThan(0);
	});
});

// a press in flight is the registry's own busy state on its button (`aria-busy` in
// ../registry/styles/button-css.usage.md → States), with the registry's busy ring beside the label
// (../registry/styles/spinner-css.usage.md). the registry has no busy look that keeps the fill: its
// busy state is its disabled fill, which is the registry gap this pins, so a registry release that
// adds one is a change this case reports.
describe('the action while a press is in flight', () => {
	afterEach(async () => {
		await cdp().send('Emulation.setEmulatedMedia', { features: [] });
	});

	async function busyAction(): Promise<{ shadow: ShadowRoot; action: HTMLElement }> {
		const { shadow } = await mount();
		const action = shadow.querySelector(".step:not([hidden]) [part~='action']") as HTMLElement;
		action.setAttribute('aria-busy', 'true');
		action.setAttribute('part', 'action busy');
		await landed(action);
		return { shadow, action };
	}

	it('draws the registry’s busy state and the registry’s ring beside an unchanged label', async () => {
		const { shadow } = await mount();
		const resting = shadow.querySelector(".step:not([hidden]) [part~='action']") as HTMLElement;
		const label = (resting.querySelector('.action-label') as HTMLElement).textContent;
		expect(getComputedStyle(resting.querySelector('.ds-spinner') as HTMLElement).display).toBe(
			'none'
		);

		const { action } = await busyAction();
		const drawn = getComputedStyle(action);
		const ring = getComputedStyle(action.querySelector('.ds-spinner') as HTMLElement);

		expect(action.classList.contains('ds-btn-primary')).toBe(true);
		expect(paintedBytes(drawn.backgroundColor)).toEqual(paintedBytes(used(shadow, '--gray-3')));
		expect(paintedBytes(drawn.color)).toEqual(paintedBytes(used(shadow, '--gray-11')));
		expect(drawn.pointerEvents).toBe('none');
		expect(ring.display).toBe('block');
		expect(ring.position).toBe('absolute');
		expect(ring.animationName).toBe('ds-spin');
		expect(paintedBytes(ring.borderTopColor)).toEqual(paintedBytes(used(shadow, '--primary')));
		expect((action.querySelector('.action-label') as HTMLElement).textContent).toBe(label);
	});

	// the registry stands its ring still under reduced motion, and a still ring on a press that is
	// still checking a card is a lie about the money: the card keeps it turning, slowed.
	it('keeps the ring turning, slowed, under prefers-reduced-motion: reduce', async () => {
		await cdp().send('Emulation.setEmulatedMedia', {
			features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
		});
		const { action } = await busyAction();
		const ring = getComputedStyle(action.querySelector('.ds-spinner') as HTMLElement);

		expect(ring.animationName).toBe('ds-spin');
		expect(ring.animationDuration).toBe('2.4s');
		expect(ring.animationIterationCount).toBe('infinite');
	});
});

// a screen's heading takes the caret by script so the screen is announced, and chromium matches
// `:focus-visible` on a script's focus whenever the last input was a key or there was none yet —
// which is every page load. so the heading is read with that match live: without it, no ring is
// what every rule draws and the case passes whatever the sheet says.
describe('a node focused only to be announced', () => {
	function stepHeading(shadow: ShadowRoot): HTMLElement {
		return shadow.querySelector(
			".step:not([hidden]) [part~='heading'][tabindex='-1']"
		) as HTMLElement;
	}

	/** the caret on the step's heading by script, then carried onward by real Tab presses. */
	async function tabFromHeading(shadow: ShadowRoot, until: string): Promise<HTMLElement> {
		await caretOn(stepHeading(shadow));
		for (let presses = 0; !shadow.activeElement?.matches(until); presses += 1) {
			if (presses > 8) throw new Error(`Tab never reached ${until} from the heading`);
			await userEvent.keyboard('{Tab}');
		}
		return shadow.activeElement as HTMLElement;
	}

	it('draws no ring around a heading the script focused', async () => {
		const { shadow } = await mount();
		const heading = stepHeading(shadow);
		const drawn = await caretOn(heading);

		expect(heading.matches(':focus-visible')).toBe(true);
		expect(drawn.outlineStyle).toBe('none');
		expect(drawn.boxShadow).toBe('none');
	});

	it('still rings a step mark whose button Tab reaches from that heading', async () => {
		const { shadow } = await mount();
		const button = await tabFromHeading(shadow, 'button.step-dot');
		const mark = getComputedStyle(button.querySelector('.step-mark') as HTMLElement);

		expect(mark.outlineStyle).toBe('solid');
		expect(mark.outlineColor).toBe(used(shadow, '--_focus-ring'));
	});

	it('still rings the first choice Tab reaches from that heading', async () => {
		const { shadow } = await mount();
		const radio = await tabFromHeading(shadow, "[part~='frequency-option'] input");

		expect(getComputedStyle(radio).boxShadow).toContain(used(shadow, '--_focus-ring'));
	});
});

// the tick is the ink the fill takes rather than a hole the card shows through, so a pale seed —
// whose `--_on-p` is its step 12 — gets a dark tick on its pale fill. read off painted pixels: a tick
// cut out of the fill and one drawn in an ink compute alike on every property an engine reports.
describe('the tick in a ticked box, as painted', () => {
	let held: readonly [number, number] = [0, 0];

	beforeEach(async () => {
		held = [window.innerWidth, window.innerHeight];
		await browser.viewport(600, 700);
	});

	afterEach(async () => {
		await browser.viewport(held[0], held[1]);
	});

	/** a used colour as the sRGB bytes a canvas paints it in, whatever space the engine reports. */
	function bytesOf(color: string): number[] {
		const surface = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
		surface.fillStyle = color;
		surface.fillRect(0, 0, 1, 1);
		return Array.from(surface.getImageData(0, 0, 1, 1).data.slice(0, 3));
	}

	/** the painted pixel at the middle of a box, which is on the tick's long stroke. */
	async function middleOf(box: DOMRect): Promise<number[]> {
		const shot = await browser.screenshot({ save: false });
		const image = new Image();
		image.src = `data:image/png;base64,${shot}`;
		await image.decode();
		const canvas = document.createElement('canvas');
		canvas.width = image.naturalWidth;
		canvas.height = image.naturalHeight;
		const surface = canvas.getContext('2d') as CanvasRenderingContext2D;
		surface.drawImage(image, 0, 0);
		expect(image.naturalWidth).toBe(window.innerWidth);
		const [red, green, blue] = surface.getImageData(
			Math.floor(box.left + box.width / 2),
			Math.floor(box.top + box.height / 2),
			1,
			1
		).data;
		return [red, green, blue] as number[];
	}

	it.each([
		['a pale seed', '--donate-primary: #ffe629;'],
		['a deep seed', '--donate-primary: #0f766e;']
	])('draws the tick in the fill’s own ink on %s', async (_name, declarations) => {
		const { host, shadow } = await mount();
		await reseed(host, declarations);
		const box = Array.from(shadow.querySelectorAll(".step:not([hidden]) [part~='checkbox']")).find(
			(node) => !node.closest('.fee-decision') && (node as HTMLElement).getClientRects().length > 0
		) as HTMLInputElement;
		box.click();
		await settle();
		await landed(box);
		expect(box.checked).toBe(true);

		const painted = await middleOf(box.getBoundingClientRect());
		const apart = (color: string) => {
			const bytes = bytesOf(used(shadow, color));
			return Math.max(
				...bytes.map((channel, index) => Math.abs(channel - (painted[index] as number)))
			);
		};

		// the stroke is under two pixels wide at this size, so its middle is antialiased: what is read
		// is that the pixel is the ink's within that blur and nearer it than the fill — a hole shows the
		// card, which on a pale seed is a near-white where the ink is step 12.
		expect(apart('--_on-p')).toBeLessThanOrEqual(24);
		expect(apart('--_on-p')).toBeLessThan(apart('--_p'));
	});
});

// the two closed choices' list (../select.ts) stands in the top layer, a flattening away from the
// card it belongs to, and is still in the element's own shadow tree — so the element's sheets dress
// it and a host's `::part()` reaches it like any other surface.
describe('the list a closed choice opens', () => {
	const CHOICE: FormConfig = {
		...CONFIG,
		program: {
			mode: 'choice',
			options: [
				{ id: 'prg_water', name: 'Clean water' },
				{ id: 'prg_school', name: 'Schools' }
			]
		}
	};

	async function opened(): Promise<Mounted & { box: HTMLElement; list: HTMLElement }> {
		const mounted = await mount(CHOICE);
		const box = mounted.shadow.querySelector<HTMLElement>('#program');
		if (box === null) throw new Error('no program box');
		box.focus();
		await userEvent.keyboard('{ArrowDown}');
		const list = await vi.waitFor(() => {
			const found = mounted.shadow.querySelector<HTMLElement>("[part~='select-list']");
			if (found === null || !found.checkVisibility()) throw new Error('the list is not open');
			return found;
		});
		return { ...mounted, box, list };
	}

	it('draws the list on the card’s ground and the row under the keys on the hover ground', async () => {
		const { shadow, card, list } = await opened();
		const highlighted = await vi.waitFor(() => {
			const row = list.querySelector<HTMLElement>("[part~='select-option'][data-highlighted]");
			if (row === null) throw new Error('no row is highlighted');
			return row;
		});

		// rung 3, the ground a control with no fill of its own takes under the pointer: rung 2 is a
		// step too faint to tell one row from the next on the list's white.
		expect(getComputedStyle(list).backgroundColor).toBe(getComputedStyle(card).backgroundColor);
		expect(getComputedStyle(highlighted).backgroundColor).toBe(used(shadow, '--_n3'));
		// and step 6, radix's border for a surface nothing operates: what bounds the list is the edge,
		// flat, and it finds no control, so it is not the outline a box a donor operates is found by.
		expect(getComputedStyle(list).borderTopColor).toBe(used(shadow, '--_n6'));
		expect(getComputedStyle(list).boxShadow).toBe('none');
	});

	/** a `box-shadow` value as this card resolves it. */
	function shadowOf(root: ShadowRoot, value: string): string {
		const probe = document.createElement('div');
		probe.style.boxShadow = value;
		themed(root).appendChild(probe);
		const drawn = getComputedStyle(probe).boxShadow;
		probe.remove();
		return drawn;
	}

	// opened from the keys, the machine focuses the list itself, and that focus is keyboard-visible.
	it('draws no ring on a list the keys opened, and the open box keeps its ring', async () => {
		const { shadow, box, list } = await opened();
		await vi.waitFor(() => {
			if (!list.matches(':focus-visible')) throw new Error('the list holds no visible focus');
		});

		expect(getComputedStyle(list).boxShadow).toBe('none');
		expect(getComputedStyle(box).boxShadow).toBe(
			shadowOf(shadow, '0 0 0 var(--_focus-width) var(--_focus-ring)')
		);
	});

	it('marks the chosen row `selected` and no other', async () => {
		const { list } = await opened();
		const rows = Array.from(list.querySelectorAll<HTMLElement>("[role='option']"));

		expect(rows.map((row) => row.getAttribute('part'))).toEqual([
			'select-option selected',
			'select-option',
			'select-option'
		]);
	});

	it('lets a host restyle the box, the list and a row with the published selectors', async () => {
		const { tag, box, list } = await opened();
		page(
			`${tag}::part(field) { cursor: help; } ${tag}::part(select-list) { cursor: wait; } ${tag}::part(select-option) { cursor: move; }`
		);
		const row = list.querySelector<HTMLElement>("[part~='select-option']");
		if (row === null) throw new Error('no row');

		expect(getComputedStyle(box).cursor).toBe('help');
		expect(getComputedStyle(list).cursor).toBe('wait');
		expect(getComputedStyle(row).cursor).toBe('move');
	});

	// an operator names the causes, and a long one is a list a phone cannot hold at its one line. the
	// list stops at the room the viewport leaves it and the row's words wrap inside that.
	it('keeps a long cause inside a phone’s width, wrapping its words', async () => {
		const held = [window.innerWidth, window.innerHeight] as const;
		await browser.viewport(375, 812);
		try {
			const long = 'Emergency shelter, food and clean water for families displaced by flooding';
			const mounted = await mount({
				...CHOICE,
				program: { mode: 'choice', options: [{ id: 'prg_flood', name: long }] }
			});
			const box = mounted.shadow.querySelector<HTMLElement>('#program');
			if (box === null) throw new Error('no program box');
			box.focus();
			await userEvent.keyboard('{ArrowDown}');
			const row = await vi.waitFor(() => {
				const found = Array.from(
					mounted.shadow.querySelectorAll<HTMLElement>("[part~='select-option']")
				).find((option) => option.textContent === long);
				if (found === undefined || !found.checkVisibility()) throw new Error('no long row');
				return found;
			});
			const list = row.closest<HTMLElement>("[part~='select-list']");

			await vi.waitFor(() => {
				expect(list?.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
				expect(list?.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
			});
			expect(row.scrollWidth).toBe(row.clientWidth);
		} finally {
			await browser.viewport(held[0], held[1]);
		}
	});

	// the tick stands on the chosen row alone, and a row without it keeps its column: a list whose
	// width followed which row held the tick would overhang the box by a tick when the longest
	// option is the chosen one.
	it('draws the list at one width whichever row is chosen', async () => {
		const mounted = await mount(CHOICE);
		mounted.shadow.querySelector<HTMLElement>(".tribute [part~='checkbox']")?.click();
		const box = mounted.shadow.querySelector<HTMLElement>('#tribute-kind');
		if (box === null) throw new Error('no tribute kind box');
		const widthOpen = async (): Promise<number> => {
			box.focus();
			await userEvent.keyboard('{ArrowDown}');
			const list = await vi.waitFor(() => {
				const found = mounted.shadow.querySelector<HTMLElement>('#tribute-kind-list');
				if (found === null || !found.checkVisibility()) throw new Error('the list is not open');
				return found;
			});
			return list.getBoundingClientRect().width;
		};
		const resting = await widthOpen();
		await userEvent.keyboard('{End}');
		await userEvent.keyboard('{Enter}');
		await vi.waitFor(() =>
			expect(box.querySelector('[data-chosen]')?.textContent).toBe('In memory of')
		);

		expect(await widthOpen()).toBe(resting);
	});
});

/*
 * a refusal belongs to the box it is about, so it stands close under that box and well clear of the
 * next thing on the step: at the row's own gap it stood as far under its box as the label stands
 * over it, and with the line's own leading on top it read as detached from the box it names.
 */
describe('a refusal under its box', () => {
	it('stands close under its box, nearer it than the next row', async () => {
		const { shadow } = await mount();
		await atDetails(shadow);
		onward(shadow);
		await settle();
		const box = shadow.querySelector('#email') as HTMLElement;
		const refusal = shadow.querySelector('#email-problem') as HTMLElement;
		const next = (box.closest('.field-row') as HTMLElement).nextElementSibling as HTMLElement;
		const under = refusal.getBoundingClientRect().top - box.getBoundingClientRect().bottom;
		const beyond = next.getBoundingClientRect().top - refusal.getBoundingClientRect().bottom;

		expect(refusal.hidden).toBe(false);
		expect(under).toBeCloseTo(step(shadow, '--_sp1'), 0);
		expect(under).toBeLessThan(beyond);
	});

	/**
	 * the amount step with every refusal it can show on screen at once: a figure under the floor, the
	 * note ticked and left empty, and the tribute ticked with its name empty and only the person to
	 * tell's email given.
	 */
	async function amountRefused(width: string): Promise<ShadowRoot> {
		const { host, shadow } = await mount();
		host.style.inlineSize = width;
		(shadow.querySelectorAll("[part~='frequency-option'] input")[0] as HTMLElement).click();
		for (const tick of shadow.querySelectorAll(".step:not([hidden]) [part~='checkbox']"))
			(tick as HTMLElement).click();
		await settle();
		fill(shadow, '#amount-entry', '0.01');
		(shadow.querySelector('.field-row > button') as HTMLElement).click();
		await settle();
		fill(shadow, '#tribute-notify-email', 'someone@example.org');
		onward(shadow);
		await settle();
		return shadow;
	}

	/** how far a refusal stands under what it refuses, against the step every refusal takes. */
	function seatedUnder(shadow: ShadowRoot, refused: Element, id: string): void {
		const refusal = shadow.querySelector(id) as HTMLElement;
		expect(refusal.hidden, id).toBe(false);
		expect(
			refusal.getBoundingClientRect().top - refused.getBoundingClientRect().bottom,
			id
		).toBeCloseTo(step(shadow, '--_sp1'), 0);
	}

	// the same seat on every refusal the amount step draws: under the tray, under the note, under the
	// honoree's name and under the person to tell. at both widths, because the honoree's name shares
	// the select's line on a wide card and takes a line of its own on a narrow one.
	it.each(['375px', '560px'])(
		'stands as close under each thing the amount step refuses at %s',
		async (width) => {
			const shadow = await amountRefused(width);
			const at = (selector: string) => shadow.querySelector(selector) as HTMLElement;

			seatedUnder(shadow, at('.tiles'), '#amount-problem');
			seatedUnder(shadow, at('#note'), '#note-problem');
			seatedUnder(shadow, at('#tribute-honoree'), '#tribute-honoree-problem');
			seatedUnder(shadow, at('#tribute-notify-name'), '#tribute-notify-name-problem');
		}
	);

	// the tray keeps its boxes once it is refused: chromium drops every box inside an inline-size
	// container whose margin is switched through `:has()`, while its computed `display` still reads
	// as drawn. so the tray, every tile on it and the columns they flowed into are read after the
	// refusal against before it.
	it.each(['375px', '560px'])('keeps the tray and every tile on it drawn at %s', async (width) => {
		const { host, shadow } = await mount();
		host.style.inlineSize = width;
		await new Promise(requestAnimationFrame);
		const tray = shadow.querySelector('.tiles') as HTMLElement;
		const columns = () => getComputedStyle(tray).gridTemplateColumns;
		const before = columns();
		const lines = () =>
			Array.from(tray.children).map(
				(child) =>
					`${getComputedStyle(child, '::before').content} ${getComputedStyle(child, '::after').content}`
			);
		// other chosen first, so the lines read before the refusal are the open entry's lattice.
		(shadow.querySelector('.other input') as HTMLInputElement).click();
		await settle();
		(shadow.activeElement as HTMLElement | null)?.blur();
		const ruled = lines();

		onward(shadow);
		await settle();
		await new Promise(requestAnimationFrame);

		expect((shadow.querySelector('#amount-problem') as HTMLElement).hidden).toBe(false);
		for (const box of [tray, ...Array.from(tray.children)] as HTMLElement[]) {
			expect(box.getClientRects().length, box.className).toBeGreaterThan(0);
			expect(box.checkVisibility(), box.className).toBe(true);
		}
		expect(columns()).toBe(before);
		// read with the caret off the tray: the box the caret is in draws its focus ring on its own
		// `::before` (`[part~='amount-input']:has(input:focus-visible)::before` in ./parts.css), which
		// is no line of the tray's.
		(shadow.activeElement as HTMLElement | null)?.blur();
		expect(lines()).toEqual(ruled);
	});

	// the seat is the column's own gap taken back, so a column drawn at another gap keeps it: the
	// tribute's body spends a wider step than the note's, and a box refused directly inside it
	// still stands `--_sp1` over its sentence. no box stands directly in it, so the row is built here.
	it('stands as close under a box in a column drawn at another gap', async () => {
		const { shadow } = await mount();
		shadow.querySelector<HTMLElement>(".tribute [part~='checkbox']")?.click();
		await settle();
		const column = shadow.querySelector('.tribute .disclosure-inner') as HTMLElement;
		const box = document.createElement('input');
		box.setAttribute('part', 'field');
		const refusal = document.createElement('p');
		refusal.className = 'message';
		refusal.id = 'fixture-problem';
		refusal.textContent = 'Enter a value';
		column.append(box, refusal);

		expect(parseFloat(getComputedStyle(column).rowGap)).not.toBeCloseTo(step(shadow, '--_sp2'), 0);
		seatedUnder(shadow, box, '#fixture-problem');
	});

	// the same seat where the label stands inside the box, under `.ds-float-box` via `.ds-group-item`.
	it('stands as close under a box whose label stands inside it', async () => {
		const { shadow } = await mount();
		await atDetails(shadow);
		onward(shadow);
		await settle();
		const box = (shadow.querySelector('#first-name') as HTMLElement).closest(
			'.ds-float-box'
		) as HTMLElement;
		const refusal = shadow.querySelector('#first-name-problem') as HTMLElement;

		expect(refusal.hidden).toBe(false);
		expect(refusal.getBoundingClientRect().top - box.getBoundingClientRect().bottom).toBeCloseTo(
			step(shadow, '--_sp1'),
			0
		);
	});
});

describe('the presets a host page picks', () => {
	function corner(element: Element | null): string {
		if (element === null) throw new Error('the card drew no such box');
		return getComputedStyle(element).borderTopLeftRadius;
	}

	// the corner set where a host page sets anything, above the element rather than on it: every
	// corner rounds, the registry's controls with the form's own, and the ground stays the registry's
	// grey. the tick box is the one control held back: at 16px across, the control corner would draw
	// it a circle, which reads as a radio, so it keeps the registry's own control corner.
	it('draws the card round when the page sets the corner', async () => {
		page('body { --donate-corner: round; }');
		const { card } = await mount();

		expect(paintedBytes(getComputedStyle(card).backgroundColor)).toEqual(paintedBytes('#fbfcfe'));
		expect(corner(card)).toBe('24px');
		expect(corner(card.querySelector("[part~='amount-option']"))).toBe('12px');
		expect(corner(card.querySelector('.ds-checkbox'))).toBe('6px');
	});

	// the provider paints inside its own frame from what the node it is handed resolves, and that
	// node is the host's light-DOM child projected into the card, so the preset reaches it through the
	// slot rather than from the host it hangs off.
	it('hands the provider the corner the page picked', async () => {
		page('body { --donate-corner: round; }');
		const { host } = await mount();
		const node = host.querySelector('[slot="payment"]') as HTMLElement;
		const { variables } = resolveAppearance(node);

		expect(variables.borderRadius).toBe('24px');
		expect(variables.colorBackground).toBe('rgb(251, 252, 254)');
	});

	// square squares the boxes and nothing drawn as a shape of its own: the marks on the step head
	// are dots whatever the corner, and the fee switch is a track.
	it('keeps the step marks round and the switch a pill under square', async () => {
		page('body { --donate-corner: square; }');
		const { shadow, card } = await mount();
		await atReview(shadow);
		const mark = shadow.querySelector('.step-mark') as HTMLElement;
		const track = shadow.querySelector('.fee-decision [part~="checkbox"]') as HTMLElement;

		expect(corner(card)).toBe('0px');
		expect(corner(card.querySelector("[part~='action']"))).toBe('0px');
		expect(corner(mark)).toBe('50%');
		expect(parseFloat(corner(track))).toBeCloseTo(track.getBoundingClientRect().height / 2, 1);
	});

	it('draws the skeleton’s marks round under square as well', async () => {
		page('body { --donate-corner: square; }');
		const { card } = await mount();
		card.appendChild(createSkeleton(document));

		expect(corner(card.querySelector('.skeleton-mark'))).toBe('50%');
	});

	// a keyword off the list is invalid at computed-value time and takes what it inherits, which is
	// the initial value where nothing above sets one: the card a host who set nothing gets.
	it('draws today’s card for a preset off the list', async () => {
		page('body { --donate-corner: pill; }');
		const { card } = await mount();

		expect(paintedBytes(getComputedStyle(card).backgroundColor)).toEqual(paintedBytes('#fbfcfe'));
		expect(corner(card)).toBe('12px');
	});

	// the fallback is the value above, not the default: a theme that set the corner on the page
	// keeps it when the element itself carries a keyword off the list.
	it('draws the corner the page above set for a preset off the list on the element', async () => {
		page('body { --donate-corner: round; }');
		const { host, card } = await mount();
		host.style.setProperty('--donate-corner', 'rounded');

		expect(corner(card)).toBe('24px');
	});
});

describe('the inherited text properties the card puts back', () => {
	// what a host page sets on the element's parent is inherited into the shadow root, so a centred,
	// uppercase, `nowrap` hero would draw every label on the card that way. the reset is the `:host`
	// block in ../styles/tokens.css, and what is measured is the value inside the card rather than
	// the declaration: an engine dropping a keyword it does not parse leaves the source looking right.
	const HOST_TEXT: Record<string, string> = {
		'text-align': 'center',
		'text-transform': 'uppercase',
		'text-indent': '3em',
		'text-shadow': '1px 1px 2px currentcolor',
		'letter-spacing': '0.2em',
		'word-spacing': '0.5em',
		'font-style': 'italic',
		'font-variant': 'small-caps',
		'font-variation-settings': '"wght" 700',
		'white-space': 'nowrap',
		'word-break': 'break-all',
		hyphens: 'auto'
	};

	/** each property as an element nothing has styled computes it, outside the page body. */
	function initialValues(): Record<string, string> {
		const probe = document.createElement('div');
		document.documentElement.appendChild(probe);
		const drawn = getComputedStyle(probe);
		const read = Object.fromEntries(
			Object.keys(HOST_TEXT).map((name) => [name, drawn.getPropertyValue(name)])
		);
		probe.remove();
		return read;
	}

	afterEach(() => {
		document.body.removeAttribute('style');
	});

	it('takes none of them from the page the element is mounted in', async () => {
		const { host, card } = await mount();
		const parent = host.parentElement as HTMLElement;
		for (const [name, value] of Object.entries(HOST_TEXT)) parent.style.setProperty(name, value);
		const initial = initialValues();
		const read = (node: HTMLElement) => {
			const drawn = getComputedStyle(node);
			return Object.fromEntries(
				Object.keys(HOST_TEXT).map((name) => [name, drawn.getPropertyValue(name)])
			);
		};

		// the premise: every one of them landed on the parent, so a match inside is the reset's.
		const onParent = read(parent);
		for (const name of Object.keys(HOST_TEXT)) expect(onParent[name], name).not.toBe(initial[name]);
		expect(read(card)).toEqual(initial);
	});
});

// the amount tray is one grey plane with the amounts standing on it: the tray carries `--_n3` edge
// to edge, a resting amount draws no ground, and only the chosen one is a white piece.
describe('the amount tray’s plane', () => {
	const TRANSPARENT = 'rgba(0, 0, 0, 0)';

	it('draws rest, hover and press of an unchosen amount as nothing, rung 4 and rung 5, over the tray’s rung 3', async () => {
		const { shadow } = await mount();
		const tray = shadow.querySelector('.tiles') as HTMLElement;
		const tile = shadow.querySelector(
			"[part~='amount-option']:not([part~='selected'])"
		) as HTMLElement;

		expect(getComputedStyle(tray).backgroundColor).toBe(used(shadow, '--_n3'));
		expect(getComputedStyle(tile).backgroundColor).toBe(TRANSPARENT);

		await userEvent.hover(tile);
		try {
			await landed(tile);
			expect(getComputedStyle(tile).backgroundColor).toBe(used(shadow, '--_n4'));
			expect(await pressed(tile)).toBe(used(shadow, '--_n5'));
		} finally {
			await userEvent.unhover(tile);
		}
	});

	it('keeps the chosen amount on its white face under the pointer', async () => {
		const { shadow } = await mount();
		const chosen = shadow.querySelector("[part~='amount-option'][part~='selected']") as HTMLElement;

		expect(getComputedStyle(chosen).backgroundColor).toBe(used(shadow, '--_n1'));
		await userEvent.hover(chosen);
		try {
			expect(getComputedStyle(chosen).backgroundColor).toBe(used(shadow, '--_n1'));
		} finally {
			await userEvent.unhover(chosen);
		}
	});

	it('stands the chosen amount clear of its neighbour and the tray’s edge on every side', async () => {
		const { shadow } = await mount();
		const tray = shadow.querySelector('.tiles') as HTMLElement;
		const chosen = shadow.querySelector("[part~='amount-option'][part~='selected']") as HTMLElement;
		const edge = tray.getBoundingClientRect();
		const piece = chosen.getBoundingClientRect();
		const border = Number.parseFloat(getComputedStyle(tray).borderTopWidth);

		for (const gap of [
			piece.left - edge.left - border,
			edge.right - border - piece.right,
			piece.top - edge.top - border,
			edge.bottom - border - piece.bottom
		]) {
			expect(gap).toBeGreaterThan(1);
		}
		// the tile after it stands a gap away, so the piece clears it as well, and the line in that
		// gap stands at its middle: a half gap less half a hairline off the piece.
		const next = chosen.nextElementSibling as HTMLElement;
		expect(next.getBoundingClientRect().left - piece.right).toBeGreaterThan(1);
		const line = getComputedStyle(chosen, '::before');
		const lineLeft = piece.left + Number.parseFloat(line.left);
		const gap = Number.parseFloat(getComputedStyle(tray).columnGap);
		expect(line.content).not.toBe('none');
		expect(lineLeft - piece.right).toBeCloseTo((gap - border) / 2, 1);
	});

	// the tiles fill the tray's content box: the border's width and the tray's pad in from the tray's
	// own box on every side, and the lines between them end on that same edge where they reach it.
	// the fixture's four amounts and other leave one empty cell on the second row.
	describe.each([
		['wide', 560],
		['narrow', 300]
	])('the tiles on a %s card', (_name, width) => {
		it('reach the tray’s padding edge, both ways, and so do the lines between them', async () => {
			const { host, shadow } = await mount();
			host.style.display = 'block';
			host.style.inlineSize = `${width}px`;
			await settle();
			const tray = shadow.querySelector('.tiles') as HTMLElement;
			const drawn = getComputedStyle(tray);
			const edge = tray.getBoundingClientRect();
			const inset = Number.parseFloat(drawn.borderTopWidth) + Number.parseFloat(drawn.paddingTop);
			const content = {
				left: edge.left + inset,
				top: edge.top + inset,
				right: edge.right - inset,
				bottom: edge.bottom - inset
			};

			// the case reached the layout it names: the amounts and other stand in two rows.
			const cells = Array.from(tray.querySelectorAll("[part~='amount-option']"));
			expect(new Set(cells.map((cell) => Math.round(cell.getBoundingClientRect().top))).size).toBe(
				2
			);

			const boxes = cells.map((cell) => cell.getBoundingClientRect());
			expect(Math.min(...boxes.map((box) => box.top))).toBeCloseTo(content.top, 0);
			expect(Math.max(...boxes.map((box) => box.bottom))).toBeCloseTo(content.bottom, 0);
			expect(Math.min(...boxes.map((box) => box.left))).toBeCloseTo(content.left, 0);
			expect(Math.max(...boxes.map((box) => box.right))).toBeCloseTo(content.right, 0);
			const verticals: { top: number; bottom: number }[] = [];
			const horizontals: { left: number; right: number }[] = [];
			for (const cell of cells) {
				const at = cell.getBoundingClientRect();
				for (const end of ['::before', '::after']) {
					const line = getComputedStyle(cell, end);
					if (line.content === 'none') continue;
					const left = at.left + Number.parseFloat(line.left);
					const top = at.top + Number.parseFloat(line.top);
					const w = Number.parseFloat(line.width);
					const h = Number.parseFloat(line.height);
					if (h > w) verticals.push({ top, bottom: top + h });
					else horizontals.push({ left, right: left + w });
				}
			}
			// the first row's verticals start on the content edge and the second row's end on it, and
			// the one rule, under the first row, starts on it.
			expect(Math.min(...verticals.map((v) => v.top))).toBeCloseTo(content.top, 0);
			expect(Math.max(...verticals.map((v) => v.bottom))).toBeCloseTo(content.bottom, 0);
			expect(horizontals.length).toBeGreaterThan(0);
			for (const h of horizontals) expect(h.left).toBeGreaterThanOrEqual(content.left - 0.02);
			expect(Math.min(...horizontals.map((h) => h.left))).toBeCloseTo(content.left, 0);
		});
	});
});

// only a link is underlined. a button, a quiet action or a part standing in as one reads as
// pressable by its ink and its answer to a pointer, never by a line under its words.
describe('what is underlined', () => {
	it('is a link and nothing else, on every step, at rest and under the pointer', async () => {
		const { shadow } = await mount();
		const dedicate = Array.from(shadow.querySelectorAll('.step:not([hidden]) label'))
			.find((label) => label.textContent?.includes('Dedicate this gift'))
			?.querySelector('input[type="checkbox"]') as HTMLInputElement | undefined;
		expect(dedicate, 'the dedicate box').toBeDefined();
		dedicate?.click();
		await settle();
		fill(shadow, '#tribute-honoree', 'Margaret Chen');
		// the notify press opens the pair it is a quiet action for, so both boxes are drawn too.
		(shadow.querySelector('[aria-controls="tribute-notify"]') as HTMLElement).click();
		await settle();

		// the control: a link standing in the card keeps the engine's underline, so the sweep below
		// is reading a card that can underline and a blanket `none` could not pass it.
		const link = document.createElement('a');
		link.href = '#terms';
		link.textContent = 'Terms';
		shadow.querySelector('.step:not([hidden])')?.appendChild(link);
		expect(getComputedStyle(link).textDecorationLine).toContain('underline');

		const sweep = async (stepName: string) => {
			const everything = Array.from(shadow.querySelectorAll('*')).filter(
				(node) => !node.matches('a[href]')
			) as HTMLElement[];
			expect(everything.length).toBeGreaterThan(10);
			for (const node of everything) {
				expect(
					getComputedStyle(node).textDecorationLine,
					`${stepName}: ${node.outerHTML.slice(0, 80)}`
				).not.toContain('underline');
			}
			const quiet = Array.from(
				shadow.querySelectorAll(".step:not([hidden]) [part~='action-quiet']")
			).filter((node) => node.getBoundingClientRect().width > 0) as HTMLElement[];
			for (const action of quiet) {
				await userEvent.hover(action);
				try {
					await landed(action);
					expect(getComputedStyle(action).textDecorationLine, stepName).not.toContain('underline');
					expect(getComputedStyle(action).color, stepName).toBe(used(shadow, '--_a12'));
				} finally {
					await userEvent.unhover(action);
				}
			}
			return quiet.length;
		};

		// the notify press is a quiet action on the first step, so the hover read has a subject.
		expect(await sweep('amount')).toBeGreaterThan(0);
		await atDetails(shadow);
		await sweep('details');
		fill(shadow, '#email', 'donor@example.org');
		fill(shadow, '#first-name', 'Ada');
		fill(shadow, '#last-name', 'Lovelace');
		onward(shadow);
		await settle();
		await sweep('review');
	});
});

// the thank-you's employer ask (../employer-ask.ts): the send drawn unavailable over a blank box, the
// skip as the registry's secondary press, the two side by side only where the card is wide, and the
// `link` part in the link ink with the card's ring. each is a used value a selector decides, which
// is this pool's question.
describe('the employer ask on the thank-you', () => {
	afterEach(() => {
		document.body.style.inlineSize = '';
	});

	/** a card gift that went through on a quote naming its gift page, on a body `width` wide. */
	async function thanked(width: string): Promise<ShadowRoot> {
		document.body.style.inlineSize = width;
		const tag = `${DONATE_FORM_TAG}-${(tags += 1)}`;
		defineDonateForm(
			{
				loadConfig: async () => CONFIG,
				checkout: (config, _mount, onRail) => {
					queueMicrotask(() => onRail('card'));
					return {
						input: {
							config,
							ports: {
								...PORTS,
								quote: async () => ({
									paymentToken: 'pi_1_secret_x',
									feeMinor: 106,
									totalMinor: 2606,
									giftUrl: 'https://giving.example.org/gift/7Qk3'
								}),
								employer: async () => {}
							}
						},
						cadence: () => {},
						offerFund: () => {},
						offerVenmo: () => {},
						rows: () => {},
						repeatingUnavailable: () => {},
						stop: () => {}
					};
				},
				challenge: (_config, _node, onToken) => {
					queueMicrotask(() => onToken('tk_ready'));
					return { reset: () => {}, stop: () => {} };
				}
			},
			tag
		);
		const host = document.createElement(tag);
		host.setAttribute('form', CONFIG.formId);
		document.body.appendChild(host);
		await settle();
		const shadow = host.shadowRoot as ShadowRoot;
		await atReview(shadow);
		(shadow.querySelector(".step:not([hidden]) [part~='submit']") as HTMLElement).click();
		await settle();
		await settle();
		expect(shadow.querySelector('.employer')?.hasAttribute('hidden')).toBe(false);
		return shadow;
	}

	const send = (shadow: ShadowRoot) =>
		shadow.querySelector(".employer [part~='action']") as HTMLElement;
	const skip = (shadow: ShadowRoot) =>
		shadow.querySelector(".employer [part~='action-quiet']") as HTMLElement;

	it('stands the two presses side by side and equal on a wide card, one under the other on a narrow one', async () => {
		const wide = await thanked('1440px');
		const [a, b] = [send(wide), skip(wide)].map((press) => press.getBoundingClientRect());
		expect(Math.abs((a?.top ?? 0) - (b?.top ?? 0))).toBeLessThan(DEVICE_PIXEL);
		expect(Math.abs((a?.width ?? 0) - (b?.width ?? 0))).toBeLessThan(DEVICE_PIXEL);

		const narrow = await thanked('375px');
		const [c, d] = [send(narrow), skip(narrow)].map((press) => press.getBoundingClientRect());
		expect(d?.top ?? 0).toBeGreaterThan(c?.bottom ?? 0);
		expect(Math.abs((c?.width ?? 0) - (d?.width ?? 0))).toBeLessThan(DEVICE_PIXEL);
	});

	// the large tier broke `Send me the details` onto two lines in half the column, and both presses
	// stood twice their height beside it.
	it('holds each label on one line at the registry’s md height when wide, and the touch floor when stacked', async () => {
		const wide = await thanked('1440px');
		for (const press of [send(wide), skip(wide)]) {
			const words = press.querySelector('.action-label') ?? press;
			const lines = words.getClientRects();
			expect(lines.length, press.textContent ?? '').toBe(1);
			// the registry's `min-block-size` on the bare `ds-btn` is the md tier's height.
			const md = parseFloat(getComputedStyle(press).minHeight);
			expect(press.classList.contains('ds-btn-lg')).toBe(false);
			expect(Math.abs(press.getBoundingClientRect().height - md)).toBeLessThan(DEVICE_PIXEL);
		}

		const narrow = await thanked('375px');
		for (const press of [send(narrow), skip(narrow)]) {
			expect(
				Math.abs(press.getBoundingClientRect().height - step(narrow, '--_row-min'))
			).toBeLessThan(DEVICE_PIXEL);
		}
	});

	// over a blank box the send is `aria-disabled` and the registry draws it so (`button.ds-btn
	// [aria-disabled]` in ../registry/styles/button-css.css), at both widths the approved frames draw.
	it('draws the send in the registry’s disabled look over a blank box, and the brand’s solid once typed into', async () => {
		for (const width of ['1440px', '375px']) {
			const shadow = await thanked(width);
			await landed(send(shadow));
			expect(send(shadow).getAttribute('aria-disabled')).toBe('true');
			expect(getComputedStyle(send(shadow)).backgroundColor).toBe(used(shadow, '--_n3'));
			expect(getComputedStyle(send(shadow)).color).toBe(used(shadow, '--_n11'));

			fill(shadow, '#employer', 'Northwind Logistics');
			await settle();
			await landed(send(shadow));
			expect(send(shadow).hasAttribute('aria-disabled')).toBe(false);
			// the brand's solid, at rest or under a pointer an earlier case left resting on it.
			expect([used(shadow, '--_p'), used(shadow, '--_p-hover')]).toContain(
				getComputedStyle(send(shadow)).backgroundColor
			);
			expect(getComputedStyle(send(shadow)).color).toBe(used(shadow, '--primary-fg'));
		}
	});

	// the registry takes the press nudge off an aria-disabled button (`button.ds-btn[aria-disabled]`
	// in ../registry/styles/button-css.css), and the card's own press is a `scale` that rule does not
	// name (./motion.css).
	it('leaves the send unmoved under a press over a blank box, and pressed in once typed into', async () => {
		const shadow = await thanked('1440px');
		send(shadow).scrollIntoView({ block: 'center' });
		const resting = getComputedStyle(send(shadow)).scale;
		expect(send(shadow).getAttribute('aria-disabled')).toBe('true');
		expect(await pressed(send(shadow), (drawn) => drawn.scale)).toBe(resting);

		fill(shadow, '#employer', 'Northwind Logistics');
		await settle();
		await landed(send(shadow));
		expect(send(shadow).hasAttribute('aria-disabled')).toBe(false);
		expect(await pressed(send(shadow), (drawn) => drawn.scale)).not.toBe(resting);
	});

	it('draws Skip as the registry’s secondary press rather than the quiet text control', async () => {
		const shadow = await thanked('1440px');
		const drawn = getComputedStyle(skip(shadow));
		expect(drawn.backgroundColor).toBe(used(shadow, '--gray-3'));
		expect(drawn.borderTopStyle).toBe('solid');
		expect(drawn.color).toBe(used(shadow, '--gray-12'));
	});

	it('draws the gift page link in the link ink, underlined, with the card’s ring', async () => {
		const shadow = await thanked('1440px');
		skip(shadow).click();
		await settle();
		const link = shadow.querySelector("[part~='link']") as HTMLElement;
		const drawn = getComputedStyle(link);
		expect(drawn.color).toBe(used(shadow, '--link'));
		expect(drawn.textDecorationLine).toContain('underline');

		const ringed = await caretOn(link);
		expect(ringed.boxShadow).toContain(used(shadow, '--_focus-ring'));
	});

	it('marks a sent ask in the success ink', async () => {
		const shadow = await thanked('1440px');
		fill(shadow, '#employer', 'Northwind Logistics');
		send(shadow).click();
		await settle();
		const mark = shadow.querySelector('.employer-done-mark') as SVGElement;
		expect(getComputedStyle(mark).color).toBe(used(shadow, '--success-subtle-fg'));
	});
});

// the card fields the provider draws in its own frame are sized by the padding and line
// ./appearance.ts sends, which restate the registry text box (`.ds-field-input` in
// ../registry/styles/field-css.css) as `[part~='field']` in ./parts.css draws it. the sum sent for
// the node the provider is handed is held to the sum a registry box on the same card computes, on a
// root under the 16px floor, one at it and one above it. computed values rather than a rect, so a
// box on a step not yet shown still measures.
describe('the card fields the provider draws', () => {
	const sum = (...lengths: Array<string | undefined>) =>
		lengths.reduce((total, length) => total + parseFloat(String(length)), 0);

	for (const root of ['10px', '16px', '18px']) {
		it(`stand at the height of the registry’s text box, on a host whose root is ${root}`, async () => {
			document.documentElement.style.fontSize = root;
			const { host, shadow } = await mount();
			const box = shadow.querySelector('input.ds-field-input');
			if (box === null) throw new Error('the card drew no registry text box');
			const drawn = getComputedStyle(box);
			const node = host.querySelector('[slot="payment"]') as HTMLElement;
			const field = resolveAppearance(node).rules['.Input'];
			const edge = String(field?.border).split(' ')[0];

			expect(sum(field?.padding, field?.padding, field?.lineHeight, edge, edge)).toBeCloseTo(
				sum(
					drawn.paddingTop,
					drawn.paddingBottom,
					drawn.lineHeight,
					drawn.borderTopWidth,
					drawn.borderBottomWidth
				),
				1
			);
		});
	}
});
