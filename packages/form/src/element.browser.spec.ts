import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { FACE_SIZE, kernedPairs, MEASURED, TRIGGER_LABEL_WIDTH, textWidth } from './embed/face';
import {
	firstStepHeight,
	PRE_UPGRADE_RESERVATION_CSS,
	RESERVE_PROPERTY,
	RESERVED_MIN_HEIGHT
} from './embed/reservation';
import { defineDonateForm, DONATE_FORM_TAG } from './element';
import { TRIGGER_LABEL } from './methods';
import type { CheckoutPorts } from './ports';
import { BRAND_TOKENS, UNSEEDED } from './styles/brand';
import { generateBrandScale } from './styles/radix-scale';
import tesla from './tesla.ico?inline';
import type { FormConfig, PaymentMethod } from './v1';

// what a lightweight DOM cannot see about the element, all of it engine behaviour:
//
//  - its stylesheets: which document a constructed sheet belongs to, and what a card renders as when
//    the `@property` registrations its seeds derive from are not in the tree — the whole reason
//    `sheetsFor` puts a sheet of its own in the document at all.
//  - the box a host page holds before upgrade, which is a used box and needs a layout.
//  - the closed choices operated by pointer and keyboard, and where the open list stands over a
//    host box that clips.
//  - where the caret goes: whether a pointer press focuses the control, whether a hidden control
//    gives the caret up, what a closed root lets a read see, and which card on a page holds it.
//    happy-dom focuses nothing on `click()`, keeps the caret on a hidden node, and throws reading a
//    second shadow root's `activeElement`.
//
// like every spec in this pool it runs from `pnpm test:browser` and not from `pnpm test`, so it does
// not gate `deploy`; see vitest.browser.config.ts.

const CONFIG: FormConfig = {
	formId: 'frm_a8x2k9',
	providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [2500, 10_000],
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
	frequencies: ['one_time', 'monthly'],
	paymentMethods: ['card'],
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
const planted: HTMLElement[] = [];

/** lets the configuration read settle before the card is inspected. */
function settle(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

type Mounting = {
	readonly ports?: Partial<CheckoutPorts>;
	/** the payment token a redirect came back with, which boots the flow into a resume. */
	readonly resume?: { readonly paymentToken: string };
	/** where the element is put; the document's body where unsaid. */
	readonly parent?: ParentNode;
	/** handed the payment provider's rail report once the card has asked for a checkout. */
	readonly railed?: (report: (method: PaymentMethod | null) => void) => void;
	/** handed the node the payment provider paints its own fields into. */
	readonly painted?: (node: HTMLElement) => void;
};

/** one element on the page, upgraded, carrying the sheets its own code adopted. */
async function mount(config: FormConfig = CONFIG, options: Mounting = {}): Promise<HTMLElement> {
	const tag = `${DONATE_FORM_TAG}-${(tags += 1)}`;
	defineDonateForm(
		{
			donationPage: 'https://donate.example/',
			loadConfig: async () => config,
			checkout: (config, node, onRail) => {
				options.railed?.(onRail);
				options.painted?.(node);
				return {
					input: {
						config,
						ports: { ...PORTS, ...options.ports },
						...(options.resume === undefined ? {} : { resume: options.resume })
					},
					cadence: () => {},
					offerFund: () => {},
					offerVenmo: () => {},
					rows: () => {},
					repeatingUnavailable: () => {},
					stop: () => {}
				};
			},
			// the ordinary widget: a token as it is drawn and another on every reset, so a press is
			// never held waiting for one.
			challenge: (_config, _node, onToken) => {
				let minted = 0;
				const mint = () => queueMicrotask(() => onToken(`tk_widget_${(minted += 1)}`));
				mint();
				return { reset: mint, stop: () => {} };
			}
		},
		tag
	);
	const host = document.createElement(tag);
	host.setAttribute('form', CONFIG.formId);
	(options.parent ?? document.body).appendChild(host);
	planted.push(host);
	await settle();
	return host;
}

/** a second document on the page, which is the only kind an element can actually move into. */
function otherDocument(): Document {
	const frame = document.createElement('iframe');
	document.body.appendChild(frame);
	planted.push(frame);
	const doc = frame.contentDocument;
	if (doc === null) throw new Error('the frame has no document');
	return doc;
}

/** what the card paints as, which is the whole question a missing registration answers. */
function background(host: HTMLElement): string {
	const card = host.shadowRoot?.querySelector("[part~='card']");
	if (card === undefined || card === null) throw new Error('the element rendered no card');
	return getComputedStyle(card).backgroundColor;
}

function shadow(host: HTMLElement): ShadowRoot {
	const root = host.shadowRoot;
	if (root === null) throw new Error('the element has no shadow root');
	return root;
}

/** the donor walked from the amount step to the review, typing what the details step asks. */
function review(root: ShadowRoot): void {
	const forward = () =>
		root
			.querySelector<HTMLElement>('.step:not([hidden]) [part~="action"]:not([part~="submit"])')
			?.click();
	const type = (selector: string, value: string) => {
		const field = root.querySelector<HTMLInputElement>(selector);
		if (field === null) throw new Error(`no ${selector}`);
		field.value = value;
		field.dispatchEvent(new Event('input', { bubbles: true }));
	};
	root.querySelector<HTMLElement>('[part~="frequency-option"] input')?.click();
	root.querySelector<HTMLElement>('[part~="amount-option"] input')?.click();
	forward();
	type('#email', 'donor@example.org');
	type('#first-name', 'Ada');
	type('#last-name', 'Lovelace');
	forward();
}

afterEach(() => {
	for (const node of planted.splice(0)) node.remove();
	// the root a case below moved, back where every other case in this file assumes it.
	document.documentElement.style.fontSize = '';
});

describe('the element in a second document', () => {
	// the premise behind rebuilding all seven sheets rather than re-assigning the ones the shadow root
	// is already holding: they belong to the document they were constructed in and no other will take
	// them (https://developer.mozilla.org/en-US/docs/Web/API/Document/adoptedStyleSheets).
	it('cannot hand a document a sheet constructed in another one', () => {
		const other = otherDocument();
		const sheet = new CSSStyleSheet();
		sheet.replaceSync('div { color: red }');

		expect(() => {
			other.adoptedStyleSheets = [sheet];
		}).toThrow(/not allowed/i);
	});

	// so the callback rebuilds, and what it is rebuilding for is the document sheet: `@property`
	// registrations are collected from the document tree, and a card whose seed has no initial value
	// cannot tell a host's seed from none.
	it('paints in the document it was adopted into', async () => {
		const host = await mount();
		const painted = background(host);
		const other = otherDocument();
		other.body.appendChild(host);
		await settle();

		expect(host.ownerDocument).toBe(other);
		expect(host.shadowRoot?.adoptedStyleSheets).toHaveLength(7);
		expect(background(host)).toBe(painted);
	});
});

// the reflow every host page took, measured. the snippet loads the runtime `async`, so the parser
// builds `<bg-donate-form>` as an unknown inline element with no intrinsic size, lays the page out
// around it, and moves everything below the card down by the card's whole height when the
// definition lands. the reservation is the host page's own rule because nothing this script does can
// come early enough — it has to run to inject anything, and running is the upgrade.
//
// this is the browser pool's question and no other pool's: what is compared is a used box against a
// declared minimum, in the one state the element does not exist in yet.
describe('the box a host page holds before the element upgrades', () => {
	// the real tag rather than a per-case one: `:not(:defined)` is a claim about this document's
	// registry, and every case above registers under a suffixed tag precisely so this one is never
	// defined here. the assertion below states that outright rather than trusting it.
	function waiting(children: readonly HTMLElement[] = []): HTMLElement {
		const style = document.createElement('style');
		style.textContent = PRE_UPGRADE_RESERVATION_CSS;
		document.head.appendChild(style);
		planted.push(style);

		const host = document.createElement(DONATE_FORM_TAG);
		host.setAttribute('form', CONFIG.formId);
		for (const child of children) host.appendChild(child);
		document.body.appendChild(host);
		planted.push(host);
		return host;
	}

	/** the number both ends of the reservation are written from, as the engine resolves a length. */
	const RESERVE = parseFloat(RESERVED_MIN_HEIGHT);

	/**
	 * an element mid-boot: upgraded, with the configuration read still in flight.
	 *
	 * the one state the element's own floor is spent in, and it cannot be reached through `mount`
	 * above — that helper waits for the card.
	 */
	async function loading(children: readonly HTMLElement[] = []): Promise<HTMLElement> {
		const tag = `${DONATE_FORM_TAG}-${(tags += 1)}`;
		defineDonateForm(
			{
				loadConfig: () => new Promise(() => {}),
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
		host.setAttribute('form', CONFIG.formId);
		for (const child of children) host.appendChild(child);
		document.body.appendChild(host);
		planted.push(host);
		await settle();
		return host;
	}

	// the common case, and the one the README calls optional for a reason: nearly every host pastes
	// the snippet and fills no slot, so the reservation has to hold a box with nothing in it.
	//
	// the box is measured against the element mid-boot rather than against the finished card. the
	// two rules are one continuous floor — the host's stops applying the moment the element is
	// defined and the element's own loading card takes over the same number — and it is the join
	// that has to be seamless, not the card that lands after it.
	it('holds the same box with no loading content in it at all', async () => {
		const empty = waiting();
		const upgraded = await loading();

		expect(customElements.get(DONATE_FORM_TAG)).toBeUndefined();
		expect(getComputedStyle(empty).display).toBe(getComputedStyle(upgraded).display);
		expect(empty.getBoundingClientRect().height).toBe(RESERVE);
		expect(upgraded.getBoundingClientRect().height).toBe(RESERVE);
	});

	// and the documented `loading` slot, which renders before the upgrade as ordinary light DOM: a
	// placeholder shorter than the card must not shrink the box back below the reserve.
	it('holds it against loading content shorter than the card', async () => {
		const line = document.createElement('p');
		line.textContent = 'Loading the donation form…';
		line.setAttribute('slot', 'loading');
		const filled = waiting([line]);
		const short = document.createElement('p');
		short.textContent = 'Loading the donation form…';
		short.setAttribute('slot', 'loading');
		const upgraded = await loading([short]);

		expect(filled.getBoundingClientRect().height).toBe(RESERVE);
		expect(upgraded.getBoundingClientRect().height).toBe(RESERVE);
	});

	// a page that knows its form's first step (the deployment's own donor page) hands that height to
	// the element, and both ends of the floor stand at it rather than at the fixed reserve, so the
	// page's box, the undefined element and the wait are one height.
	it('holds the height a host page supplies through `--donate-reserve` instead', async () => {
		const SUPPLIED = '447.5px';
		const empty = waiting();
		empty.style.setProperty(RESERVE_PROPERTY, SUPPLIED);
		const upgraded = await loading();
		upgraded.style.setProperty(RESERVE_PROPERTY, SUPPLIED);

		expect(empty.getBoundingClientRect().height).toBe(parseFloat(SUPPLIED));
		expect(upgraded.getBoundingClientRect().height).toBe(parseFloat(SUPPLIED));
	});

	// and the release, which is the other half of the same rule. the reserve is one form's first step
	// and it is the host page's to keep until the element has something real to draw; held past that
	// it is a floor under every shorter step.
	it('lets the card size to its own content once there is a card', async () => {
		const upgraded = await mount();

		expect(getComputedStyle(upgraded).minHeight).toBe('0px');
		expect(upgraded.getBoundingClientRect().height).toBeLessThan(RESERVE);
	});

	// the hosted donor page draws no amount before the element mounts, so the reserve is the first
	// step of the form a deployment starts with (`NEW_FORM` in packages/app/src/lib/forms/new-form.ts):
	// one currency, five suggestions and Other, one-time and monthly, a way to give besides card,
	// no cause to pick.
	describe('the first step of a default deployment', () => {
		const DEFAULT: FormConfig = {
			...CONFIG,
			currencies: [
				{
					...CONFIG.currencies[0],
					suggestedAmountsMinor: [2500, 5000, 10_000, 25_000, 50_000]
				}
			],
			paymentMethods: ['card', 'ach', 'apple_pay', 'google_pay', 'paypal'],
			providers: [
				{ name: 'stripe', publishableKey: 'pk_live_x' },
				{ name: 'paypal', publishableKey: 'live_client_id' }
			]
		};

		async function opened(viewport: number, width: number, config: FormConfig = DEFAULT) {
			const held = [window.innerWidth, window.innerHeight] as const;
			await page.viewport(viewport, 900);
			onTestFinished(() => page.viewport(held[0], held[1]));
			const empty = waiting();
			const card = await mount(config);
			card.style.inlineSize = `${width}px`;
			// measured once faces have loaded and a frame has laid out after the width change, so a
			// late font's metrics are in the card's height rather than a frame behind it.
			await document.fonts.ready;
			await new Promise(requestAnimationFrame);
			await new Promise(requestAnimationFrame);
			return {
				reserve: empty.getBoundingClientRect().height,
				card: card.getBoundingClientRect().height
			};
		}

		// on a 1440px viewport the card is 480px wide, its six tiles in two rows of three, at the
		// wider inset.
		it('is what the reserve holds, to the pixel, on a 1440px viewport', async () => {
			const { reserve, card } = await opened(1440, 480);

			expect(reserve - card).toBeGreaterThanOrEqual(0);
			expect(reserve - card).toBeLessThan(1);
		});

		// on a 375px viewport it is 335px wide at the narrower inset, and gives the difference back
		// once as it mounts: the page comes up, never down.
		it('stands inside the reserve on a 375px viewport', async () => {
			const { reserve, card } = await opened(375, 335);

			expect(reserve).toBeGreaterThanOrEqual(card);
		});

		// the comparisons above hold whatever unit the reserve is written in, which is the reason for
		// this one: a host running `html { font-size: 62.5% }` is where a font-relative reserve and the
		// card part company, because the card's scale is clamped (./styles/tokens.css) and stops
		// following the root long before the reserve would.
		it('holds that card on a host whose root is 10px', async () => {
			document.documentElement.style.fontSize = '10px';
			const { reserve, card } = await opened(375, 335);

			expect(reserve).toBeGreaterThanOrEqual(card);
		});
	});
});

/**
 * red hat text, the face the deployment's donor pages set the card in, put in this document and set
 * on its body for the cases under `describe`: the words the reckoning measures (./embed/face.ts)
 * are measured in it, and a card in the runner's own default face would hold them to another face.
 * the files are packages/operator's, which serves them to those pages.
 */
function inThePagesFace(): void {
	const faces: FontFace[] = [];
	beforeAll(async () => {
		// a literal file path, which is what the dev server rewrites to a URL it serves; the other
		// weights are that file's neighbours.
		const folder = new URL(
			'../../operator/src/styles/fonts/RedHatText-Regular.woff2',
			import.meta.url
		);
		for (const [file, weight] of [
			['Regular', '400'],
			['Medium', '500'],
			['SemiBold', '600'],
			['Bold', '700']
		] as const) {
			const source = `url(${new URL(`RedHatText-${file}.woff2`, folder).href})`;
			faces.push(await new FontFace(FACE, source, { weight }).load());
		}
		for (const face of faces) document.fonts.add(face);
		document.body.style.fontFamily = `'${FACE}'`;
	});
	afterAll(() => {
		for (const face of faces) document.fonts.delete(face);
		document.body.style.fontFamily = '';
	});
}

const FACE = 'Red Hat Text';

// the face's own advances, which the reckoning adds up into the widths of a caption's and the
// trigger's words.
describe('the face the reckoning measures words in', () => {
	inThePagesFace();

	it.each([400, 500] as const)(
		'advances every character the tables hold as drawn, at %i',
		(weight) => {
			const context = document.createElement('canvas').getContext('2d');
			if (context === null) throw new Error('no 2d context');
			context.font = `${weight} ${FACE_SIZE}px '${FACE}'`;

			const drawn = [...MEASURED].map((char) => `${char} ${context.measureText(char).width}`);
			expect(drawn).toEqual([...MEASURED].map((char) => `${char} ${textWidth(char, weight)}`));
		}
	);

	it.each([400, 500] as const)('kerns every pair the face kerns as drawn, at %i', (weight) => {
		const context = document.createElement('canvas').getContext('2d');
		if (context === null) throw new Error('no 2d context');
		context.font = `${weight} ${FACE_SIZE}px '${FACE}'`;
		const width = (text: string) => context.measureText(text).width;

		const drawn = new Map<string, number>();
		for (const first of MEASURED.trimStart()) {
			for (const second of MEASURED.trimStart()) {
				const by = width(first + second) - width(first) - width(second);
				if (by !== 0) drawn.set(first + second, by);
			}
		}
		expect(drawn).toEqual(kernedPairs(weight));
		expect(textWidth('Keeps the pantry', weight)).toBe(width('Keeps the pantry'));
	});

	it('draws the trigger’s words as wide as the reckoning takes them', async () => {
		const host = await mount({ ...CONFIG, paymentMethods: ['card', 'paypal', 'venmo'] });
		host.style.inlineSize = '480px';
		await document.fonts.ready;
		await new Promise(requestAnimationFrame);
		const words = shadow(host).querySelector('.ds-avatar-trigger-text') as HTMLElement;

		expect(words.textContent).toBe(TRIGGER_LABEL);
		expect(getComputedStyle(words).fontSize).toBe(`${FACE_SIZE}px`);
		expect(words.getBoundingClientRect().width).toBeCloseTo(TRIGGER_LABEL_WIDTH, 0);
	});
});

// `firstStepHeight` (./embed/reservation.ts) reckons the first step from the served config and the
// page's choices, before anything mounts; this mounts the element for the shapes the deployment's
// donor pages take. it holds the reckoning to the card it drew, at the card widths those pages give
// it, in the face they set it in.
describe('the first step’s height, reckoned before it mounts', () => {
	inThePagesFace();
	const PRICED = CONFIG.currencies[0];
	const presets = (count: number) =>
		[
			2500, 5000, 10_000, 25_000, 50_000, 75_000, 100_000, 150_000, 200_000, 250_000, 300_000,
			400_000
		].slice(0, count);
	const PROGRAM: FormConfig['program'] = {
		mode: 'choice',
		options: [
			{ id: 'prg_coats', name: 'Coats' },
			{ id: 'prg_pantry', name: 'Pantry' }
		]
	};
	const SHAPES: readonly {
		readonly name: string;
		readonly config: FormConfig;
		/** the page's own attributes on the element: `open-tribute`, `open-monthly`. */
		readonly opens?: readonly ('open-tribute' | 'open-monthly')[];
	}[] = [
		{
			// the seeded campaign pages: four suggestions, both cadences, a second way to pay.
			name: 'four presets, monthly, card and PayPal',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(4) }],
				paymentMethods: ['card', 'paypal']
			}
		},
		{
			name: 'four presets, a goal over them',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(4) }],
				goal: { goalMinor: 500_000, raisedMinor: 125_000 }
			}
		},
		{
			name: 'three presets, one-time, card alone',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(3) }],
				frequencies: ['one_time']
			}
		},
		{
			name: 'one preset, card alone',
			config: { ...CONFIG, currencies: [{ ...PRICED, suggestedAmountsMinor: presets(1) }] }
		},
		{
			name: 'five presets, a program to pick, every rail',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(5) }],
				paymentMethods: ['card', 'ach', 'paypal', 'venmo', 'daf'],
				program: PROGRAM
			}
		},
		{
			// a campaign page whose dedication switch is on.
			name: 'four presets, the dedication opened by the page',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(4) }],
				paymentMethods: ['card', 'paypal']
			},
			opens: ['open-tribute']
		},
		{
			name: 'three presets, opened on monthly and dedicated',
			config: { ...CONFIG, currencies: [{ ...PRICED, suggestedAmountsMinor: presets(3) }] },
			opens: ['open-monthly', 'open-tribute']
		},
		{
			// the page's words under two of the figures, short enough to stand on one line.
			name: 'four presets, two of them captioned',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(4) }],
				amountLabels: { '5000': 'A meal', '25000': 'A coat' }
			}
		},
		{
			name: 'twelve presets, dollars and euros, yearly too',
			config: {
				...CONFIG,
				currencies: [
					{ ...PRICED, suggestedAmountsMinor: presets(12) },
					{ ...PRICED, code: 'EUR', suggestedAmountsMinor: presets(6) }
				],
				frequencies: ['one_time', 'monthly', 'yearly'],
				paymentMethods: ['card', 'paypal', 'venmo']
			}
		},
		{
			// three cadences wrap to two lines of the track on a narrow card.
			name: 'five presets, three cadences, every rail',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(5) }],
				frequencies: ['one_time', 'monthly', 'yearly'],
				paymentMethods: ['card', 'ach', 'paypal', 'venmo', 'daf']
			}
		},
		{
			name: 'five presets, one-time, every rail',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(5) }],
				frequencies: ['one_time'],
				paymentMethods: ['card', 'ach', 'paypal', 'venmo', 'daf']
			}
		},
		{
			// the form opens on the coin's own box, with no tiles.
			name: 'five presets, crypto listed first',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(5) }],
				paymentMethods: ['crypto', 'card', 'paypal'],
				coins: [
					{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false }
				]
			}
		},
		{
			// a repeating gift is money, so the tiles are back.
			name: 'five presets, crypto listed first, opened on monthly',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(5) }],
				paymentMethods: ['crypto', 'card', 'paypal'],
				coins: [
					{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false }
				]
			},
			opens: ['open-monthly']
		},
		{
			// the page's words under three of the figures, long enough to wrap at every width here.
			name: 'five presets, captions that wrap',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(5) }],
				paymentMethods: ['card', 'paypal'],
				amountLabels: {
					'2500': 'Feeds a family of four for a week',
					'10000': 'A winter coat and boots for a child',
					'50000': 'Keeps the pantry open a whole day'
				}
			}
		},
		{
			// one caption to a row, each with a word wider than its tile on a phone, so no taller tile
			// beside it hides a line the reckoning misses.
			name: 'four presets, captions with a word wider than the tile',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(4) }],
				amountLabels: { '5000': 'Free transportation', '25000': 'Neighborhood rides' }
			}
		},
		{
			// one caption to a row again, each with a word that breaks after its hyphen on a phone.
			name: 'four presets, captions with a hyphenated word',
			config: {
				...CONFIG,
				currencies: [{ ...PRICED, suggestedAmountsMinor: presets(4) }],
				amountLabels: { '5000': 'Self-defense class', '25000': 'One-on-one tutoring' }
			}
		}
	];
	// donor page widths span the breaks for the trigger and cadences. the trigger's break depends on
	// the number of marks. the wider inset starts at 416px (./styles/layout.css).
	const CARDS = [270, 295, 320, 335, 340, 360, 380, 413, 416, 440, 480, 560];
	const CASES = SHAPES.flatMap((shape) => CARDS.map((card) => ({ ...shape, card })));

	/** the shape mounted on a card `card` px wide, settled, and its height beside the reckoning's. */
	async function measured(
		{ config, opens = [] }: (typeof SHAPES)[number],
		card: number
	): Promise<{ readonly drawn: number; readonly reckoned: number }> {
		const host = await mount(config, { ports: { estimate: async () => null } });
		host.style.inlineSize = `${card}px`;
		// each one starts the form over, as the page's own markup would have started it.
		for (const name of opens) host.setAttribute(name, '');
		await settle();
		await document.fonts.ready;
		await new Promise(requestAnimationFrame);
		await new Promise(requestAnimationFrame);
		return {
			drawn: host.getBoundingClientRect().height,
			reckoned: firstStepHeight(
				config,
				{
					openMonthly: opens.includes('open-monthly')
				},
				card
			)
		};
	}

	it.each(CASES)('agrees with the $name card at $card px to the pixel', async (shape) => {
		const { drawn, reckoned } = await measured(shape, shape.card);

		// read off the same sheets the card is drawn with and the face it is set in, so held to the
		// pixel: a sheet change the reckoning does not follow shows here first.
		expect(Math.abs(reckoned - drawn), `reckoned ${reckoned}, drawn ${drawn}`).toBeLessThan(1);
	});

	// narrower than any donor page card, so even the words alone wrap, and under 258px the gift
	// buttons stack.
	it.each(
		SHAPES.filter(({ name }) => name.endsWith('every rail')).flatMap((shape) =>
			[240, 257, 258].map((card) => ({ ...shape, card }))
		)
	)('agrees with the $name card at $card px, its trigger’s words on two lines', async (shape) => {
		const { drawn, reckoned } = await measured(shape, shape.card);

		expect(Math.abs(reckoned - drawn), `reckoned ${reckoned}, drawn ${drawn}`).toBeLessThan(1);
	});
});

// `body` is a public part (custom-elements.json), and its one column shrinking under its content
// (`.card-body` in ./styles/layout.css) is the floor that holds the step to the card's width when a
// line on it cannot wrap. a host may pad it, which is what the part is named for; this holds the
// floor under that rule.
describe('the interior a host may pad', () => {
	it('holds the review step to a 375px card under a host’s inset, over a line that cannot wrap', async () => {
		const host = await mount(CONFIG);
		host.style.inlineSize = '375px';
		const style = document.createElement('style');
		style.textContent = `${host.localName}::part(body) { padding: 4px; }`;
		document.head.appendChild(style);
		onTestFinished(() => style.remove());
		const root = shadow(host);
		review(root);
		await settle();
		// the review step slides in from the side (`screen-enter` in ./styles/motion.css).
		await Promise.all(root.getAnimations().map((running) => running.finished));
		const body = root.querySelector<HTMLElement>('[part~="body"]');
		const step = root.querySelector<HTMLElement>('.step:not([hidden])');
		const submit = step?.querySelector<HTMLElement>('[part~="submit"]');
		if (body === null || step === null || !submit) throw new Error('no review step');
		// planted: every line the step draws wraps, and the column has to hold against one that does not.
		const line = document.createElement('p');
		line.textContent = 'christopher.wainwright@northumberlandcountycouncil.org.uk';
		line.style.whiteSpace = 'nowrap';
		submit.before(line);
		const inside =
			body.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(body).paddingRight);

		expect(getComputedStyle(body).paddingInlineStart).toBe('4px');
		expect(step.getBoundingClientRect().right).toBeLessThanOrEqual(inside);
		expect(submit.getBoundingClientRect().right).toBeLessThanOrEqual(inside);
		expect(line.scrollWidth).toBeGreaterThan(line.clientWidth);
	});
});

// the cause chooser on the amount step uses zag's select
// machine (@zag-js/select through @zag-js/vanilla) rather than the platform's `<select>`, so what the
// platform used to guarantee is asserted here: a pick reaches the flow, the keyboard is the listbox
// pattern's, and the list escapes whatever box the card is standing in.
describe('the closed choices on the amount step', () => {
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

	/** the words the closed box is showing, as a sighted donor reads them. */
	function showing(box: HTMLElement): string {
		return box.innerText.trim();
	}

	/** the open list's row carrying `words`, once it is on screen. */
	function row(root: ShadowRoot, words: string): Promise<HTMLElement> {
		return vi.waitFor(() => {
			const found = Array.from(root.querySelectorAll<HTMLElement>('[role="option"]')).find(
				(option) => option.innerText.trim() === words
			);
			if (found === undefined || !found.checkVisibility()) throw new Error(`no row reads ${words}`);
			return found;
		});
	}

	// the row is hidden by its `hidden` attribute alone, which the sheet's own `display` on the row
	// must not outrank.
	it('takes the cause’s row out of the layout while the page’s chooser holds the cause', async () => {
		const host = await mount(CHOICE);
		const row = shadow(host).querySelector<HTMLElement>('.field-row.program');
		expect(row?.checkVisibility()).toBe(true);

		host.setAttribute('program', 'prg_school');
		await settle();

		expect(row?.checkVisibility()).toBe(false);
		expect(row?.getBoundingClientRect().height).toBe(0);
	});

	it('credits the gift to the cause a donor picks from the open list', async () => {
		const host = await mount(CHOICE);
		const root = shadow(host);
		const box = root.querySelector<HTMLElement>('#program');
		if (box === null) throw new Error('no program box');

		await userEvent.click(box);
		await userEvent.click(await row(root, 'Schools'));

		await vi.waitFor(() => expect(showing(box)).toBe('Schools'));
		review(root);
		expect(root.querySelector('.gift-detail.program .program-name')?.textContent).toBe('Schools');
	});

	it('takes the listbox keyboard: typeahead, Enter to choose, the caret back on the box', async () => {
		const host = await mount(CHOICE);
		const root = shadow(host);
		const box = root.querySelector<HTMLElement>('#program');
		if (box === null) throw new Error('no program box');

		box.focus();
		await userEvent.keyboard('{ArrowDown}');
		await vi.waitFor(() => expect(box.getAttribute('aria-expanded')).toBe('true'));
		await userEvent.keyboard('s');
		await vi.waitFor(() =>
			expect(
				(root.activeElement as HTMLElement | null)?.getAttribute('aria-activedescendant')
			).toBe('program-option-prg_school')
		);
		await userEvent.keyboard('{Enter}');

		await vi.waitFor(() => expect(box.getAttribute('aria-expanded')).toBe('false'));
		expect(showing(box)).toBe('Schools');
		expect(root.activeElement).toBe(box);
	});

	it('keeps an overlong paste editable until the trimmed note fits the gift', async () => {
		const root = shadow(await mount());
		const open = root.getElementById('add-note') as HTMLButtonElement;
		open.click();
		const note = root.getElementById('note') as HTMLTextAreaElement;
		const save = root.getElementById('gift-save') as HTMLButtonElement;
		const error = root.getElementById('note-problem') as HTMLElement;
		const pasted = ` ${'a'.repeat(2001)}`;
		await userEvent.fill(note, pasted);
		expect(note.value).toBe(pasted);
		await userEvent.click(save);
		expect(root.activeElement).toBe(note);
		expect(note.value).toBe(pasted);
		await expect.element(error).toBeVisible();
		expect(error.textContent).toBe('at most 2,000 characters');

		const corrected = pasted.slice(0, -1);
		await userEvent.fill(note, corrected);
		await expect.element(error).not.toBeVisible();
		await userEvent.click(save);
		expect(root.activeElement).toBe(open);
		expect(open.textContent).toBe('Note added');
		open.click();
		expect(note.value.trim()).toBe(corrected.trim());
	});

	it('lets the donor open the public page without consenting or losing the note', async () => {
		const root = shadow(await mount());
		root.getElementById('add-note')?.click();
		const note = root.getElementById('note') as HTMLTextAreaElement;
		await userEvent.fill(note, 'For the gala');
		const link = root.querySelector<HTMLAnchorElement>('a[href="https://donate.example/"]');
		if (!link) throw new Error('missing public donation link');
		expect(link.target).toBe('_blank');
		expect(link.relList.contains('noopener')).toBe(true);
		let allowed = false;
		root.addEventListener(
			'click',
			(event) => {
				allowed = !event.defaultPrevented;
				event.preventDefault();
			},
			{ once: true }
		);
		await userEvent.click(link);
		expect(allowed).toBe(true);
		expect((root.getElementById('note-public') as HTMLInputElement).checked).toBe(false);
		expect(note.value).toBe('For the gala');
		expect(note.checkVisibility()).toBe(true);
	});

	it('keeps outgoing edits through the exit, then clears them without erasing a reopened draft', async () => {
		const root = shadow(await mount(CONFIG));
		const open = root.getElementById('add-note') as HTMLButtonElement;
		open.click();
		const note = root.getElementById('note') as HTMLTextAreaElement;
		const panel = root.querySelector('[role="dialog"]') as HTMLElement;
		await settle();
		await Promise.all(panel.getAnimations().map((motion) => motion.finished));
		await userEvent.fill(note, 'For the gala');
		root.getElementById('gift-save')?.click();
		expect(root.activeElement).toBe(open);
		expect(note.value).toBe('For the gala');
		await vi.waitFor(() => expect(note.value).toBe(''));
		open.click();
		await userEvent.fill(note, 'Unsaved edit');
		await settle();
		root.getElementById('gift-back')?.click();
		expect(note.value).toBe('Unsaved edit');
		open.click();
		expect(note.value).toBe('For the gala');
		await Promise.all(panel.getAnimations().map((motion) => motion.finished));
		expect(note.value).toBe('For the gala');
	});

	it('opens a preset dedication without interrupting a donor typing in another form', async () => {
		const first = shadow(await mount());
		first.getElementById('add-note')?.click();
		const note = first.getElementById('note') as HTMLTextAreaElement;
		await userEvent.fill(note, 'Thank');
		const second = await mount();
		second.style.marginBlockStart = '200vh';
		const before = window.scrollY;
		second.setAttribute('open-tribute', '');
		await settle();
		await expect.element(shadow(second).getElementById('tribute-honoree')).toBeVisible();
		expect(window.scrollY).toBe(before);
		await userEvent.keyboard(' you');
		expect(note.value).toBe('Thank you');
	});

	it('saves only the names and address that fit the dedication fields', async () => {
		const root = shadow(await mount());
		const open = root.getElementById('add-tribute') as HTMLButtonElement;
		open.click();
		root.getElementById('notify-recipient')?.click();
		const fields = [
			['honoree', 'A'.repeat(200)],
			['notify-name', 'B'.repeat(200)],
			['notify-email', `${'c'.repeat(308)}@example.org`]
		] as const;
		for (const [id, value] of fields) {
			const field = root.getElementById(`tribute-${id}`) as HTMLInputElement;
			await userEvent.fill(field, `${value}x`);
		}
		root.getElementById('gift-save')?.click();
		expect(open.textContent).toBe('Gift dedicated');
		open.click();
		for (const [id, value] of fields) {
			await expect.element(root.getElementById(`tribute-${id}`)).toHaveValue(value);
		}
	});

	it('reveals the end of a refused personal message on a short card and reopens at its choices', async () => {
		const host = await mount({
			...CONFIG,
			paymentMethods: ['card', 'ach', 'paypal', 'ira_qcd'],
			currencies: [
				{ ...CONFIG.currencies[0], suggestedAmountsMinor: [2500, 5000, 10000, 25000, 50000] }
			]
		});
		host.style.inlineSize = '335px';
		const root = shadow(host);
		const open = root.getElementById('add-tribute');
		open?.click();
		root.getElementById('notify-recipient')?.click();
		for (const [id, value] of [
			['honoree', 'Margaret'],
			['notify-name', 'James'],
			['notify-email', 'james@example.org']
		] as const) {
			const field = root.getElementById(`tribute-${id}`) as HTMLInputElement;
			field.value = value;
			field.dispatchEvent(new Event('input', { bubbles: true }));
		}
		const message = root.getElementById('tribute-notify-message') as HTMLTextAreaElement;
		await expect.element(message).toHaveAccessibleName('Personal message (optional)');
		await expect.element(message).toHaveAccessibleDescription('0 of 250');
		await userEvent.fill(message, 'a'.repeat(251));
		expect(message.value).toHaveLength(251);
		await settle();
		message.focus();
		root.getElementById('gift-save')?.focus();
		root.getElementById('gift-save')?.click();
		const scroll = root.querySelector<HTMLElement>('.gift-body');
		if (!scroll) throw new Error('missing drawer');
		expect(root.activeElement).toBe(root.getElementById('tribute-notify-message'));
		expect(scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop).toBeLessThanOrEqual(1);
		await expect.element(message).toHaveAccessibleName('Personal message (optional)');
		await expect.element(message).toHaveAccessibleDescription('at most 250 characters 251 of 250');
		await userEvent.fill(message, 'a'.repeat(250));
		await expect.element(message).toHaveAccessibleDescription('250 of 250');
		root.getElementById('gift-back')?.click();
		open?.click();
		await settle();
		expect(scroll.scrollTop).toBe(0);
	});

	it.each([
		{ width: '480px', first: 'gift-back', last: 'gift-save' },
		{ width: '375px', first: 'gift-save', last: 'gift-back' }
	])(
		'keeps focus in the dedication drawer and follows its actions at $width',
		async ({ width, first, last }) => {
			const host = await mount(CHOICE);
			host.style.inlineSize = width;
			const root = shadow(host);
			const opener = root.getElementById('add-tribute');
			if (!opener) throw new Error('no dedication button');
			opener.click();
			expect(root.activeElement).toBe(root.getElementById('tribute-honoree'));
			const close = root.querySelector<HTMLButtonElement>('[aria-label="Close"]');
			root.getElementById(first)?.focus();
			await userEvent.keyboard('{Tab}');
			expect(root.activeElement).toBe(root.getElementById(last));
			await userEvent.keyboard('{Tab}');
			expect(root.activeElement).toBe(close);
			await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
			expect(root.activeElement).toBe(root.getElementById(last));
			await userEvent.keyboard('{Escape}');
			expect(root.activeElement).toBe(opener);
			expect(opener.textContent).toBe('Dedicate this gift');
		}
	);

	it('names each box for what it asks rather than for the option it rests on', async () => {
		const host = await mount(CHOICE);
		const root = shadow(host);
		const named = (id: string) =>
			root.getElementById(root.getElementById(id)?.getAttribute('aria-labelledby') ?? '')
				?.textContent ?? '';

		expect(named('program')).toBe('Program');
	});

	it('keeps a kind the donor chose through a trip to the next step and back', async () => {
		const host = await mount(CHOICE);
		const root = shadow(host);
		root.getElementById('add-tribute')?.click();
		const box = root.querySelector<HTMLInputElement>('[name="tribute-kind"]:checked');
		if (box === null) throw new Error('no selected dedication type');
		await expect.element(box).toHaveAccessibleName('In honor of');
		const honoree = root.querySelector<HTMLInputElement>('#tribute-honoree');
		if (honoree === null) throw new Error('no honoree box');
		honoree.value = 'Margaret Chen';
		honoree.dispatchEvent(new Event('input', { bubbles: true }));

		box.focus();
		await userEvent.keyboard('{ArrowRight}');
		root.getElementById('gift-save')?.click();
		root.querySelector<HTMLElement>('[part~="amount-option"] input')?.click();
		root
			.querySelector<HTMLElement>('.step:not([hidden]) [part~="action"]:not([part~="submit"])')
			?.click();
		await expect.element(root.getElementById('email')).toBeVisible();
		root.querySelector<HTMLElement>('.step:not([hidden]) .step-dot')?.click();
		await expect.element(root.getElementById('add-tribute')).toBeVisible();

		root.getElementById('add-tribute')?.click();
		const selected = root.querySelector<HTMLInputElement>('[name="tribute-kind"]:checked');
		if (!selected) throw new Error('dedication type lost');
		await expect.element(selected).toHaveAccessibleName('In memory of');
		expect(honoree.value).toBe('Margaret Chen');
	});

	/**
	 * the element standing in a host's box that clips and stacks: `overflow: hidden` a little taller
	 * than the box's own row, a `transform` (which makes it the containing block of anything fixed
	 * inside it), and a sibling on a stacking context of its own laid over the space under it.
	 */
	async function clipped(
		offsetTop: string
	): Promise<{ root: ShadowRoot; box: HTMLElement; frame: HTMLElement; cover: HTMLElement }> {
		const frame = document.createElement('div');
		frame.style.cssText = `position: relative; margin-block-start: ${offsetTop}; overflow: hidden; transform: translateZ(0); block-size: 360px; inline-size: 400px;`;
		document.body.appendChild(frame);
		planted.push(frame);
		const host = await mount(CHOICE);
		frame.appendChild(host);
		await settle();
		const cover = document.createElement('div');
		cover.style.cssText = 'position: fixed; inset: 0; z-index: 2147483647;';
		const root = shadow(host);
		const box = root.querySelector<HTMLElement>('#program');
		if (box === null) throw new Error('no program box');
		// the frame is scrolled so the program box stands at its bottom edge, which is where a list
		// opening in flow or inside the frame would be cut.
		frame.scrollTop = box.offsetTop - 300;
		document.body.appendChild(cover);
		planted.push(cover);
		return { root, box, frame, cover };
	}

	/** the open list's surface, once zag has placed it. */
	function placedList(root: ShadowRoot): Promise<HTMLElement> {
		return vi.waitFor(() => {
			const list = root.querySelector<HTMLElement>('[part~="select-list"]');
			if (list === null || !list.checkVisibility()) throw new Error('the list is not open');
			const positioner = list.parentElement;
			if (positioner?.style.getPropertyValue('--y') === '')
				throw new Error('the list is not placed');
			return list;
		});
	}

	it('floats the open list over a host box that clips, transforms and stacks above it', async () => {
		const { root, box, frame } = await clipped('0px');
		box.focus();
		await userEvent.keyboard('{ArrowDown}');
		const list = await placedList(root);
		const last = Array.from(list.querySelectorAll<HTMLElement>('[role="option"]')).at(-1);
		if (last === undefined) throw new Error('no rows');
		const at = last.getBoundingClientRect();
		const x = at.left + at.width / 2;
		const y = at.top + at.height / 2;

		expect(at.bottom).toBeGreaterThan(frame.getBoundingClientRect().bottom);
		expect(root.elementFromPoint(x, y)?.closest('[role="option"]')).toBe(last);
		expect(list.parentElement?.matches(':popover-open')).toBe(true);
	});

	it('opens the list under the box where there is room, and over it where there is not', async () => {
		const room = await clipped('0px');
		const under = room.box.getBoundingClientRect();
		// the box scrolled to the top of the frame, far from the viewport's bottom edge.
		room.frame.scrollTop = room.box.offsetTop;
		room.box.focus();
		await userEvent.keyboard('{ArrowDown}');
		const below = (await placedList(room.root)).getBoundingClientRect();
		expect(below.top).toBeGreaterThanOrEqual(room.box.getBoundingClientRect().bottom);
		await vi.waitFor(async () => {
			await userEvent.keyboard('{Escape}');
			expect(room.box.getAttribute('aria-expanded')).toBe('false');
		});
		expect(under.height).toBeGreaterThan(0);

		for (const node of planted.splice(0)) node.remove();
		// the frame pushed down until the box sits a list's height off the viewport's bottom edge.
		const tight = await clipped(`${window.innerHeight - 380}px`);
		tight.box.focus();
		await userEvent.keyboard('{ArrowDown}');
		const above = (await placedList(tight.root)).getBoundingClientRect();
		expect(tight.box.getBoundingClientRect().bottom).toBeGreaterThan(window.innerHeight - 100);
		expect(above.bottom).toBeLessThanOrEqual(tight.box.getBoundingClientRect().top);
	});

	// the frame's `transform` is the containing block a `position: fixed` list would be placed in, and
	// zag's `--x` is measured against the viewport — so a list placed in the frame would stand off to
	// the side by the frame's own offset. the frame is pushed right for that offset to show, and
	// narrowed so the box still ends inside the viewport: a box running off it has its list shifted
	// back on screen, which is zag keeping it readable rather than misplacing it.
	it('lines the open list up with the box’s left edge and width under a transformed host', async () => {
		const { root, box, frame } = await clipped('0px');
		frame.style.marginInlineStart = '48px';
		frame.style.inlineSize = '340px';
		frame.scrollTop = box.offsetTop;
		box.focus();
		await userEvent.keyboard('{ArrowDown}');
		const list = (await placedList(root)).getBoundingClientRect();
		const at = box.getBoundingClientRect();

		expect(at.left).toBeGreaterThan(48);
		expect(at.right).toBeLessThan(window.innerWidth);
		expect(list.left).toBeCloseTo(at.left, 0);
		expect(list.width).toBeCloseTo(at.width, 0);
	});

	// zag writes `--reference-width` onto a list's positioner only once it has measured the box, and the
	// list is on screen a frame before that. a host's own property of that name, inherited through the
	// shadow root, would size every frame the list stands unmeasured in. it is planted wider than any
	// screen, so the case reads the same whatever viewport this pool is given.
	const WIDE = '100000px';
	const opening = {
		'the open list of causes': async () => {
			const host = await mount(CHOICE);
			const root = shadow(host);
			const box = root.querySelector<HTMLElement>('#program');
			if (box === null) throw new Error('no program box');
			const press = () => {
				box.focus();
				box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
			};
			return { page: host, root, box, press };
		}
	};

	for (const [name, open] of Object.entries(opening)) {
		it(`sizes ${name} by its box and never by a host’s own --reference-width`, async () => {
			const { page, root, box, press } = await open();
			page.style.setProperty('--reference-width', WIDE);
			const list = root.querySelector<HTMLElement>('[part~="select-list"]');
			const positioner = list?.parentElement;
			if (list === null || positioner === null || positioner === undefined)
				throw new Error('no list');
			const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
			const drawn: number[] = [];

			press();
			const unmeasured = () => positioner.style.getPropertyValue('--reference-width') === '';
			for (let frames = 0; frames < 30 && unmeasured(); frames += 1) {
				if (positioner.matches(':popover-open')) drawn.push(list.getBoundingClientRect().width);
				await frame();
			}
			await placedList(root);

			expect(drawn.length).toBeGreaterThan(0);
			for (const width of drawn) expect(width).toBeLessThanOrEqual(window.innerWidth);
			expect(list.getBoundingClientRect().width).toBeCloseTo(box.getBoundingClientRect().width, 0);
		});

		// the positioner's inline style reads `z-index: var(--z-index)` from the first render and
		// `translate3d(var(--x), var(--y), 0)` from the first opening on, and zag writes the three only
		// once it has placed the list. so a list it has not placed yet would take a host's own properties
		// of those names. each is planted at a value no list of ours ever takes.
		it(`stacks and places ${name} by zag and never by a host’s own --z-index, --x or --y`, async () => {
			const { page, root, press } = await open();
			const HOST_Z = '7';
			const HOST_AT = '100000px';
			page.style.setProperty('--z-index', HOST_Z);
			page.style.setProperty('--x', HOST_AT);
			page.style.setProperty('--y', HOST_AT);
			const list = root.querySelector<HTMLElement>('[part~="select-list"]');
			const positioner = list?.parentElement;
			if (list === null || positioner === null || positioner === undefined)
				throw new Error('no list');
			const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
			const drawn: { zIndex: string; transform: string }[] = [];
			const sample = () => {
				const { zIndex, transform } = getComputedStyle(positioner);
				drawn.push({ zIndex, transform });
			};
			const unplaced = () => positioner.style.getPropertyValue('--x') === '';

			sample();
			press();
			for (let frames = 0; frames < 30 && unplaced(); frames += 1) {
				sample();
				await frame();
			}
			await placedList(root);

			for (const { zIndex, transform } of drawn) {
				expect(zIndex).not.toBe(HOST_Z);
				expect(transform).not.toContain('100000');
			}
			const placed = getComputedStyle(positioner);
			const at = new DOMMatrix(placed.transform);
			expect(at.e).toBe(Number.parseFloat(positioner.style.getPropertyValue('--x')));
			expect(at.f).toBe(Number.parseFloat(positioner.style.getPropertyValue('--y')));
			expect(placed.zIndex).toBe(positioner.style.getPropertyValue('--z-index'));
		});
	}

	// a move is a disconnect and a connect, and the removal hides an open popover under the machine.
	// the box must not go on saying its list is open when no list is on screen.
	it('closes the list a move took off the screen', async () => {
		const host = await mount(CHOICE);
		const root = shadow(host);
		const box = root.querySelector<HTMLElement>('#program');
		if (box === null) throw new Error('no program box');
		box.focus();
		await userEvent.keyboard('{ArrowDown}');
		await vi.waitFor(() => expect(box.getAttribute('aria-expanded')).toBe('true'));

		document.body.appendChild(host);

		await vi.waitFor(() => expect(box.getAttribute('aria-expanded')).toBe('false'));
		expect(root.querySelector('#program-positioner')?.matches(':popover-open')).toBe(false);
	});

	// the pair's removal blurs the caret onto the host's page along with hiding the list; the close
	// `reattached` asks for is what hands it back to the box, after the move rather than with it.
	it('hands the caret back to the box once a move has closed its list', async () => {
		const host = await mount(CHOICE);
		const root = shadow(host);
		const box = root.querySelector<HTMLElement>('#program');
		if (box === null) throw new Error('no program box');
		box.focus();
		await userEvent.keyboard('{ArrowDown}');
		await vi.waitFor(() => expect(box.getAttribute('aria-expanded')).toBe('true'));

		document.body.appendChild(host);

		await vi.waitFor(() => expect(root.activeElement).toBe(box));
		expect(document.activeElement).toBe(host);
	});

	// `moveBefore` keeps the popover in the top layer and the caret where it stood, so the card has
	// nothing to close and nothing to hand back. this holds with `connectedMoveCallback` declared or
	// not — the pair it stands in for finds the list still showing too — so it is the move's outcome
	// asserted here, not which callback carried it.
	it('leaves an open list and its caret alone through a move that never disconnects it', async () => {
		const host = await mount(CHOICE);
		const root = shadow(host);
		const box = root.querySelector<HTMLElement>('#program');
		if (box === null) throw new Error('no program box');
		const after = document.createElement('div');
		document.body.appendChild(after);
		planted.push(after);
		box.focus();
		await userEvent.keyboard('{ArrowDown}');
		await vi.waitFor(() => expect(box.getAttribute('aria-expanded')).toBe('true'));
		const caret = root.activeElement;

		document.body.moveBefore(host, null);
		await new Promise((resolve) => requestAnimationFrame(resolve));
		await settle();

		expect(host.nextElementSibling).toBeNull();
		expect(box.getAttribute('aria-expanded')).toBe('true');
		expect(root.querySelector('#program-positioner')?.matches(':popover-open')).toBe(true);
		expect(root.activeElement).toBe(caret);
		await userEvent.keyboard('{Escape}');
		await vi.waitFor(() => expect(root.activeElement).toBe(box));
	});
});

// two embeds on one page share its one caret. a card whose heading is replaced while the caret is
// off it says the new heading, because nothing moves the caret there — but a caret in another card
// is a donor busy with that card, and this one speaking into it is noise over what they are doing.
describe('two cards on one page', () => {
	/** a card booted onto a resume, holding its outcome until the case delivers it. */
	async function resuming(parent?: ParentNode): Promise<{ root: ShadowRoot; settles(): void }> {
		let answer: () => void = () => {};
		const host = await mount(CONFIG, {
			...(parent === undefined ? {} : { parent }),
			resume: { paymentToken: 'pi_1_secret_x' },
			ports: {
				resume: () =>
					new Promise((resolve) => {
						answer = () => resolve({ kind: 'processing' });
					})
			}
		});
		return { root: shadow(host), settles: () => answer() };
	}

	/** what the card's live region is saying, once a first sentence has had its task to wait. */
	async function said(root: ShadowRoot): Promise<string> {
		await settle();
		await settle();
		return root.querySelector('[role="status"]')?.textContent ?? '';
	}

	/** the control a donor on the amount step presses next, which is always on screen there. */
	function onward(root: ShadowRoot): HTMLElement {
		const node = root.querySelector<HTMLElement>(
			'.step:not([hidden]) [part~="action"]:not([part~="submit"])'
		);
		if (node === null) throw new Error('no Continue on screen');
		return node;
	}

	it('says the heading replaced under a caret on the host page', async () => {
		const other = await mount();
		const card = await resuming();
		const outside = document.createElement('button');
		document.body.append(outside);
		planted.push(outside);
		outside.focus();
		card.settles();

		expect(await said(card.root)).toBe('Your gift is on its way.');
		expect(shadow(other).activeElement).toBeNull();
		expect(document.activeElement).toBe(outside);
	});

	it('says nothing of it while the caret is on another card', async () => {
		const other = await mount();
		const card = await resuming();
		onward(shadow(other)).focus();
		card.settles();

		expect(await said(card.root)).toBe('');
		expect(card.root.querySelector('.takeover [part~="heading"]')?.textContent).toBe(
			'Your gift is on its way'
		);
		expect(shadow(other).activeElement).toBe(onward(shadow(other)));
	});

	// the payment provider's fields are the host's own light dom, slotted into the card, so a caret
	// in them sits under the other card's host rather than in its shadow root.
	it('says nothing of it while the caret is in another card’s payment fields', async () => {
		const fields: HTMLElement[] = [];
		let report: (method: PaymentMethod | null) => void = () => {};
		const other = await mount(CONFIG, {
			railed: (onRail) => {
				report = onRail;
			},
			painted: (node) => fields.push(node)
		});
		review(shadow(other));
		report('card');
		const field = document.createElement('input');
		field.setAttribute('aria-label', 'Card number');
		fields[0]?.append(field);
		const card = await resuming();
		field.focus();
		card.settles();

		expect(document.activeElement).toBe(field);
		expect(await said(card.root)).toBe('');
	});

	// a host page built from components of its own can hold an embed inside one, where the page's
	// caret reads as that component rather than as the card.
	it('says nothing of it while the caret is on a card inside the host page’s own component', async () => {
		const wrapper = document.createElement('div');
		document.body.append(wrapper);
		planted.push(wrapper);
		const other = await mount(CONFIG, { parent: wrapper.attachShadow({ mode: 'open' }) });
		const card = await resuming();
		onward(shadow(other)).focus();
		card.settles();

		expect(document.activeElement).toBe(wrapper);
		expect(await said(card.root)).toBe('');
	});

	it('says nothing of it from inside a closed root while the caret is on a card outside', async () => {
		const other = await mount();
		const wrapper = document.createElement('div');
		document.body.append(wrapper);
		planted.push(wrapper);
		const card = await resuming(wrapper.attachShadow({ mode: 'closed' }));
		onward(shadow(other)).focus();
		card.settles();

		expect(await said(card.root)).toBe('');
		expect(shadow(other).activeElement).toBe(onward(shadow(other)));
	});
});

// one takeover replacing another is no screen change, and the wait after Give paints no primary, so
// the press hides the control holding the caret. a real click is what decides where the caret is
// when the patch reads it — happy-dom's `click()` focuses nothing, and there the dom pool has to put
// the caret on the control by hand first.
describe('the caret when one takeover replaces another', () => {
	/** the correction screen, with the charge after Give held so the wait stays on screen. */
	async function atCorrection(parent?: ParentNode): Promise<ShadowRoot> {
		let report: (method: PaymentMethod | null) => void = () => {};
		const host = await mount(CONFIG, {
			...(parent === undefined ? {} : { parent }),
			railed: (onRail) => {
				report = onRail;
			},
			ports: {
				quote: async () => ({ paymentToken: 'pi_1', feeMinor: 150, totalMinor: 2650 }),
				confirm: () => new Promise<never>(() => {})
			}
		});
		const root = shadow(host);
		review(root);
		report('card');
		root.querySelector<HTMLElement>('[part~="submit"]')?.click();
		await settle();
		return root;
	}

	function heading(root: ShadowRoot): HTMLElement {
		const node = root.querySelector<HTMLElement>('.takeover [part~="heading"]');
		if (node === null) throw new Error('no takeover heading');
		return node;
	}

	function give(root: ShadowRoot): HTMLElement {
		const node = root.querySelector<HTMLElement>('.takeover > [part~="action"]');
		if (node === null) throw new Error('no takeover primary');
		return node;
	}

	/** every node the caret lands on inside `root` from here on, in order. */
	function caretMoves(root: ShadowRoot): EventTarget[] {
		const landed: EventTarget[] = [];
		root.addEventListener('focusin', (event) => {
			if (event.target !== null) landed.push(event.target);
		});
		return landed;
	}

	// the premise under the order `update` in ./views.ts reads the caret in: the engine takes the
	// caret off a control the moment it is hidden, so a read after the patch finds it gone.
	it('takes the caret off a control the moment it is hidden', async () => {
		const outer = document.createElement('div');
		document.body.append(outer);
		planted.push(outer);
		const root = outer.attachShadow({ mode: 'open' });
		const control = document.createElement('button');
		control.textContent = 'Give';
		root.append(control);
		await userEvent.click(control);
		expect(root.activeElement).toBe(control);

		control.hidden = true;

		expect(root.activeElement).toBeNull();
	});

	it('lands on the heading after a pointer press on Give, with no focus asked for first', async () => {
		const root = await atCorrection();
		expect(heading(root).textContent).toBe('The total changed');
		const focused = caretMoves(root);
		const press = give(root);

		await userEvent.click(press);

		expect(heading(root).textContent).toBe('Confirming your gift…');
		expect(press.hidden).toBe(true);
		expect(focused).toEqual([press, heading(root)]);
		expect(root.activeElement).toBe(heading(root));
	});

	it('lands on the heading after a pointer press on Give inside a closed shadow root', async () => {
		const outer = document.createElement('div');
		document.body.append(outer);
		planted.push(outer);
		const root = await atCorrection(outer.attachShadow({ mode: 'closed' }));
		const focused = caretMoves(root);
		const press = give(root);
		// no locator reaches into a closed root, so the pointer goes where Give is drawn instead.
		const drawn = press.getBoundingClientRect();
		const around = outer.getBoundingClientRect();

		await userEvent.click(outer, {
			position: {
				x: drawn.left - around.left + drawn.width / 2,
				y: drawn.top - around.top + drawn.height / 2
			}
		});

		expect(heading(root).textContent).toBe('Confirming your gift…');
		expect(focused).toEqual([press, heading(root)]);
		expect(root.activeElement).toBe(heading(root));
		expect(document.activeElement).toBe(outer);
	});
});

// eight digits and their separators are wider than a third of a phone's card at the tile's own size.
it('keeps every suggested amount inside its tile, however many digits it has', async () => {
	const [own] = CONFIG.currencies;
	const host = await mount({
		...CONFIG,
		currencies: [
			{
				...own,
				code: 'VND',
				decimals: 0,
				suggestedAmountsMinor: [650_000, 1_300_000, 2_600_000, 6_500_000, 13_000_000]
			}
		],
		minAmountMinor: 26_000,
		maxAmountMinor: 260_000_000
	});
	host.style.fontFamily = 'monospace';
	host.style.inlineSize = '355px';
	window.dispatchEvent(new Event('resize'));
	await new Promise(requestAnimationFrame);
	await new Promise(requestAnimationFrame);

	const tiles = [...shadow(host).querySelectorAll<HTMLElement>('[part~="amount-option"]')];
	expect(tiles).toHaveLength(6);
	for (const tile of tiles) {
		const box = tile.getBoundingClientRect();
		const words = (tile.querySelector('input + *') as HTMLElement).getBoundingClientRect();
		expect(words.left, tile.textContent ?? '').toBeGreaterThanOrEqual(box.left);
		expect(words.right, tile.textContent ?? '').toBeLessThanOrEqual(box.right);
	}
});

// arrow keys check a radio as they move onto it, so the other tile is chosen by a keyboard donor
// passing through the group as much as by one deciding on it. the box opens either way, but only a
// pointer press on the tile is a donor reaching for the box: a caret pulled out of the group by an
// arrow is a change of context on input (https://www.w3.org/WAI/WCAG22/Understanding/on-input).
describe('the other tile by keyboard and by pointer', () => {
	function tiles(root: ShadowRoot): HTMLInputElement[] {
		return [...root.querySelectorAll<HTMLInputElement>('[part~="amount-option"] input')];
	}

	function entry(root: ShadowRoot): HTMLInputElement {
		const node = root.querySelector<HTMLInputElement>('#amount-entry');
		if (node === null) throw new Error('no free entry');
		return node;
	}

	/** Continue pressed: a withdrawn amount keeps the donor on the step with the refusal shown. */
	function refusesTheAmount(root: ShadowRoot): void {
		root
			.querySelector<HTMLElement>('.step:not([hidden]) [part~="action"]:not([part~="submit"])')
			?.click();
		expect(root.querySelector<HTMLElement>('#amount-problem')?.hidden).toBe(false);
	}

	it('leaves the caret on the other tile when an arrow moves onto it from the last preset', async () => {
		const root = shadow(await mount());
		const [, last, other] = tiles(root);
		await userEvent.click(last as HTMLInputElement);
		await userEvent.keyboard('{ArrowRight}');
		await settle();

		expect(other?.checked).toBe(true);
		expect(root.activeElement).toBe(other);
		expect(root.querySelector<HTMLElement>('[part~="amount-input"]')?.hidden).toBe(false);
		expect(entry(root).value).toBe('');
		refusesTheAmount(root);
	});

	it('leaves the caret on the other tile when an arrow wraps onto it from the first preset', async () => {
		const root = shadow(await mount());
		const [first, , other] = tiles(root);
		await userEvent.click(first as HTMLInputElement);
		await userEvent.keyboard('{ArrowLeft}');
		await settle();

		expect(other?.checked).toBe(true);
		expect(root.activeElement).toBe(other);
		expect(root.querySelector<HTMLElement>('[part~="amount-input"]')?.hidden).toBe(false);
		expect(entry(root).value).toBe('');
		refusesTheAmount(root);
	});

	it('puts the caret in the free entry on a pointer press on the other tile', async () => {
		const root = shadow(await mount());
		const [, , other] = tiles(root);
		await userEvent.click(other as HTMLInputElement);
		await settle();

		expect(other?.checked).toBe(true);
		expect(root.activeElement).toBe(entry(root));
		expect(entry(root).value).toBe('');
		refusesTheAmount(root);
	});

	// a press on the tile while it is already chosen chooses nothing, so it fires no `change` to
	// spend the pointer on — and the arrow that later comes back onto the tile is still a keyboard.
	it('leaves the caret on the other tile when arrowed back onto after a press that chose nothing', async () => {
		const root = shadow(await mount());
		const [, , other] = tiles(root);
		await userEvent.click(other as HTMLInputElement);
		await userEvent.click(other as HTMLInputElement);
		(other as HTMLInputElement).focus();
		await userEvent.keyboard('{ArrowLeft}');
		await userEvent.keyboard('{ArrowRight}');
		await settle();

		expect(other?.checked).toBe(true);
		expect(root.activeElement).toBe(other);
	});
});

// a name and a description, computed by the accname rules from the label, its subtree and the ARIA
// references (`toHaveAccessibleName`, https://vitest.dev/api/browser/assertions). here rather than
// in the dom pool because this pool is the one where those matchers run.
describe('the consent to show the note, as a screen reader reads it', () => {
	it('names the box by its words alone and describes it by the hint alone', async () => {
		const root = shadow(await mount());
		root.getElementById('add-note')?.click();
		const box = root.querySelector<HTMLInputElement>('#note-public');
		if (box === null) throw new Error('the note opened no consent box');

		await expect
			.element(box)
			.toHaveAccessibleName('Show my note publicly, including on the donation page');
		await expect.element(box).not.toHaveAccessibleDescription();
		box.click();
		await expect
			.element(box)
			.toHaveAccessibleDescription(
				'It shows with your first name and last initial, like “Maya R.”'
			);
	});

	it('ticks the box on a press between it and its words', async () => {
		const root = shadow(await mount());
		root.getElementById('add-note')?.click();
		const box = root.getElementById('note-public') as HTMLInputElement;
		const words = root.querySelector('label[for="note-public"]');
		const panel = root.querySelector('[role="dialog"]');
		if (!words?.firstChild || !panel) throw new Error('the note opened no consent box');
		await settle();
		await Promise.all(panel.getAnimations().map((motion) => motion.finished));
		const text = document.createRange();
		text.selectNodeContents(words.firstChild);
		const edge = box.getBoundingClientRect();
		const between = (edge.right + text.getBoundingClientRect().left) / 2;
		expect(between).toBeGreaterThan(edge.right);
		const pressed = root.elementFromPoint(between, edge.top + edge.height / 2);
		(pressed as HTMLElement).click();
		expect(box.checked).toBe(true);
	});

	it('keeps that name and says Anonymous in the description while it is ticked, focus kept', async () => {
		const root = shadow(await mount());
		root.getElementById('add-note')?.click();
		const box = root.querySelector<HTMLInputElement>('#note-public');
		if (box === null) throw new Error('the note opened no consent box');
		box.click();
		const anonymous = root.querySelector<HTMLInputElement>('#note-anonymous');
		if (anonymous === null) throw new Error('ticking the first box drew no Anonymous box');
		await expect
			.element(anonymous.closest<HTMLElement>('[role="group"]'))
			.toHaveAccessibleName('Show my note publicly, including on the donation page');
		await userEvent.click(anonymous);
		await settle();

		expect(anonymous.checked).toBe(true);
		expect(root.activeElement).toBe(anonymous);
		await expect
			.element(box)
			.toHaveAccessibleName('Show my note publicly, including on the donation page');
		await expect.element(box).toHaveAccessibleDescription('It appears as Anonymous.');

		await userEvent.click(anonymous);
		await settle();

		expect(anonymous.checked).toBe(false);
		expect(root.activeElement).toBe(anonymous);
		await expect
			.element(box)
			.toHaveAccessibleDescription(
				'It shows with your first name and last initial, like “Maya R.”'
			);
	});
});

// the brand scale is radix's custom-palette generator (./styles/radix-scale.ts) run on the seed the
// host computes, or on the config's colour where the page sets none, written as the registry's
// accent variables on the card's root before first paint and again when either moves. read as painted
// bytes on both sides, so the hex block and the display-p3 block are each held to the generator's
// output for whichever one this screen takes.
describe('the brand scale the element generates', () => {
	/** the scale this screen should paint for a seed, by registry name. */
	function expected(seed: string): Record<string, string> {
		const scale = generateBrandScale(seed);
		if (scale === null) throw new Error(`${seed} is a seed the generator reads`);
		const steps = matchMedia('(color-gamut: p3)').matches ? scale.stepsWideGamut : scale.steps;
		return Object.fromEntries(
			BRAND_TOKENS.map((token, i) => [token, i < 12 ? (steps[i] as string) : scale.contrast])
		);
	}

	/**
	 * a colour, or a variable resolved inside the card's root, as the sRGB bytes a canvas paints it
	 * in. inside the root, because that is the node the registry's variables are declared on.
	 */
	function bytes(host: HTMLElement, colour: string): number[] {
		const probe = document.createElement('div');
		probe.style.color = colour.startsWith('--') ? `var(${colour})` : colour;
		const root = host.shadowRoot?.querySelector('[data-theme]');
		if (root === null || root === undefined) throw new Error('the card carries no registry theme');
		root.appendChild(probe);
		const used = getComputedStyle(probe).color;
		probe.remove();
		const surface = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
		surface.fillStyle = used;
		surface.fillRect(0, 0, 1, 1);
		return Array.from(surface.getImageData(0, 0, 1, 1).data.slice(0, 3));
	}

	/** every accent variable the sheet writes, held to the scale, and the roles that alias them. */
	function paints(host: HTMLElement, scale: Record<string, string>): void {
		for (const [token, value] of Object.entries(scale)) {
			expect(bytes(host, token), token).toEqual(bytes(host, value));
		}
		// the registry's roles are declared on the same node and follow by substitution
		expect(bytes(host, '--primary')).toEqual(bytes(host, scale['--accent-9'] as string));
		expect(bytes(host, '--primary-fg')).toEqual(bytes(host, scale['--accent-contrast'] as string));
		expect(bytes(host, '--ring')).toEqual(bytes(host, scale['--accent-8'] as string));
		expect(bytes(host, '--_p')).toEqual(bytes(host, scale['--accent-9'] as string));
	}

	function seedAbove(seed: string): void {
		document.body.style.setProperty('--donate-primary', seed);
		onTestFinished(() => {
			document.body.style.removeProperty('--donate-primary');
		});
	}

	// unseeded, the sheet writes nothing and the card is the registry's default theme, which is the
	// generator's own output for the registry's seed (./styles/radix-scale.spec.ts), in sRGB.
	it('paints the registry’s default theme for a card nobody seeded', async () => {
		const host = await mount();
		const scale = generateBrandScale(UNSEEDED);
		if (scale === null) throw new Error('the registered default is a seed the generator reads');

		const brand = shadow(host).adoptedStyleSheets.at(-1);
		expect([...(brand?.cssRules ?? [])].map((rule) => rule.constructor.name)).toEqual([
			'CSSKeyframesRule'
		]);
		paints(
			host,
			Object.fromEntries(
				BRAND_TOKENS.map((token, i) => [
					token,
					i < 12 ? (scale.steps[i] as string) : scale.contrast
				])
			)
		);
	});

	it.each([
		['purple', '#8e4ec6'],
		['red', '#e5484d'],
		['yellow', '#ffe629'],
		['a display-p3 neon', 'color(display-p3 0 1 0)']
	])('paints the generated scale for %s', async (_name, seed) => {
		seedAbove(seed);
		const host = await mount();

		paints(host, expected(seed));
	});

	it('paints the config’s colour on a page that sets none', async () => {
		const host = await mount({ ...CONFIG, brandColour: '#8e4ec6' });

		paints(host, expected('#8e4ec6'));
	});

	it('paints the page’s colour over the config’s, and the config’s once the page drops it', async () => {
		seedAbove('#e5484d');
		const host = await mount({ ...CONFIG, brandColour: '#8e4ec6' });
		paints(host, expected('#e5484d'));

		document.body.style.removeProperty('--donate-primary');
		const own = expected('#8e4ec6');
		await vi.waitFor(() => {
			expect(bytes(host, '--accent-8')).toEqual(bytes(host, own['--accent-8'] as string));
		});
		paints(host, own);
	});

	it('follows a seed the host changes after mount', async () => {
		const host = await mount();
		host.style.setProperty('--donate-primary', '#e5484d');
		const scale = expected('#e5484d');
		// set from a transition the change starts (./styles/brand.ts), which reports a frame or more on
		await vi.waitFor(() => {
			expect(bytes(host, '--accent-8')).toEqual(bytes(host, scale['--accent-8'] as string));
		});

		paints(host, scale);
	});

	// a closed <dialog>, a hidden tab panel: nothing under `display: none` starts a transition, so the
	// change itself reports nothing, and the card has to look again when it is drawn again.
	it('follows a seed the host changed while the card was not rendered', async () => {
		const panel = document.createElement('div');
		document.body.appendChild(panel);
		planted.push(panel);
		const host = await mount(CONFIG, { parent: panel });
		panel.hidden = true;
		panel.style.setProperty('--donate-primary', '#e5484d');
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

		panel.hidden = false;
		const scale = expected('#e5484d');
		await vi.waitFor(() => {
			expect(bytes(host, '--accent-8')).toEqual(bytes(host, scale['--accent-8'] as string));
		});
		paints(host, scale);
	});

	// a closed <details> and a `content-visibility: hidden` box render nothing of what is under them
	// without being `display: none` themselves, so each is its own way for a change to go unreported.
	it.each([
		[
			'a closed <details>',
			() => document.createElement('details'),
			(box: HTMLElement) => box.removeAttribute('open'),
			(box: HTMLElement) => box.setAttribute('open', '')
		],
		[
			'a content-visibility: hidden box',
			() => document.createElement('div'),
			(box: HTMLElement) => box.style.setProperty('content-visibility', 'hidden'),
			(box: HTMLElement) => box.style.removeProperty('content-visibility')
		]
	])('follows a seed the host changed under %s', async (_name, make, hide, show) => {
		const box = make();
		document.body.appendChild(box);
		planted.push(box);
		show(box);
		const host = await mount(CONFIG, { parent: box });
		hide(box);
		box.style.setProperty('--donate-primary', '#e5484d');
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

		show(box);
		const scale = expected('#e5484d');
		await vi.waitFor(() => {
			expect(bytes(host, '--accent-8')).toEqual(bytes(host, scale['--accent-8'] as string));
		});
		paints(host, scale);
	});

	it('paints each card its own scale when two on one page have different seeds', async () => {
		const boxWithSeed = (seed: string): HTMLElement => {
			const box = document.createElement('div');
			box.style.setProperty('--donate-primary', seed);
			document.body.appendChild(box);
			planted.push(box);
			return box;
		};
		const red = boxWithSeed('#e5484d');
		const purple = boxWithSeed('#8e4ec6');
		const first = await mount(CONFIG, { parent: red });
		const second = await mount(CONFIG, { parent: purple });

		const redScale = expected('#e5484d');
		const purpleScale = expected('#8e4ec6');
		expect(redScale['--accent-8']).not.toEqual(purpleScale['--accent-8']);
		paints(first, redScale);
		paints(second, purpleScale);

		// and a seed moved on one leaves the other's alone
		red.style.setProperty('--donate-primary', '#ffe629');
		const yellowScale = expected('#ffe629');
		await vi.waitFor(() => {
			expect(bytes(first, '--accent-8')).toEqual(bytes(first, yellowScale['--accent-8'] as string));
		});
		expect(bytes(second, '--accent-8')).toEqual(bytes(second, purpleScale['--accent-8'] as string));
	});

	// nothing reports a seed that moves off the document, so the repaint is the reconnect's.
	it('paints the seed that moved while the element was detached once it is connected again', async () => {
		const host = await mount();
		host.remove();
		host.style.setProperty('--donate-primary', '#e5484d');
		await settle();
		document.body.appendChild(host);

		const scale = expected('#e5484d');
		await vi.waitFor(() => {
			expect(bytes(host, '--accent-8')).toEqual(bytes(host, scale['--accent-8'] as string));
		});
		paints(host, scale);
	});

	// the watch's transition runs over `--_dur-spin`, the one duration reduced motion leaves above
	// zero (./styles/brand.ts), so the repaint must survive a visitor who asked for none.
	it('follows a seed the host changes after mount under prefers-reduced-motion: reduce', async () => {
		const session = cdp();
		await session.send('Emulation.setEmulatedMedia', {
			features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
		});
		onTestFinished(async () => {
			await session.send('Emulation.setEmulatedMedia', {
				features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }]
			});
		});
		expect(matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true);
		const host = await mount();
		// the watch's own first animationstart arrives a frame after the mount and would repaint
		// whatever seed stands then, so the change waits until that has passed.
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		const red = expected('#e5484d');
		expect(bytes(host, '--accent-8')).not.toEqual(bytes(host, red['--accent-8'] as string));
		host.style.setProperty('--donate-primary', '#e5484d');

		await vi.waitFor(() => {
			expect(bytes(host, '--accent-8')).toEqual(bytes(host, red['--accent-8'] as string));
		});
		paints(host, red);
	});

	// the sheets are rebuilt for the document the element lands in: the brand one is generated from
	// the seed that document gives, and constructed in that document's realm.
	it('regenerates the brand sheet from the seed of the document it is moved into', async () => {
		const host = await mount();
		const before = bytes(host, '--accent-8');
		const other = otherDocument();
		other.body.style.setProperty('--donate-primary', '#8e4ec6');
		other.body.appendChild(host);
		await settle();

		const sheets = shadow(host).adoptedStyleSheets;
		expect(sheets).toHaveLength(7);
		expect(sheets[6]).toBeInstanceOf(
			(other.defaultView as Window & typeof globalThis).CSSStyleSheet
		);
		const scale = expected('#8e4ec6');
		expect(bytes(host, scale['--accent-8'] as string)).not.toEqual(before);
		paints(host, scale);
	});

	// light only (./styles/tokens.css): the registry's dark blocks are copied but reached through a
	// `.dark` ancestor of a `[data-theme]` node, and a selector in a shadow sheet matches nothing in
	// the host page around it, so a dark host page gets the light card, seeded or not.
	it.each([
		{ name: 'unseeded', seed: undefined },
		{ name: 'seeded', seed: '#0f766e' }
	])('draws the same $name card under a dark host page', async ({ seed }) => {
		if (seed !== undefined) seedAbove(seed);
		const host = await mount();
		const card = host.shadowRoot?.querySelector<HTMLElement>('[data-theme]');
		if (card === null || card === undefined) throw new Error('the card carries no registry theme');
		const names = [
			...BRAND_TOKENS,
			...Array.from({ length: 12 }, (_, i) => `--gray-${i + 1}`),
			'--primary',
			'--ring'
		];
		const drawn = () => ({
			variables: names.map((name) => bytes(host, name)),
			card: [getComputedStyle(card).color, getComputedStyle(card).backgroundColor],
			scheme: getComputedStyle(card).colorScheme
		});
		const light = drawn();

		const session = cdp();
		await session.send('Emulation.setEmulatedMedia', {
			features: [{ name: 'prefers-color-scheme', value: 'dark' }]
		});
		document.documentElement.classList.add('dark');
		document.body.classList.add('dark');
		onTestFinished(async () => {
			document.documentElement.classList.remove('dark');
			document.body.classList.remove('dark');
			await session.send('Emulation.setEmulatedMedia', {
				features: [{ name: 'prefers-color-scheme', value: 'light' }]
			});
		});
		expect(matchMedia('(prefers-color-scheme: dark)').matches).toBe(true);

		expect(drawn()).toEqual(light);
		expect(light.scheme).toBe('light');

		// the read is live: the registry's dark block does apply once the `.dark` is on the card's own
		// node, which is the one place the host page cannot put it.
		card.classList.add('dark');
		expect(drawn()).not.toEqual(light);
		expect(getComputedStyle(card).colorScheme).toBe('dark');
		card.classList.remove('dark');
	});

	// the generator reads what an engine hands back for a registered colour, and a cie lab seed comes
	// back as lab(); the sheet approximates its scale in relative colour (./styles/brand.ts), whose
	// step 9 is the seed, so the card still carries the host's colour and not the default accent.
	it('approximates the scale for a seed the generator does not read', async () => {
		seedAbove('lab(50% 40 30)');
		const host = await mount();

		expect(bytes(host, '--accent-9')).toEqual(bytes(host, 'lab(50% 40 30)'));
		expect(bytes(host, '--primary')).toEqual(bytes(host, 'lab(50% 40 30)'));
	});

	/** the largest channel gap between two colours' sRGB bytes. */
	function gap(a: number[], b: number[]): number {
		return Math.max(...a.map((value, i) => Math.abs(value - (b[i] as number))));
	}

	function luma([r, g, b]: number[]): number {
		return (0.2126 * (r as number) + 0.7152 * (g as number) + 0.0722 * (b as number)) / 255;
	}

	// the approximation is a table of radix's mean steps, so each seed is held to the generator's own
	// scale for the same colour in sRGB, within the spread between radix's hues (the pale yellow is
	// the widest, and gets the ink and the darkest step checked on their side instead).
	describe.each([
		{ seed: 'lab(50% 40 30)', tolerance: 20 },
		{ seed: 'lab(30% 20 -50)', tolerance: 20 },
		{ seed: 'lch(60% 50 200)', tolerance: 20 }
	])('for the seed $seed', ({ seed, tolerance }) => {
		it('draws every step and the ink within reach of the generator’s scale for that colour', async () => {
			seedAbove(seed);
			const host = await mount();
			const [r, g, b] = bytes(host, seed);
			const hex = `#${[r, g, b].map((v) => (v as number).toString(16).padStart(2, '0')).join('')}`;
			const scale = generateBrandScale(hex);
			if (scale === null) throw new Error(`${hex} is a seed the generator reads`);

			for (const [i, step] of scale.steps.entries()) {
				expect(
					gap(bytes(host, `--accent-${i + 1}`), bytes(host, step)),
					`--accent-${i + 1}`
				).toBeLessThanOrEqual(tolerance);
			}
			expect(bytes(host, '--accent-contrast'), '--accent-contrast').toEqual(
				bytes(host, scale.contrast)
			);
			// the pressed step reads darker than the fill it presses
			expect(luma(bytes(host, '--accent-10'))).toBeLessThan(luma(bytes(host, '--accent-9')));
		});
	});

	it('inks a pale seed dark, as the generator does for the same yellow', async () => {
		seedAbove('lab(85% 10 70)');
		const host = await mount();
		const [r, g, b] = bytes(host, 'lab(85% 10 70)');
		const hex = `#${[r, g, b].map((v) => (v as number).toString(16).padStart(2, '0')).join('')}`;
		const scale = generateBrandScale(hex);
		if (scale === null) throw new Error(`${hex} is a seed the generator reads`);

		expect(luma(bytes(host, scale.contrast))).toBeLessThan(0.3);
		expect(luma(bytes(host, '--accent-contrast'))).toBeLessThan(0.3);
		expect(luma(bytes(host, '--accent-12'))).toBeLessThan(0.3);
		expect(luma(bytes(host, '--accent-1'))).toBeGreaterThan(0.9);
	});
});

describe('the first step’s pill, Continue and drawer', () => {
	/** a deployment taking its currency and stock, on a surface that saves a pledge. */
	const WITH_STOCK: FormConfig = { ...CONFIG, paymentMethods: ['card', 'ach', 'stock'] };
	const PLEDGES: Partial<CheckoutPorts> = {
		pledges: {
			id: () => 'pledge-1',
			save: async () => ({ paymentToken: 'pledge-1', feeMinor: 0, totalMinor: 0 }),
			told: async () => {}
		}
	};
	const pillOf = (root: ShadowRoot) => {
		const node = root.querySelector<HTMLElement>('.amount-head > .unit-pill');
		if (node === null) throw new Error('no unit pill');
		return node;
	};
	const panelOf = (root: ShadowRoot) => {
		for (const node of root.querySelectorAll('*')) {
			if (node.shadowRoot?.querySelector('[role="dialog"]') != null) return node.shadowRoot;
		}
		throw new Error('no unit panel');
	};
	/** a deployment taking its currency and a coin, on a surface that can price the coin. */
	const WITH_CRYPTO: FormConfig = {
		...CONFIG,
		paymentMethods: ['card', 'crypto'],
		coins: [
			{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'Bitcoin', memoRequired: false }
		]
	};
	const PRICED: Partial<CheckoutPorts> = { ...PLEDGES, estimate: async () => 48_210 };
	/** two frames, which is when the panel's machine moves the caret after a pick. */
	const frames = () =>
		new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

	/** a press on the drawer's row for `method`, which puts its coins or tickers in the pill's list. */
	const pickRail = async (root: ShadowRoot, method: string) => {
		const row = root.querySelector<HTMLElement>(`.ds-option-row[data-method="${method}"]`);
		if (row === null) throw new Error(`no ${method} row`);
		row.click();
		await frames();
	};

	// the panel's machine puts the caret back in its own box a frame after a pick; the panel is no
	// longer shown by then, so the caret stays where the card put it.
	it('leaves the caret on the pill after a pick', async () => {
		const root = shadow(await mount(WITH_CRYPTO, { ports: PRICED }));
		await pickRail(root, 'crypto');
		await userEvent.click(pillOf(root));
		await frames();
		const btc = panelOf(root).querySelector<HTMLElement>('[role="option"][data-value="coin:btc"]');
		if (btc === null) throw new Error('no bitcoin row');

		await userEvent.click(btc);
		await frames();

		expect(pillOf(root).getAttribute('aria-label')).toBe('Crypto: BTC');
		expect(root.activeElement).toBe(pillOf(root));
		expect(pillOf(root).getAttribute('aria-expanded')).toBe('false');
	});

	// a host page may put the form inside a closed shadow root of its own. a press there reaches a
	// listener on the document with a path that stops at that root's host, short of the panel.
	it('keeps the panel open on a press in its box and picks a row, inside a closed shadow root', async () => {
		const outer = document.createElement('div');
		document.body.appendChild(outer);
		planted.push(outer);
		const closedRoot = outer.attachShadow({ mode: 'closed' });
		const root = shadow(await mount(WITH_CRYPTO, { ports: PRICED, parent: closedRoot }));
		await pickRail(root, 'crypto');
		// a locator cannot reach into a closed root, so the press is a real one at the node's centre,
		// aimed through the page's root element, and the engine's hit test finds the node.
		const press = async (node: HTMLElement) => {
			const at = node.getBoundingClientRect();
			const origin = document.documentElement.getBoundingClientRect();
			await page.elementLocator(document.documentElement).click({
				position: {
					x: at.left + at.width / 2 - origin.left,
					y: at.top + at.height / 2 - origin.top
				}
			});
			await frames();
		};
		const dialog = () => {
			const node = panelOf(root).querySelector<HTMLElement>('[role="dialog"]');
			if (node === null) throw new Error('no unit panel dialog');
			return node;
		};

		await press(pillOf(root));
		expect(dialog().matches(':popover-open')).toBe(true);
		const box = panelOf(root).querySelector<HTMLElement>('input');
		if (box === null) throw new Error('no search box');
		await press(box);

		expect(dialog().matches(':popover-open')).toBe(true);
		expect(pillOf(root).getAttribute('aria-expanded')).toBe('true');

		const btc = panelOf(root).querySelector<HTMLElement>('[role="option"][data-value="coin:btc"]');
		if (btc === null) throw new Error('no bitcoin row');
		await press(btc);

		expect(pillOf(root).getAttribute('aria-label')).toBe('Crypto: BTC');
		expect(pillOf(root).getAttribute('aria-expanded')).toBe('false');
		expect(dialog().matches(':popover-open')).toBe(false);
	});

	// the panel's host is the line's last child, after the pill (`howMuchLine` in ./views.ts), and
	// takes no box there (`:host` in ./styles/units.css): the shut panel draws nothing and the open
	// one stands in the top layer, so neither is a flex item that would take the line's end.
	for (const [width, height] of [
		[1440, 900],
		[375, 812]
	] as const) {
		it(`keeps the pill at the How much line’s end at ${width}px, the panel shut and open`, async () => {
			await page.viewport(width, height);
			// vitest's own default viewport, which every other case in this file runs at.
			onTestFinished(() => page.viewport(414, 896));
			const root = shadow(await mount(WITH_CRYPTO, { ports: PRICED }));
			await pickRail(root, 'crypto');
			const line = root.querySelector('.amount-head') as HTMLElement;
			const dialog = panelOf(root).querySelector('[role="dialog"]') as HTMLElement;
			const ends = () =>
				[line.getBoundingClientRect().right, pillOf(root).getBoundingClientRect().right].map(
					Math.round
				);

			expect(document.documentElement.clientWidth).toBe(width);
			expect(line.lastElementChild?.shadowRoot).toBe(panelOf(root));
			const [lineEnd, pillEnd] = ends();
			expect(pillEnd).toBe(lineEnd);

			await userEvent.click(pillOf(root));
			await frames();

			expect(dialog.matches(':popover-open')).toBe(true);
			expect(ends()).toEqual([lineEnd, lineEnd]);
		});
	}

	it('keeps the chosen payment method inside Continue on a narrow card', async () => {
		const host = await mount({ ...CONFIG, paymentMethods: ['card', 'daf'] });
		host.style.inlineSize = '320px';
		const root = shadow(host);
		const button = root.querySelector('.next > [part~="action"]') as HTMLElement;
		expect(button.textContent).toBe('Continue with card');

		await pickRail(root, 'daf');
		await document.fonts.ready;
		expect(button.textContent).toBe('Continue with donor-advised fund');
		const words = document.createRange();
		words.selectNodeContents(button.querySelector('.action-label') as HTMLElement);
		const text = words.getBoundingClientRect();
		const box = button.getBoundingClientRect();
		expect(text.width).toBeGreaterThan(0);
		expect(text.left).toBeGreaterThanOrEqual(box.left);
		expect(text.right).toBeLessThanOrEqual(box.right);
		expect(text.top).toBeGreaterThanOrEqual(box.top);
		expect(text.bottom).toBeLessThanOrEqual(box.bottom);
	});

	// the 44px a coarse pointer is given (`--ds-hit-target` in ./registry/styles/variables.css) is an
	// area overflowing the trigger's box rather than the box (./styles/seams.css), and it reaches up
	// into the gap over the trigger and no further, so a press at Continue's foot is Continue's.
	it('grows the trigger’s hit area to 44px without reaching Continue', async () => {
		const root = shadow(await mount(WITH_STOCK, { ports: PLEDGES }));
		const button = root.querySelector('.next > [part~="action"]') as HTMLElement;
		const trigger = root.querySelector('.ds-avatar-trigger') as HTMLElement;
		trigger.style.setProperty('--ds-hit-target', '44px');
		const box = button.getBoundingClientRect();
		const drawn = trigger.getBoundingClientRect();
		const area = getComputedStyle(trigger, '::after');
		const top = drawn.top + Number.parseFloat(area.top);
		const bottom = drawn.bottom - Number.parseFloat(area.bottom);
		const x = drawn.left + 8;

		expect(bottom - top).toBeCloseTo(44, 0);
		expect(top).toBeGreaterThanOrEqual(box.bottom);
		expect(root.elementFromPoint(x, box.bottom - 1)?.closest('[part~="action"]')).toBe(button);
		expect(root.elementFromPoint(x, top + 1)?.closest('.ds-avatar-trigger')).toBe(trigger);
		expect(root.elementFromPoint(x, bottom - 1)?.closest('.ds-avatar-trigger')).toBe(trigger);
	});

	// the trigger follows the card's own width, the card being its nearest query container
	// (./registry/styles/avatar-trigger-css.css): the 1440 frames' 480px card keeps it at the start,
	// and a card under 400px inside spans and centres it.
	for (const [width, centred] of [
		[1440, false],
		[375, true]
	] as const) {
		it(`${centred ? 'centres' : 'starts'} the trigger under Continue at ${width}px`, async () => {
			await page.viewport(width, 812);
			onTestFinished(() => page.viewport(414, 896));
			const root = shadow(await mount(WITH_STOCK, { ports: PLEDGES }));
			const step = (root.querySelector('.step') as HTMLElement).getBoundingClientRect();
			const trigger = root.querySelector('.ds-avatar-trigger') as HTMLElement;
			const words = (
				trigger.querySelector('.ds-avatar-trigger-text') as HTMLElement
			).getBoundingClientRect();

			expect(Math.round(trigger.getBoundingClientRect().left)).toBe(Math.round(step.left));
			if (centred) {
				expect(Math.round(trigger.getBoundingClientRect().width)).toBe(Math.round(step.width));
				expect(words.left - step.left).toBeGreaterThan(0);
			} else {
				expect(Math.round(words.left)).toBe(Math.round(step.left));
			}
		});
	}

	// the sheet is the card's and never the page's: its scrim is the card's box, clipped to its corners
	// by the card, and the sheet comes to rest on the card's bottom edge once its rise from below that
	// edge (the registry's popup motion, ./registry/styles/bottom-sheet-css.css) has run.
	it('opens the drawer over the card alone, its sheet on the card’s bottom edge', async () => {
		const root = shadow(await mount(WITH_STOCK, { ports: PLEDGES }));
		await userEvent.click(root.querySelector('.ds-avatar-trigger') as HTMLElement);
		await frames();
		const layer = root.querySelector('.ds-bottom-sheet-layer') as HTMLElement;
		await Promise.all(layer.getAnimations({ subtree: true }).map((motion) => motion.finished));
		const card = (root.querySelector('[part~="card"]') as HTMLElement).getBoundingClientRect();
		const scrim = (
			root.querySelector('.ds-bottom-sheet-scrim') as HTMLElement
		).getBoundingClientRect();
		const panel = (root.querySelector('.ds-bottom-sheet') as HTMLElement).getBoundingClientRect();

		expect([scrim.left, scrim.top, scrim.right, scrim.bottom].map(Math.round)).toEqual(
			[card.left + 1, card.top + 1, card.right - 1, card.bottom - 1].map(Math.round)
		);
		expect(Math.round(panel.bottom)).toBe(Math.round(card.bottom - 1));
		expect(panel.top).toBeGreaterThanOrEqual(card.top);
	});

	it('shows bank and the Tesla stock example in drawer order without a count', async () => {
		const root = shadow(await mount(WITH_STOCK, { ports: PLEDGES }));
		const trigger = root.querySelector('.ds-avatar-trigger') as HTMLElement;
		const marks = trigger.querySelectorAll('.method-mark');
		expect(trigger.querySelector('.ds-avatar-more')).toBeNull();
		expect(marks).toHaveLength(2);
		expect(marks[0]?.isEqualNode(root.querySelector('[data-method="ach"] svg.method-mark'))).toBe(
			true
		);
		const stock = marks[1] as HTMLImageElement;
		expect(stock.localName).toBe('img');
		expect(stock.alt).toBe('');
		expect(stock.src).toBe(tesla);
		expect(stock.src).toMatch(/^data:image\//);
		await stock.decode();
		expect(stock.naturalWidth).toBeGreaterThan(0);
		expect(root.querySelector<HTMLImageElement>('[data-method="stock"] img')?.src).toBe(stock.src);
	});

	const fourAlternatives: FormConfig = {
		...CONFIG,
		paymentMethods: ['card', 'ach', 'daf', 'stock', 'ira_qcd']
	};

	it('centres the payment marks inside padded, bordered, overlapping circles', async () => {
		const root = shadow(await mount(fourAlternatives, { ports: PLEDGES }));
		for (const image of root.querySelectorAll<HTMLImageElement>('.ds-avatar-trigger img')) {
			await image.decode();
		}
		const discs = root.querySelectorAll('.ds-avatar-trigger .ds-avatar');
		expect(discs).toHaveLength(4);
		let previous: { edge: number; ink: number } | undefined;
		for (const disc of discs) {
			const style = getComputedStyle(disc);
			const box = disc.getBoundingClientRect();
			const mark = (disc.querySelector('.method-mark') as Element).getBoundingClientRect();
			expect(box.width).toBeCloseTo(20, 1);
			expect(box.height).toBe(box.width);
			const radius = style.borderRadius;
			expect(parseFloat(radius)).toBeGreaterThanOrEqual(radius.endsWith('%') ? 50 : box.width / 2);
			expect(style.borderWidth).toBe('1px');
			expect(mark.height).toBeGreaterThan(0);
			expect(mark.width).toBeGreaterThan(0);
			expect(mark.left - box.left).toBeGreaterThanOrEqual(3);
			expect(mark.top - box.top).toBeGreaterThanOrEqual(3);
			expect(mark.left - box.left).toBeCloseTo(box.right - mark.right, 1);
			expect(mark.top - box.top).toBeCloseTo(box.bottom - mark.bottom, 1);
			if (previous) {
				expect(box.left).toBeLessThan(previous.edge);
				expect(box.left - previous.ink).toBeGreaterThanOrEqual(1);
			}
			previous = { edge: box.right, ink: mark.right };
		}
	});

	it('ends a longer stack in a count circle clear of the third mark', async () => {
		const methods: readonly PaymentMethod[] = [...fourAlternatives.paymentMethods, 'crypto'];
		const root = shadow(
			await mount({ ...WITH_CRYPTO, paymentMethods: methods }, { ports: PRICED })
		);
		for (const image of root.querySelectorAll<HTMLImageElement>('.ds-avatar-trigger img')) {
			await image.decode();
		}
		const discs = root.querySelectorAll('.ds-avatar-trigger .ds-avatar');
		expect(discs).toHaveLength(4);
		const [third, count] = [discs[2], discs[3]] as [HTMLElement, HTMLElement];
		const ink = (third.querySelector('.method-mark') as Element).getBoundingClientRect();
		const box = count.getBoundingClientRect();
		expect(count.textContent).toBe('+2');
		expect(box.width).toBeCloseTo(20, 1);
		expect(box.height).toBe(box.width);
		expect(getComputedStyle(count).borderWidth).toBe('1px');
		expect(box.left).toBeLessThan(third.getBoundingClientRect().right);
		expect(box.left - ink.right).toBeGreaterThanOrEqual(1);
	});

	it('rounds the Chariot artwork itself only in the stack', async () => {
		const root = shadow(await mount(fourAlternatives, { ports: PLEDGES }));
		const row = root.querySelector('[data-method="daf"] img') as HTMLImageElement;
		const images = root.querySelectorAll<HTMLImageElement>('.ds-avatar-trigger img');
		const fund = [...images].find((image) => image.src === row.src);
		if (!fund) throw new Error('no Chariot artwork in the stack');
		await fund.decode();
		const { width, height } = fund.getBoundingClientRect();
		expect(width).toBeGreaterThan(0);
		expect(height).toBe(width);
		const radius = getComputedStyle(fund).borderRadius;
		expect(parseFloat(radius)).toBeGreaterThanOrEqual(radius.endsWith('%') ? 50 : width / 2);
		expect(getComputedStyle(row).borderRadius).toBe('0px');
		for (const image of images) {
			if (image !== fund) expect(getComputedStyle(image).borderRadius).toBe('0px');
		}
	});

	it('shows bare payment icons in the open drawer', async () => {
		const root = shadow(await mount(fourAlternatives, { ports: PLEDGES }));
		await userEvent.click(root.querySelector('.ds-avatar-trigger') as HTMLElement);
		await frames();
		const layer = root.querySelector('.ds-bottom-sheet-layer') as HTMLElement;
		await Promise.all(layer.getAnimations({ subtree: true }).map((motion) => motion.finished));
		const logos = root.querySelectorAll('.ds-option-row-logo');
		expect(logos).toHaveLength(5);
		for (const logo of logos) {
			const mark = logo.querySelector('.method-mark') as Element;
			expect(mark.getBoundingClientRect().height).toBeCloseTo(20, 1);
			for (const node of [logo, mark]) {
				const style = getComputedStyle(node);
				expect(style.borderWidth).toBe('0px');
				expect(style.backgroundColor).toBe('rgba(0, 0, 0, 0)');
				expect(style.boxShadow).toBe('none');
				expect(style.padding).toBe('0px');
			}
		}
	});

	for (const width of [480, 335]) {
		it(`rings a row the keys reach clear of its mark and its tick or cost at ${width}px`, async () => {
			const host = await mount(WITH_STOCK, { ports: PLEDGES });
			host.style.inlineSize = `${width}px`;
			const root = shadow(host);
			(root.querySelector('.ds-avatar-trigger') as HTMLElement).focus();
			await userEvent.keyboard('{Enter}');
			await frames();
			const layer = root.querySelector('.ds-bottom-sheet-layer') as HTMLElement;
			await Promise.all(layer.getAnimations({ subtree: true }).map((motion) => motion.finished));
			const rows = root.querySelectorAll('.ds-option-row:not([aria-disabled="true"])').length;
			const reached: string[] = [];

			for (let step = 0; step < rows + 2 && reached.length < rows; step += 1) {
				await userEvent.keyboard('{Tab}');
				const row = root.activeElement;
				if (!(row instanceof HTMLElement) || !row.matches('.ds-option-row')) continue;
				reached.push(row.dataset.method ?? '');
				const drawn = getComputedStyle(row);
				const box = row.getBoundingClientRect();
				// the ring's inner edge: the row's border box moved out by the outline's offset.
				const offset = Number.parseFloat(drawn.outlineOffset);
				const inner = {
					left: box.left - offset,
					right: box.right + offset,
					top: box.top - offset,
					bottom: box.bottom + offset
				};
				const trailing = [
					...row.querySelectorAll<Element>('.ds-option-row-meta, .ds-option-row-check')
				].filter((node) => !node.hasAttribute('hidden'));
				const mark = (
					row.querySelector('.ds-option-row-logo') as HTMLElement
				).getBoundingClientRect();
				const name = `${row.dataset.method} at ${width}px`;

				expect(drawn.outlineStyle, name).toBe('solid');
				expect(Number.parseFloat(drawn.outlineWidth), name).toBeGreaterThan(0);
				// the whole ring stands inside the row.
				expect(offset, name).toBeLessThanOrEqual(-Number.parseFloat(drawn.outlineWidth));
				expect(mark.left, name).toBeGreaterThanOrEqual(inner.left - 0.01);
				expect(mark.top, name).toBeGreaterThanOrEqual(inner.top - 0.01);
				expect(mark.bottom, name).toBeLessThanOrEqual(inner.bottom + 0.01);
				expect(mark.left - box.left, name).toBeCloseTo(8, 1);
				for (const node of trailing) {
					const end = node.getBoundingClientRect();
					expect(end.right, name).toBeLessThanOrEqual(inner.right + 0.01);
					expect(box.right - end.right, name).toBeCloseTo(8, 1);
				}
				// one ring: the card's own ring shadow is not drawn a second time around the row's.
				expect(drawn.boxShadow, name).toBe('none');
			}

			expect(reached).toHaveLength(rows);
		});
	}

	// a coin gift's review step is the receipt, its fee switch and one Continue (`coinReview` in
	// ./connect.ts): the switch row and the press stand inside the card at both frame widths, and no
	// payment method is drawn between them.
	for (const [width, height] of [
		[1440, 900],
		[375, 812]
	] as const) {
		it(`draws a coin gift’s switch row and Continue inside the card at ${width}px`, async () => {
			await page.viewport(width, height);
			onTestFinished(() => page.viewport(414, 896));
			const root = shadow(await mount(WITH_CRYPTO, { ports: PRICED }));
			await pickRail(root, 'crypto');
			await userEvent.click(pillOf(root));
			await frames();
			await userEvent.click(
				panelOf(root).querySelector<HTMLElement>(
					'[role="option"][data-value="coin:btc"]'
				) as HTMLElement
			);
			await frames();
			await userEvent.fill(root.querySelector('#quantity-entry') as HTMLInputElement, '0.005');
			const forward = () =>
				root
					.querySelector<HTMLElement>('.step:not([hidden]) [part~="action"]:not([part~="submit"])')
					?.click();
			await vi.waitFor(() => {
				forward();
				if (root.querySelector<HTMLElement>('.step-details')?.hidden !== false)
					throw new Error('the coin amount is not priced yet');
			});
			await userEvent.fill(root.querySelector('#email') as HTMLInputElement, 'donor@example.org');
			await userEvent.fill(root.querySelector('#first-name') as HTMLInputElement, 'Ada');
			await userEvent.fill(root.querySelector('#last-name') as HTMLInputElement, 'Lovelace');
			forward();
			await frames();

			const card = (root.querySelector("[part~='card']") as HTMLElement).getBoundingClientRect();
			const row = root.querySelector('.step-give .fee-decision') as HTMLElement;
			const toggle = root.querySelector('.step-give .fee-decision .switch') as HTMLElement;
			const press = root.querySelector('.step-give [part~="submit"]') as HTMLElement;
			const inside = (node: HTMLElement) => {
				const box = node.getBoundingClientRect();
				return box.left >= card.left && box.right <= card.right && box.bottom <= card.bottom;
			};

			expect(row.checkVisibility()).toBe(true);
			expect(toggle.checkVisibility()).toBe(true);
			expect(press.checkVisibility()).toBe(true);
			expect(press.textContent).toBe('Continue');
			expect([row, toggle, press].map(inside)).toEqual([true, true, true]);
			expect(root.querySelector<HTMLElement>('[part~="payment"]')?.checkVisibility()).toBe(false);
			expect(press.getBoundingClientRect().top).toBeGreaterThan(row.getBoundingClientRect().bottom);
		});
	}

	/** a card at `width` with BTC picked, `amount` typed and priced at `minor`. */
	async function pricedAt(width: number, amount: string, minor: number): Promise<ShadowRoot> {
		await page.viewport(width, 812);
		onTestFinished(() => page.viewport(414, 896));
		const root = shadow(
			await mount(WITH_CRYPTO, { ports: { ...PLEDGES, estimate: async () => minor } })
		);
		await pickRail(root, 'crypto');
		await userEvent.click(pillOf(root));
		await frames();
		await userEvent.click(
			panelOf(root).querySelector<HTMLElement>(
				'[role="option"][data-value="coin:btc"]'
			) as HTMLElement
		);
		await frames();
		await userEvent.fill(root.querySelector('#quantity-entry') as HTMLInputElement, amount);
		await vi.waitFor(() => {
			if (root.querySelector<HTMLElement>('.ds-field-suffix')?.hidden !== false)
				throw new Error('the coin amount is not priced yet');
		});
		return root;
	}

	// the estimate's seat is measured off the laid-out box (`placeFigure` in ./views.ts), so only a
	// real layout shows the typed amount whole beside it, or the estimate under the box instead.
	it('draws a short coin amount and its estimate in one box, the estimate at its end', async () => {
		const root = await pricedAt(375, '0.005', 30_500);
		const box = root.querySelector('#quantity-entry') as HTMLInputElement;
		const figure = (root.querySelector('.ds-field-suffix') as HTMLElement).getBoundingClientRect();
		const tile = (box.closest('[part~="amount-input"]') as HTMLElement).getBoundingClientRect();

		expect(root.querySelector('.tiles.bare')?.getAttribute('data-figure')).toBe('inside');
		expect(figure.width).toBeGreaterThan(0);
		expect(box.getBoundingClientRect().right).toBeLessThanOrEqual(figure.left);
		expect(figure.right).toBeLessThanOrEqual(tile.right);
		// the suffix at the regular weight it inherits, the figure the donor typed being the bold one,
		// and the words a reader hears for it drawn nowhere.
		expect(getComputedStyle(root.querySelector('.ds-field-suffix') as HTMLElement).fontWeight).toBe(
			'400'
		);
		expect(
			(root.querySelector('#quantity-estimate') as HTMLElement).getBoundingClientRect().width
		).toBeLessThanOrEqual(1);
		// the caret in the box rings the whole box, the estimate inside it, and not the input alone.
		box.blur();
		box.focus();
		const surface = box.closest('[part~="amount-input"]') as HTMLElement;
		const ring = getComputedStyle(surface, '::before');
		expect(ring.boxShadow).not.toBe('none');
		expect([parseFloat(ring.width), parseFloat(ring.height)]).toEqual([
			surface.clientWidth,
			surface.clientHeight
		]);
		expect(getComputedStyle(box).boxShadow).toBe('none');
		expect(figure.left).toBeGreaterThanOrEqual(tile.left);
		expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
		expect(root.querySelector<HTMLElement>('.unit-figure')?.checkVisibility()).toBe(false);
	});

	it('moves the estimate under the box, against its end, where a long amount needs the room', async () => {
		const { box: beside, room: insideRoom } = await roomsBesideEstimateAt(320);
		// the shortest `1` followed by `0`s drawn wider than the room it had beside the estimate. it
		// opens on a `1` because a run of `0`s alone is a zero amount, which is never priced.
		let over = '1';
		while (drawnIn(beside, over) <= insideRoom) over += '0';
		removeCard(beside);
		const root = await pricedAt(320, over, 123_456_789);
		const box = root.querySelector('#quantity-entry') as HTMLInputElement;
		const tile = (box.closest('[part~="amount-input"]') as HTMLElement).getBoundingClientRect();
		const under = root.querySelector('.unit-figure') as HTMLElement;
		const words = document.createRange();
		words.selectNodeContents(under);
		const line = words.getBoundingClientRect();

		expect(root.querySelector('.tiles.bare')?.getAttribute('data-figure')).toBe('below');
		// the amount outgrew the room it had beside the estimate, which is why the estimate moved out,
		// and fits the room the box has once it stands alone, which is why it is drawn whole.
		expect(drawnIn(box, over)).toBeGreaterThan(insideRoom);
		expect(drawnIn(box, over)).toBeLessThanOrEqual(roomOf(box));
		// the amount typed is drawn whole: the box's value takes no more than the box's own width.
		expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
		expect((root.querySelector('.ds-field-suffix') as HTMLElement).checkVisibility()).toBe(false);
		expect(under.checkVisibility()).toBe(true);
		expect(under.textContent).toBe('~$1,234,567.89');
		expect(line.top).toBeGreaterThanOrEqual(tile.bottom);
		expect(Math.round(line.right)).toBe(Math.round(tile.right));
		// the box and the estimate under it each span the tray's row, and the tray holds no tile, so
		// the lattice between the amount tiles (./styles/parts.css) draws nothing on it. the box's
		// `::before` is its focus ring's layer, not a line, so it is read with the caret out of it.
		box.blur();
		const tray = root.querySelector('.tiles.bare') as HTMLElement;
		for (const child of Array.from(tray.children)) {
			for (const end of ['::before', '::after']) {
				expect(getComputedStyle(child, end).content, `${child.className}${end}`).toBe('none');
			}
		}
	});

	// the edge itself: the room the box leaves its value, and an amount on each side of it. the
	// face is whatever this browser sets the page in, so the amounts are found against it here
	// rather than written down, a digit at a time.

	/** a fourteen-character estimate, `~$1,234,567.89`, far wider than the box's own spacing. */
	const WIDE_ESTIMATE = 123_456_789;

	/**
	 * the room a box gives its value as laid out: its laid inline size less its inline border and
	 * padding, read as `contentRoom` in ./views.ts reads it.
	 */
	function roomOf(box: HTMLInputElement): number {
		const face = getComputedStyle(box);
		const length = (name: string) => Number.parseFloat(face.getPropertyValue(name)) || 0;
		return (
			length('inline-size') -
			length('border-inline-start-width') -
			length('border-inline-end-width') -
			length('padding-inline-start') -
			length('padding-inline-end')
		);
	}

	/** the width of `text` on one line in the box's computed face, tabular digits included. */
	function drawnIn(box: HTMLInputElement, text: string): number {
		const face = getComputedStyle(box);
		const line = document.createElement('span');
		for (const name of [
			'font-family',
			'font-size',
			'font-weight',
			'font-style',
			'font-stretch',
			'font-variant-numeric',
			'font-feature-settings',
			'font-kerning',
			'letter-spacing',
			'word-spacing'
		]) {
			line.style.setProperty(name, face.getPropertyValue(name));
		}
		line.style.position = 'absolute';
		line.style.whiteSpace = 'pre';
		line.textContent = text;
		(box.getRootNode() as ShadowRoot).append(line);
		const width = line.getBoundingClientRect().width;
		line.remove();
		return width;
	}

	/**
	 * the box of a card at `width` with a short nonzero coin amount priced, the wide estimate inside
	 * it, and the room that box then leaves the value. a priced estimate is drawn for a nonzero
	 * amount alone, and `1` is priced like any other short one. the card stays on the page so the
	 * amount can be measured in its face; `removeCard` takes it off once there is no more to read.
	 */
	async function roomsBesideEstimateAt(
		width: number
	): Promise<{ readonly box: HTMLInputElement; readonly room: number }> {
		const root = await pricedAt(width, '1', WIDE_ESTIMATE);
		const box = root.querySelector('#quantity-entry') as HTMLInputElement;
		expect(root.querySelector('.tiles.bare')?.getAttribute('data-figure')).toBe('inside');
		return { box, room: roomOf(box) };
	}

	/** takes a measured card off the page, so the next one lays out alone. */
	function removeCard(box: HTMLInputElement): void {
		(box.getRootNode() as ShadowRoot).host.remove();
	}

	/**
	 * the room a card at 375px leaves a coin amount beside the wide estimate, and the longest `1`
	 * followed by `digit`s that is drawn within it, with the amount one `digit` longer, which is not.
	 * `spareIfDoubled` is what `fits` leaves of the tile less the estimate taken twice,
	 * which is under zero where a placement counting the estimate twice drops it. the card it
	 * measured on is taken off the page, so the next one lays out alone.
	 */
	async function edgeOf(digit: string): Promise<{
		readonly fits: string;
		readonly over: string;
		readonly room: number;
		readonly spareIfDoubled: number;
	}> {
		const root = await pricedAt(375, '1', WIDE_ESTIMATE);
		const box = root.querySelector('#quantity-entry') as HTMLInputElement;
		expect(root.querySelector('.tiles.bare')?.getAttribute('data-figure')).toBe('inside');
		const room = roomOf(box);
		let fits = '1';
		while (drawnIn(box, fits + digit) <= room) fits += digit;
		const tile = box.closest('[part~="amount-input"]') as HTMLElement;
		const widthOf = (selector: string) =>
			(root.querySelector(selector) as HTMLElement).getBoundingClientRect().width;
		const spareIfDoubled = tile.clientWidth - 2 * widthOf('.ds-field-suffix') - drawnIn(box, fits);
		root.host.remove();
		return { fits, over: fits + digit, room, spareIfDoubled };
	}

	it('keeps the estimate in the box while the amount fits beside it, to its last digit', async () => {
		const { fits, spareIfDoubled } = await edgeOf('0');
		// an amount within a digit of the edge, where the estimate taken twice leaves it no room.
		expect(spareIfDoubled).toBeLessThan(0);

		const root = await pricedAt(375, fits, WIDE_ESTIMATE);
		const box = root.querySelector('#quantity-entry') as HTMLInputElement;
		expect(root.querySelector('.tiles.bare')?.getAttribute('data-figure')).toBe('inside');
		expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
		expect(drawnIn(box, fits)).toBeLessThanOrEqual(roomOf(box));
		expect((root.querySelector('.ds-field-suffix') as HTMLElement).checkVisibility()).toBe(true);
	});

	it('moves the estimate under the box for an amount a digit too wide beside it, and keeps it whole', async () => {
		const { over, room } = await edgeOf('0');
		const root = await pricedAt(375, over, WIDE_ESTIMATE);
		const box = root.querySelector('#quantity-entry') as HTMLInputElement;

		expect(drawnIn(box, over)).toBeGreaterThan(room);
		expect(root.querySelector('.tiles.bare')?.getAttribute('data-figure')).toBe('below');
		expect(drawnIn(box, over)).toBeLessThanOrEqual(roomOf(box));
		expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
	});

	// a `1` is where a face's proportional and tabular digits part furthest, and the box draws
	// tabular ones, so an amount of `1`s read at its proportional width is read short of the edge.
	it('places an amount of 1s by its tabular width, on both sides of the edge', async () => {
		const { fits, over } = await edgeOf('1');
		const seats: string[] = [];
		for (const amount of [fits, over]) {
			const root = await pricedAt(375, amount, WIDE_ESTIMATE);
			seats.push(root.querySelector('.tiles.bare')?.getAttribute('data-figure') ?? '');
			root.host.remove();
		}
		expect(seats).toEqual(['inside', 'below']);
	});
});
