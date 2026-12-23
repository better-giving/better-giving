import { describe, expect, it } from 'vitest';
import type { FormConfig, PaymentMethod } from '../v1';
import { firstStepHeight, RESERVED_MIN_HEIGHT } from './reservation';

const RULE = { percent: 0.029, fixedMinor: 30 };

/** the first step of a new form: three suggestions, both cadences, a way to give besides card. */
const NEW_FORM: FormConfig = {
	formId: 'frm_a8x2k9',
	providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [2500, 5000, 10_000],
			feeRules: {
				card: RULE,
				ach: RULE,
				apple_pay: RULE,
				google_pay: RULE,
				paypal: RULE,
				venmo: RULE,
				daf: RULE,
				crypto: RULE,
				stock: RULE,
				ira_qcd: RULE
			}
		}
	],
	minAmountMinor: 500,
	maxAmountMinor: 5_000_000,
	frequencies: ['one_time', 'monthly'],
	paymentMethods: ['card', 'ach', 'apple_pay', 'google_pay', 'paypal'],
	feeCoverage: 'optional',
	locale: 'en-US',
	orgLegalName: 'Acme Relief Fund',
	ein: '12-3456789',
	deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
};

const ALONE = { programOnPage: false, openTribute: false, openMonthly: false };

describe('the first step’s height, reckoned from the sheets', () => {
	// the pasted snippet's fallback is this same reckoning for a new form on the 480px card, so the
	// two cannot part: a sheet change that moves the card moves this spec until the number follows.
	it('is the reserve the pasted snippet holds, for a new form on a 480px card', () => {
		expect(`${Math.ceil(firstStepHeight(NEW_FORM, ALONE, 480))}px`).toBe(RESERVED_MIN_HEIGHT);
	});

	it('stands a wide card taller by the wider inset on both sides', () => {
		const wide = firstStepHeight(NEW_FORM, ALONE, 480);
		const narrow = firstStepHeight(NEW_FORM, ALONE, 335);

		expect(wide - narrow).toBe(16);
	});

	// a 44px tile row and the tray's 4px gap above it.
	it('adds a row of tiles for every three cells past the first row', () => {
		const presets = (count: number): FormConfig => ({
			...NEW_FORM,
			currencies: [
				{
					...NEW_FORM.currencies[0],
					suggestedAmountsMinor: Array.from({ length: count }, (_, at) => (at + 1) * 1000)
				}
			]
		});

		expect(firstStepHeight(presets(5), ALONE, 480)).toBe(firstStepHeight(presets(4), ALONE, 480));
		expect(firstStepHeight(presets(6), ALONE, 480) - firstStepHeight(presets(5), ALONE, 480)).toBe(
			48
		);
	});

	// a 44px row and the step's 20px gap above it.
	it('holds the fee switch’s row only where the method the form opens on has a fee', () => {
		const alone = (method: PaymentMethod): FormConfig => ({
			...NEW_FORM,
			paymentMethods: [method]
		});

		expect(firstStepHeight(alone('daf'), ALONE, 480)).toBe(
			firstStepHeight(alone('card'), ALONE, 480)
		);
		for (const method of ['stock', 'ira_qcd'] as const)
			expect(
				firstStepHeight(alone('card'), ALONE, 480) - firstStepHeight(alone(method), ALONE, 480)
			).toBe(64);
	});

	describe('the contribution row', () => {
		const SPONSORED: FormConfig = {
			...NEW_FORM,
			sponsor: { legalName: 'Better Giving, Inc.', ein: '12-3456789' },
			contribution: { options: [0.1, 0.15, 0.2] }
		};
		/** what asking a contribution adds to the same form that asks none. */
		const added = (config: FormConfig, choices = ALONE, width = 480) => {
			const { contribution: _, ...unasked } = config;
			return firstStepHeight(config, choices, width) - firstStepHeight(unasked, choices, width);
		};

		it('is held where the card opens on a one-time gift by card, taller where the chips drop', () => {
			expect(added(SPONSORED)).toBeGreaterThan(80);
			expect(added(SPONSORED, ALONE, 335)).toBeGreaterThan(added(SPONSORED) + 24);
		});

		it.each([
			['the page opens it on monthly', SPONSORED, { ...ALONE, openMonthly: true }],
			['it offers monthly alone', { ...SPONSORED, frequencies: ['monthly'] }, ALONE],
			['it opens on a method that takes none', { ...SPONSORED, paymentMethods: ['daf'] }, ALONE],
			['no sponsor asks one', { ...NEW_FORM, contribution: { options: [0.1] } }, ALONE]
		] as const)('is left out where %s', (_, config, choices) => {
			expect(added(config as FormConfig, choices)).toBe(0);
		});

		it('is held where the page opens monthly on a form that offers one-time gifts alone', () => {
			const config: FormConfig = { ...SPONSORED, frequencies: ['one_time'] };
			expect(added(config, { ...ALONE, openMonthly: true })).toBe(added(config));
			expect(added(config)).toBeGreaterThan(0);
		});
	});

	it('draws the program row inside the form only where the page does not hold it', () => {
		const choosing: FormConfig = {
			...NEW_FORM,
			program: { mode: 'choice', options: [{ id: 'prg_a', name: 'Coats' }] }
		};
		const inside = firstStepHeight(choosing, ALONE, 480);

		expect(inside).toBeGreaterThan(firstStepHeight(NEW_FORM, ALONE, 480));
		expect(firstStepHeight(choosing, { ...ALONE, programOnPage: true }, 480)).toBe(
			firstStepHeight(NEW_FORM, ALONE, 480)
		);
	});

	it('stands the dedication’s body under its tick where the page opens it', () => {
		const opened = { ...ALONE, openTribute: true };
		const grown = (width: number) =>
			firstStepHeight(NEW_FORM, opened, width) - firstStepHeight(NEW_FORM, ALONE, width);

		// the kind and the name share a line on the wide card and stack on the narrow one.
		expect(grown(335) - grown(480)).toBeGreaterThan(40);
		expect(grown(480)).toBeGreaterThan(80);
	});

	it('stands a row with a captioned tile taller, and taller again where the caption wraps', () => {
		const captioned = (words: string): FormConfig => ({
			...NEW_FORM,
			amountLabels: { '5000': words }
		});
		const base = firstStepHeight(NEW_FORM, ALONE, 480);

		// a figure, a `--_sp1` step and a 21px caption line inside the tile's 8px pads: 65px over 44.
		expect(firstStepHeight(captioned('A meal'), ALONE, 480) - base).toBe(21);
		expect(
			firstStepHeight(captioned('Feeds a family of four for a week'), ALONE, 335) -
				firstStepHeight(NEW_FORM, ALONE, 335)
		).toBeGreaterThan(21);
	});

	it('leaves out the cadences, the pill line and the trigger where the form draws none', () => {
		const plain = firstStepHeight(
			{ ...NEW_FORM, frequencies: ['one_time'], paymentMethods: ['card'] },
			ALONE,
			480
		);
		const both = firstStepHeight(
			{
				...NEW_FORM,
				currencies: [NEW_FORM.currencies[0], { ...NEW_FORM.currencies[0], code: 'EUR' }]
			},
			ALONE,
			480
		);
		const base = firstStepHeight(NEW_FORM, ALONE, 480);

		expect(plain).toBeLessThan(base);
		expect(both - base).toBe(15);
	});
});
