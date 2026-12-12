// the provider's augmentation is what types `cdp()`'s `send`.
/// <reference types="@vitest/browser-playwright" />
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { cdp, userEvent } from 'vitest/browser';
import { defineDonateForm, DONATE_FORM_TAG } from '../element';
import type { CheckoutPorts } from '../ports';
import { completePayer, NAME_PATTERN } from '../value';
import type { FormConfig } from '../v1';

// the browser pool, and the only pool that can see any of this. the details step's problem edge is
// drawn from the flow's answer: the `invalid` part token on the boxes the form draws (./parts.css),
// and `aria-invalid`, which ../views.ts writes from the same answer, on the registry's text box
// (../registry/styles/field-css.css). what the node pool can hold ../views.ts to is the attribute,
// and what only a real engine can answer is the colour it produces. the engine's own verdict is measured here for the same reason: a lightweight DOM
// answers `false` to `input.matches(':invalid')` for a genuinely invalid input rather than
// throwing, so a claim about the two rules disagreeing would look proven there with nothing in the
// sheet at all. run with `pnpm test:browser`; it is deliberately outside `pnpm test` and outside
// the deploy gate (see vitest.browser.config.ts).
//
// the whole element is mounted rather than a shadow root assembled by hand, for the reason
// ./parts.browser.spec.ts gives: the question is about the sheets ../element.ts adopts, through
// the code that adopts them, so a hand-built host would be asserting the fixture.
//
// nothing here reads a colour literal. a refusal is the registry's destructive scale at two jobs
// (./tokens.css): the edge a refused control is drawn in is `--_bad-edge`, `--destructive`, and the
// sentence under it is `--_bad`, `--destructive-subtle-fg`, so the field's border is compared against
// the edge token and the sentence against the word token, both read off the card's own cascade.
//
// the second half of this file is about a rule rather than a paint. the browser's `type="email"`
// and `pattern` decide which sentence the donor reads, and `completePayer` (../value.ts) decides
// whether the press moves at all — so a value the engine calls valid and that function refuses is
// a press that stays put with no field to name. the containment is measured against a real engine
// because a lightweight DOM ships an email rule of its own, looser than this one, and because the
// engine sanitizes what it was handed before it judges it: a control's verdict is about
// `input.value` read back, never about the string that was written into it.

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

/** lets the configuration read settle before the card is inspected. */
function settle(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

/** how many times a transition may be replaced mid-wait before `painted` gives up on it. */
const PAINT_PASSES = 10;

/**
 * lets the edges finish moving before they are read.
 *
 * `[part~='field']` and `[part~='amount-input']` carry a `border-color` transition (./motion.css),
 * and a computed value read inside one is a colour part-way between the two — which reads as the
 * wrong rule having won. so the wait is on the engine's own transitions, and a control with nothing
 * running resolves at once.
 *
 * every node whose paint the case then reads has to be named. the wait is per-control and never
 * over the whole document, because the spinner is an infinite loop (./motion.css) and a promise on
 * that one never settles.
 */
async function painted(...nodes: HTMLElement[]): Promise<void> {
	for (let pass = 0; pass < PAINT_PASSES; pass++) {
		const moving = nodes
			.flatMap((node) => {
				// forces the pending style change to resolve: a transition started by the line above the
				// call is not an animation the engine will hand back until it has recomputed the style.
				void getComputedStyle(node).borderTopColor;
				return node.getAnimations();
			})
			// a fill-mode animation stays in the list once it is done, its `finished` already settled,
			// so waiting on it again would spin without ever yielding to a timer.
			.filter((animation) => animation.playState !== 'finished');
		if (moving.length === 0) return;
		// settled rather than finished: a transition a later style change replaces rejects with an
		// abort, and its replacement is what the next pass waits on.
		await Promise.allSettled(moving.map((transition) => transition.finished));
	}
	throw new Error(`still moving after ${PAINT_PASSES} passes: a transition keeps replacing itself`);
}

type Card = {
	readonly shadow: ShadowRoot;
	find(selector: string): HTMLElement;
};

/** one element on the page, upgraded, carrying the sheets its own code adopted. */
async function mount(config: FormConfig = CONFIG): Promise<Card> {
	const tag = `${DONATE_FORM_TAG}-${(tags += 1)}`;
	defineDonateForm(
		{
			loadConfig: async () => config,
			checkout: (config) => ({
				input: { config, ports: PORTS },
				cadence: () => {},
				offerFund: () => {},
				offerVenmo: () => {},
				rows: () => {},
				repeatingUnavailable: () => {},
				stop: () => {}
			}),
			challenge: () => ({ reset: () => {}, stop: () => {} })
		},
		tag
	);

	const host = document.createElement(tag);
	host.setAttribute('form', config.formId);
	document.body.appendChild(host);
	await settle();

	const shadow = host.shadowRoot;
	if (shadow === null) throw new Error('the element has not upgraded');
	return {
		shadow,
		find: (selector) => {
			const node = shadow.querySelector(selector);
			if (node === null) throw new Error(`no ${selector} in the shadow root`);
			return node as HTMLElement;
		}
	};
}

/** a native control, pressed the way a donor presses it. */
function press(node: Element): void {
	(node as HTMLInputElement).click();
}

/** the Continue on whichever numbered step is on screen. */
function proceed(card: Card): void {
	card.find(".step:not([hidden]) [part~='action']:not([part~='submit'])").click();
}

/** the donor at the details step, with an amount and a frequency decided. */
async function atDetailsStep(): Promise<Card> {
	const card = await mount();
	press(card.shadow.querySelectorAll("[part~='frequency-option'] input")[0] as Element);
	press(card.shadow.querySelectorAll("[part~='amount-option'] input")[0] as Element);
	proceed(card);
	return card;
}

/**
 * a colour as the engine resolves it, so two spellings of one colour compare equal.
 *
 * the same `oklch()` token serializes as `oklch()` off one property and as `oklab()` off another —
 * a border reached through ./motion.css's transition comes back in the interpolation space. mixing
 * in `srgb` puts both through one conversion, so what is compared is the colour rather than the
 * string the engine happened to build.
 */
function resolved(value: string): string {
	const probe = document.createElement('div');
	probe.style.color = `color-mix(in srgb, ${value} 100%, transparent 0%)`;
	document.body.appendChild(probe);
	const read = getComputedStyle(probe).color;
	probe.remove();
	return read;
}

/** the border the engine actually painted, off the control itself. */
function edgeOf(node: HTMLElement): string {
	return resolved(getComputedStyle(node).borderTopColor);
}

/**
 * the colour a shadow is drawn in, off the front of what the engine serialized.
 *
 * `box-shadow` comes back as the colour followed by its lengths, whichever order the declaration
 * was written in, so the colour is everything before the first length.
 */
function shadowColour(shadow: string): string {
	const at = shadow.indexOf(' 0px');
	return resolved(at === -1 ? shadow : shadow.slice(0, at));
}

/** the card's own root, which carries the registry theme every colour token reads. */
function rootOf(card: Card): HTMLElement {
	return card.find('[data-theme]');
}

/** a colour token as the card resolves it, read off a probe inside the card's own root. */
function tokenOf(card: Card, token: string): string {
	const probe = document.createElement('div');
	probe.style.cssText = `color: var(${token})`;
	rootOf(card).appendChild(probe);
	const read = getComputedStyle(probe).color;
	probe.remove();
	return resolved(read);
}

/** a length token as the card resolves it, in pixels. */
function lengthOf(card: Card, token: string): number {
	const probe = document.createElement('div');
	probe.style.cssText = `inline-size: var(${token})`;
	rootOf(card).appendChild(probe);
	const read = parseFloat(getComputedStyle(probe).inlineSize);
	probe.remove();
	return read;
}

/** the colour of the last shadow serialized: the outer one wherever a band is under a ring. */
function outerShadowColour(shadow: string): string {
	return shadowColour(
		shadow
			.split(/,(?![^(]*\))/)
			.at(-1)
			?.trim() ?? ''
	);
}

/** the danger edge, read off the card's own cascade. */
function dangerOf(card: Card): string {
	return tokenOf(card, '--_bad-edge');
}

afterEach(() => {
	document.body.replaceChildren();
});

describe('the details step’s problem edge', () => {
	// the premise, and the first thing measured because everything else in this block rests on it:
	// `:invalid` matches an empty required field from the moment the card is painted, and the card
	// paints nothing, because the engine's verdict is not what the sheet selects on.
	it('is not drawn on a field the donor has not been asked for yet', async () => {
		const card = await atDetailsStep();
		const email = card.find('#email');
		await painted(email);

		expect(email.matches(':invalid')).toBe(true);
		expect(edgeOf(email)).not.toBe(dangerOf(card));
	});

	it('is drawn on the field a refused press was refused for', async () => {
		const card = await atDetailsStep();
		proceed(card);
		const email = card.find('#email');
		// with the caret elsewhere, which takes a `blur()` because the refused press put it on this
		// very field. the mark and the ring are two rules and the field wears both; reading the
		// edge while it is focused is reading the ring.
		email.blur();
		await painted(email);

		expect(edgeOf(email)).toBe(dangerOf(card));
		// and the sentence naming it in the registry's error ink rather than its edge: two steps of
		// one scale, each on its own job.
		expect(resolved(getComputedStyle(card.find('#email-problem')).color)).toBe(
			tokenOf(card, '--_bad')
		);
		expect(tokenOf(card, '--_bad')).not.toBe(dangerOf(card));

		// the flow's answer is the whole of what drew it: the part token on the boxes the form draws,
		// and `aria-invalid`, written from the same answer, on the registry's text box. the field is
		// still `:user-invalid` to the engine with both taken off, so an edge that survived this would be
		// one the sheets paint from the engine's answer — which marks fields the flow accepted, having
		// no sentence for any of them.
		expect(email.getAttribute('aria-invalid')).toBe('true');
		email.setAttribute('part', 'field');
		email.removeAttribute('aria-invalid');
		await painted(email);

		expect(email.matches(':user-invalid')).toBe(true);
		expect(edgeOf(email)).not.toBe(dangerOf(card));

		const last = card.find('#last-name');
		last.blur();
		await painted(last);
		expect(edgeOf(last)).toBe(dangerOf(card));
		last.setAttribute('part', 'field');
		await painted(last);

		expect(last.matches(':invalid')).toBe(true);
		expect(edgeOf(last)).not.toBe(dangerOf(card));
	});

	// a donor tabbing past a box on the way to the next one has not finished with it, so the card
	// draws the resting edge there and no sentence.
	it('is not drawn on a box the donor tabbed past empty', async () => {
		const card = await atDetailsStep();
		const email = card.find('#email') as HTMLInputElement;
		email.focus();
		await userEvent.keyboard('{Tab}');
		await painted(email);

		expect(card.shadow.activeElement).not.toBe(email);
		expect(email.matches(':invalid')).toBe(true);
		expect(edgeOf(email)).not.toBe(dangerOf(card));
		expect(card.find('#email-problem').hidden).toBe(true);
	});

	// a donor who typed into a box and left it wrong has finished with it, and is told so as the
	// caret leaves, before any press.
	it('is drawn on a box the donor typed into and left wrong', async () => {
		const card = await atDetailsStep();
		const email = card.find('#email') as HTMLInputElement;
		email.focus();
		await userEvent.keyboard('donor@');
		await userEvent.keyboard('{Tab}');
		await painted(email);

		expect(edgeOf(email)).toBe(dangerOf(card));
		expect(card.find('#email-problem').hidden).toBe(false);
		expect(card.find('#email-problem').textContent).toBe(
			'Enter an email address like name@example.org'
		);
		expect(card.find('#first-name-problem').hidden).toBe(true);
	});

	// and Continue asks for every box at once, the ones nobody reached included.
	it('is drawn on every empty required box when Continue is pressed', async () => {
		const card = await atDetailsStep();
		proceed(card);
		const boxes = ['#email', '#first-name', '#last-name'].map((id) => card.find(id));
		for (const box of boxes) box.blur();
		await painted(...boxes);

		for (const box of boxes) expect(edgeOf(box), box.id).toBe(dangerOf(card));
		expect(card.find('#email-problem').textContent).toBe('Enter your email address');
		expect(card.find('#first-name-problem').textContent).toBe('Enter your first name');
	});

	// the mark is the border and the ring is a shadow laid outside it (./parts.css), two properties,
	// so the one cannot take the other off. a field that looked identical focused and unfocused would
	// leave a keyboard donor with nowhere to be.
	it('leaves the focus ring on a field it has marked', async () => {
		const card = await atDetailsStep();
		proceed(card);
		const email = card.find('#email') as HTMLInputElement;
		email.blur();
		await painted(email);
		const resting = getComputedStyle(email).boxShadow;

		email.focus();
		await painted(email);
		const focused = getComputedStyle(email).boxShadow;

		expect(email.getAttribute('part')).toBe('field invalid');
		expect(resting).toBe('none');
		expect(focused).not.toBe(resting);
		// and it is the danger ring rather than the ordinary one: on a control the form has already
		// marked, the ring carries the state instead of sitting beside it.
		expect(shadowColour(focused)).toBe(dangerOf(card));
		expect(edgeOf(email)).toBe(dangerOf(card));
	});

	// nothing is written by hand here. the keystroke is an `input` event, which is a snapshot,
	// which is a patch — so the token the paint comes from is already off by the time the donor
	// has finished typing, and no rule has to catch up with it.
	it('comes off the field the donor has fixed, on the keystroke', async () => {
		const card = await atDetailsStep();
		proceed(card);
		const email = card.find('#email') as HTMLInputElement;

		email.focus();
		await userEvent.keyboard('donor@example.org');
		email.blur();
		await painted(email);

		expect(email.getAttribute('part')).toBe('field');
		expect(edgeOf(email)).not.toBe(dangerOf(card));
	});

	// the divergence, as a paint, and the reason the engine's verdict cannot be what the sheet
	// selects on: a rule that painted from it would put this donor's email in the same red as the
	// name they genuinely left empty, with one sentence on the card between the two and the
	// unexplained one holding a value the form accepted.
	//
	// the address is typed rather than written, because the engine sanitizes what it is handed and
	// the two paths do not land on the same string: a non-ASCII domain typed into a
	// `<input type="email">` reaches `value` punycoded and passes, so the disagreement
	// `looksLikeAnAddress` (../value.ts) is documented against is not one a keystroke reaches in
	// this engine. an underscore in a domain label is not in the HTML email rule, is untouched by
	// the sanitizer, and is the same disagreement in the same direction.
	it('leaves an email the flow accepted unmarked', async () => {
		const card = await atDetailsStep();
		const email = card.find('#email') as HTMLInputElement;
		const last = card.find('#last-name') as HTMLInputElement;

		email.focus();
		await userEvent.keyboard('donor@example_fund.org');
		card.find('#first-name').focus();
		await userEvent.keyboard('Ada');
		proceed(card);
		// the refused press puts the caret on the last name, and a focused field is showing its
		// ring rather than its mark.
		last.blur();
		await painted(email, last);

		// the premise, asserted rather than assumed: the two rules disagree about this address, and
		// the engine has had the caret in the box, so the registry's `:user-invalid` matches it.
		expect(email.checkValidity()).toBe(false);
		expect(email.matches(':user-invalid')).toBe(true);
		expect(
			completePayer(
				{ method: 'card', email: email.value, firstName: 'Ada', lastName: 'Lovelace' },
				CONFIG
			)
		).not.toBeNull();
		expect(edgeOf(email)).not.toBe(dangerOf(card));
		expect(edgeOf(last)).toBe(dangerOf(card));
	});
});

describe('the browser’s own email rule against the flow’s', () => {
	// the containment that keeps a refused press nameable: the guard has to be the looser of the
	// two. an address the engine accepts and `completePayer` refuses is a Donate that stays put
	// with every field reading clean, which is a press with nothing on the card to fix.
	//
	// what is handed to the guard is `probe.value` read back rather than the string written into
	// it. `type="email"` strips the whitespace a paste brings with it before it judges anything, so
	// comparing the engine's verdict against the raw string is comparing two different values and
	// the containment it reports is not the one that runs.
	const payerWith = (email: string) =>
		completePayer({ method: 'card', email, firstName: 'Ada', lastName: 'Lovelace' }, CONFIG);

	it('never accepts an address the flow would refuse', () => {
		const probe = document.createElement('input');
		probe.type = 'email';
		document.body.appendChild(probe);

		// the awkward end of what real donors type: one-label domains, plus-addressing, an
		// apostrophe, a hyphenated domain, and the leading space a paste brings with it.
		const accepted: string[] = [];
		for (const typed of [
			'donor@example.org',
			'a@b',
			"o'brien+gala@sub.example.co.uk",
			'donor.name_2@example-fund.org',
			'  donor@example.org  ',
			'DONOR@EXAMPLE.ORG'
		]) {
			probe.value = typed;
			if (probe.checkValidity()) accepted.push(probe.value);
		}

		expect(accepted).toHaveLength(6);
		expect(accepted.filter((value) => payerWith(value) === null)).toEqual([]);
	});

	// and the direction that makes the sentence selection worth anything: the two disagree only
	// where the engine is the stricter one, which is a field the donor is told about rather than a
	// press that goes nowhere.
	it('refuses what the flow refuses, on the typos a donor actually makes', () => {
		const probe = document.createElement('input');
		probe.type = 'email';
		document.body.appendChild(probe);

		for (const typed of ['donor', 'donor at example.org', '@example.org', 'donor@']) {
			probe.value = typed;
			expect(probe.validity.typeMismatch).toBe(true);
			expect(payerWith(probe.value)).toBeNull();
		}
	});
});

// the free entry is ringed around its whole box, the input, the estimate and the currency marks
// alike, as the registry rings a field's container (`.ds-field-input-container:has(input:focus-visible)`
// in ../registry/styles/field-css.css). the ring is the box's `::before` (`[part~='amount-input']
// :has(input:focus-visible)::before` written without the space, in ../styles/parts.css), which a host's rule on the part itself
// does not reach, and the input draws none of its own.

/** the box's ring layer, which a `::part()` rule on the box leaves alone. */
const ringOf = (surface: HTMLElement) => getComputedStyle(surface, '::before');

describe('the free entry the donor has already typed into', () => {
	it('rings its whole box on focus, and keeps the outline forced-colors paints', async () => {
		const card = await mount();
		await userEvent.click(card.find('.other input'));
		const entry = card.find('#amount-entry') as HTMLInputElement;
		entry.value = '73';
		entry.dispatchEvent(new Event('input', { bubbles: true }));
		await painted(entry, card.find("[part~='amount-input']"));
		expect(card.find("[part~='amount-input']").getAttribute('part')).toContain('selected');

		// a pointer press on Other puts the caret in the entry itself (`reachedByPointer` in
		// ../views.ts), so the resting input is read with it taken out again.
		const surface = card.find("[part~='amount-input']");
		expect(card.shadow.activeElement).toBe(entry);
		entry.blur();
		await painted(entry, surface);
		expect(ringOf(surface).boxShadow).toBe('none');

		entry.focus();
		await painted(entry, surface);
		const drawn = ringOf(surface);

		expect(outerShadowColour(drawn.boxShadow)).toBe(tokenOf(card, '--_focus-ring'));
		expect(getComputedStyle(entry).boxShadow).toBe('none');
		expect(getComputedStyle(entry).outlineStyle).toBe('none');
		expect(getComputedStyle(surface).boxShadow).toBe('none');
		expect(drawn.outlineStyle).toBe('solid');
		expect(resolved(drawn.outlineColor)).toBe(resolved('transparent'));
		// the ring layer is the box's own padding box, so its shadow lies outside the whole box.
		expect([parseFloat(drawn.width), parseFloat(drawn.height)]).toEqual([
			surface.clientWidth,
			surface.clientHeight
		]);
	});

	/** every layer of a shadow, in the order the engine serialized them, as its colour alone. */
	const layers = (shadow: string): string[] =>
		shadow === 'none'
			? []
			: shadow.split(/,(?![^(]*\))/).map((layer) => shadowColour(layer.trim()));

	/**
	 * where the entry stands, whether the press was refused, and the colour of every shadow layer on
	 * the box's ring and on the surface itself while the keyboard is in it. a colour is a token's
	 * name, or `danger` for the colour the sentence under a refused field is set in.
	 */
	const STANDINGS = [
		{
			standing: 'on a tray',
			suggested: CONFIG.currencies[0].suggestedAmountsMinor,
			refused: false,
			ring: ['--_n1', '--_focus-ring'],
			surface: []
		},
		{
			standing: 'on a tray',
			suggested: CONFIG.currencies[0].suggestedAmountsMinor,
			refused: true,
			// the tray carries the one red border, so the entry in it keeps its ordinary ring.
			ring: ['--_n1', '--_focus-ring'],
			surface: []
		},
		{ standing: 'alone', suggested: [], refused: false, ring: ['--_focus-ring'], surface: [] },
		// standing alone a refused entry carries the field's own mark, the inset hairline inside its
		// danger edge, and the ring outside it is the mark's colour rather than the ordinary ring's.
		{ standing: 'alone', suggested: [], refused: true, ring: ['danger'], surface: ['danger'] }
	] as const;

	for (const { standing, suggested, refused, ring, surface: marked } of STANDINGS) {
		it(`rings ${refused ? 'a refused' : 'an accepted'} entry standing ${standing}`, async () => {
			const card = await mount({
				...CONFIG,
				currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [...suggested] }]
			});
			if (suggested.length > 1) (card.find('.other input') as HTMLInputElement).click();
			if (refused) proceed(card);
			const surface = card.find("[part~='amount-input']");
			const entry = card.find("[part~='amount-input'] input") as HTMLInputElement;
			entry.blur();
			entry.focus();
			await painted(entry, surface);
			const colour = (name: string) => (name === 'danger' ? dangerOf(card) : tokenOf(card, name));

			expect(card.find('.tiles').classList.contains('bare')).toBe(standing === 'alone');
			expect(surface.getAttribute('part')?.includes('invalid')).toBe(refused);
			expect(layers(ringOf(surface).boxShadow)).toEqual(ring.map(colour));
			expect(getComputedStyle(entry).boxShadow).toBe('none');
			expect(layers(getComputedStyle(surface).boxShadow)).toEqual(marked.map(colour));
			// standing alone it is a field like any other, and a field's ring is its edge recoloured
			// with the ring flush outside it (`[part~='field']:focus-visible` in ../styles/parts.css).
			// the ring layer stands inside the surface's edge, so its ring is that edge's width wider.
			if (standing === 'alone') {
				const spread = /0px 0px 0px ([\d.]+)px/.exec(ringOf(surface).boxShadow)?.[1];
				expect(Number(spread)).toBe(
					parseFloat(getComputedStyle(surface).borderTopWidth) + lengthOf(card, '--_focus-width')
				);
			}
		});
	}

	// forced-colors drops every shadow above, so what is left of the ring is the transparent outline
	// the ring layer carries, in the system's own colour, around the whole box.
	it('keeps an outline the system paints when it forces its own colours', async () => {
		const card = await mount({
			...CONFIG,
			currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [] }]
		});
		const entry = card.find("[part~='amount-input'] input") as HTMLInputElement;
		const session = cdp();
		await session.send('Emulation.setEmulatedMedia', {
			features: [{ name: 'forced-colors', value: 'active' }]
		});
		try {
			expect(matchMedia('(forced-colors: active)').matches, 'the mode is on').toBe(true);
			entry.blur();
			entry.focus();
			await painted(entry);
			const surface = card.find("[part~='amount-input']");
			const drawn = ringOf(surface);

			expect(drawn.boxShadow).toBe('none');
			expect(getComputedStyle(entry).outlineStyle).toBe('none');
			expect(drawn.outlineStyle).toBe('solid');
			expect(parseFloat(drawn.outlineWidth)).toBeGreaterThan(0);
			// read raw: the mode forces the colour of any probe `resolved` would read it through.
			expect(drawn.outlineColor).not.toMatch(/^transparent$|^rgba\(.*,\s*0\)$/);
		} finally {
			await session.send('Emulation.setEmulatedMedia', { features: [] });
		}
	});

	// a host page's normal `::part()` rule outranks every rule the element's own sheets write on that
	// part (./parts.browser.spec.ts measures the cascade), so a page resetting shadows and outlines on
	// the part it restyles would take the keyboard donor's only indicator with it were the ring drawn
	// on the part itself.
	it('keeps its ring under a host page that clears the part’s shadow and outline', async () => {
		const card = await mount();
		const style = document.createElement('style');
		style.textContent = `${card.shadow.host.localName}::part(amount-input) { box-shadow: none; outline: none; }`;
		document.body.appendChild(style);
		onTestFinished(() => style.remove());
		await userEvent.click(card.find('.other input'));
		const surface = card.find("[part~='amount-input']");
		const entry = card.find('#amount-entry') as HTMLInputElement;
		entry.blur();
		entry.focus();
		await painted(entry, surface);
		const ring = tokenOf(card, '--_focus-ring');

		expect(outerShadowColour(ringOf(surface).boxShadow)).toBe(ring);
	});
});

describe('the amount step’s problem edge', () => {
	/**
	 * how wide the danger a control is marked with is drawn, counting both halves of it.
	 *
	 * this file's own rule is that a state is two pixels (../styles/parts.css), and a marked control
	 * makes them up from an edge recoloured to the danger and one pixel of shadow inside it. the
	 * measurement is the sum rather than either number, so that it reads as zero on a box carrying
	 * neither and as two only on the one box that carries both.
	 */
	function dangerWidth(node: HTMLElement, danger: string): number {
		const style = getComputedStyle(node);
		const spread = /(-?[\d.]+)px inset/.exec(style.boxShadow)?.[1];
		const shadow =
			spread !== undefined && shadowColour(style.boxShadow) === danger ? parseFloat(spread) : 0;
		const edge = resolved(style.borderTopColor) === danger ? parseFloat(style.borderTopWidth) : 0;
		return shadow + edge;
	}

	// one refused decision is one marked box, and on a tray of shortcuts that box is the tray
	// (../styles/parts.css): the tiles and the entry standing on it carry the token and draw
	// nothing from it, so the mark is one edge around the whole choice rather than a dozen boxes
	// each saying the same thing. the tray has a border to recolour, so its two pixels are that
	// edge and one of shadow inside it. a real engine is the only place any of it is visible.
	//
	// the tile is read at index 1 rather than 0 for a reason that survives whatever the caret does:
	// a marked control that has the focus draws the ring instead of the mark
	// (`[part~='invalid']:focus-visible` in ../styles/parts.css), and this case is about the boxes
	// nothing is drawn on at all.
	it('is drawn once, on the tray the tiles stand on', async () => {
		const card = await mount();
		// the seeded amount taken back through the other tile, so the press is refused for it and
		// every option in the group is marked.
		await userEvent.click(card.find('.other input'));
		proceed(card);
		const tray = card.find('.tiles');
		const tile = card.shadow.querySelectorAll("[part~='amount-option']")[1] as HTMLElement;
		const entry = card.find("[part~='amount-input']");
		await painted(tray, tile, entry);
		const danger = dangerOf(card);

		expect(tile.getAttribute('part')).toContain('invalid');
		expect(edgeOf(tray)).toBe(danger);
		expect(dangerWidth(tray, danger)).toBe(2);
		expect(getComputedStyle(tile).boxShadow).toBe('none');
		expect(dangerWidth(tile, danger)).toBe(0);
		expect(dangerWidth(entry, danger)).toBe(0);
	});

	// the control for the case above: the same tray before any press is refused draws its ordinary
	// edge, so the danger read there is the refusal's and not the tray's resting colour.
	it('is not drawn on a tray nothing has refused', async () => {
		const card = await mount();
		const tray = card.find('.tiles');
		await painted(tray);

		expect(edgeOf(tray)).not.toBe(dangerOf(card));
		expect(dangerWidth(tray, dangerOf(card))).toBe(0);
	});

	// the keyboard donor tabbing onto a tile of a refused tray gets the ordinary ring on that tile
	// while the tray keeps the one red edge: the tile draws no red of its own
	// (`[part~='amount-option']:has(:focus-visible)` in ../styles/parts.css).
	it('keeps the ordinary ring on a tile the keyboard reaches, with the tray’s edge still red', async () => {
		const card = await mount();
		await userEvent.click(card.find('.other input'));
		proceed(card);
		const tray = card.find('.tiles');
		// focused directly: radios in a group are one tab stop, so which tile a Tab press reaches
		// depends on the checked one. a key press first puts the engine in keyboard modality, which
		// is what `:focus-visible` reads.
		const tile = card.shadow.querySelectorAll("[part~='amount-option']")[1] as HTMLElement;
		(card.shadow.activeElement as HTMLElement | null)?.blur();
		await userEvent.keyboard('{Shift}');
		(tile.querySelector('input') as HTMLInputElement).focus();
		expect(tile.contains(card.shadow.activeElement)).toBe(true);
		expect(tile.getAttribute('part')).toContain('invalid');
		await painted(tray, tile);
		const danger = dangerOf(card);

		const drawn = getComputedStyle(tile)
			.boxShadow.split(/,(?![^(]*\))/)
			.map((layer) => shadowColour(layer.trim()));
		// the ring is a layer of the tile's shadow, and none of the layers is the refusal's red.
		expect(drawn).toContain(tokenOf(card, '--_focus-ring'));
		expect(drawn).not.toContain(danger);
		expect(dangerWidth(tile, danger)).toBe(0);
		expect(edgeOf(tray)).toBe(danger);
		expect(dangerWidth(tray, danger)).toBe(2);
	});

	// and a form suggesting one amount or none has no tray to mark: the entry is the outermost box
	// there, standing on the card as every other field does, so it takes the field's own mark.
	it('is drawn on the free entry itself where the entry stands alone', async () => {
		const card = await mount({
			...CONFIG,
			currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [] }]
		});
		proceed(card);
		const entry = card.find("[part~='amount-input']");
		// with the caret elsewhere, for the reason the details block above gives: the refused press
		// put it in this very box, and a marked control that has the focus draws the ring.
		card.find("[part~='amount-input'] input").blur();
		await painted(entry);
		const danger = dangerOf(card);

		expect(card.find('.tiles').classList.contains('bare')).toBe(true);
		expect(entry.getAttribute('part')).toContain('invalid');
		expect(edgeOf(entry)).toBe(danger);
		expect(dangerWidth(entry, danger)).toBe(2);
	});
});

describe('the mark that says a field is optional', () => {
	// the other half of what the card says about its own rules, and the half a donor reads before
	// pressing anything: the note is the one control nobody has to fill in and the only one that
	// says so, which is what leaves an unmarked field reading as one the form needs. measured here
	// because both halves of the claim are a paint — that it is on the screen at all, and that it
	// is quieter than the words it qualifies rather than a second label beside them.
	it('is visible, and quieter than the words it follows', async () => {
		const card = await mount();
		const mark = card.find('.optional');
		const beside = mark.parentElement as HTMLElement;
		const marked = getComputedStyle(mark);
		const around = getComputedStyle(beside);

		expect(mark.getBoundingClientRect().width).toBeGreaterThan(0);
		expect(parseFloat(marked.fontSize)).toBeLessThan(parseFloat(around.fontSize));
		// quieter by size alone: the words it follows are already the quieter of the card's two text
		// steps, and radix sets text in no third (the head of ./tokens.css).
		expect(resolved(marked.color)).toBe(resolved(around.color));
		expect(resolved(marked.color)).toBe(tokenOf(card, '--_n11'));
	});
});

describe('the browser’s own name rule against the flow’s', () => {
	// where the containment is narrowest: `required` is satisfied by a single space and the flow
	// trims before it counts a character, so without a pattern the two rules disagree on exactly
	// the value a donor produces by tabbing through a field with the space bar. `NAME_PATTERN`
	// (../value.ts) is what closes it, and this is where the closing is measured — a lightweight
	// DOM's `pattern` is its own implementation and proves nothing about the engine that ships it.
	const payerWith = (firstName: string) =>
		completePayer(
			{ method: 'card', email: 'donor@example.org', firstName, lastName: 'Ada' },
			CONFIG
		);

	it('agrees with the flow on every name, in both directions', () => {
		const probe = document.createElement('input');
		probe.required = true;
		probe.pattern = NAME_PATTERN;
		document.body.appendChild(probe);

		// the ones a donor types, then the ones a donor leaves behind: nothing at all, a space, a
		// held space bar, and a tab.
		for (const typed of ['Ada', ' Ada ', "O'Brien", 'Ada Lovelace', '毛', '', ' ', '   ', '\t']) {
			probe.value = typed;
			expect(probe.checkValidity()).toBe(payerWith(probe.value) !== null);
		}
	});

	it('is the rule the card actually carries, on both name fields', async () => {
		// the agreement above is worth nothing if the attribute never reaches the control.
		const card = await atDetailsStep();

		expect((card.find('#first-name') as HTMLInputElement).pattern).toBe(NAME_PATTERN);
		expect((card.find('#last-name') as HTMLInputElement).pattern).toBe(NAME_PATTERN);
	});
});
