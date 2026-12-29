import { describe, expect, it } from 'vitest';
import type { FormConfig } from '../v1';
import { firstStepHeight, RESERVED_MIN_HEIGHT } from './reservation';

const RULE = { percent: 0.029, fixedMinor: 30 };

/** the first step of a new form: five suggestions, both cadences, a way to give besides card. */
const NEW_FORM: FormConfig = {
	formId: 'frm_a8x2k9',
	providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [2500, 5000, 10_000, 25_000, 50_000],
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

const ALONE = { openTribute: false, openMonthly: false };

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

	// a 44px tile row and the tray's 8px gap above it.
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
			52
		);
	});

	it('stands the program row on the step where the form offers a choice', () => {
		const choosing: FormConfig = {
			...NEW_FORM,
			program: { mode: 'choice', options: [{ id: 'prg_a', name: 'Coats' }] }
		};

		expect(firstStepHeight(choosing, ALONE, 480)).toBeGreaterThan(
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

	it('counts the tiles of the currency the form opens on', () => {
		const offering: FormConfig = {
			...NEW_FORM,
			currencies: [
				NEW_FORM.currencies[0],
				{ ...NEW_FORM.currencies[0], code: 'JPY', suggestedAmountsMinor: [4100, 8100] }
			]
		};

		// two suggestions and Other fill one row, and five and Other take a second.
		expect(
			firstStepHeight(offering, ALONE, 480) -
				firstStepHeight({ ...offering, openingCurrency: 'JPY' }, ALONE, 480)
		).toBe(52);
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

	it('adds the open free entry box height when openAmountMinor does not match a preset', () => {
		const base = firstStepHeight(NEW_FORM, ALONE, 480);
		const preset = firstStepHeight(NEW_FORM, { ...ALONE, openAmountMinor: 5000 }, 480);
		const custom = firstStepHeight(NEW_FORM, { ...ALONE, openAmountMinor: 3750 }, 480);

		expect(preset).toBe(base);
		// 8px tile gap + 44px entry box inside the tray.
		expect(custom - base).toBe(52);
	});

	it('uses openFrequency ahead of openMonthly when picking the opening rail', () => {
		const cryptoFirst: FormConfig = {
			...NEW_FORM,
			frequencies: ['one_time', 'monthly', 'yearly'],
			paymentMethods: ['crypto', 'card'],
			coins: [{ coin: 'btc', ticker: 'BTC', name: 'Bitcoin', network: 'btc', memoRequired: false }]
		};
		const monthly = firstStepHeight(cryptoFirst, { openTribute: false, openMonthly: true }, 480);
		const once = firstStepHeight(
			cryptoFirst,
			{ openTribute: false, openMonthly: true, openFrequency: 'one_time' },
			480
		);
		const yearly = firstStepHeight(
			cryptoFirst,
			{ openTribute: false, openMonthly: false, openFrequency: 'yearly' },
			480
		);
		const unoffered = firstStepHeight(
			{ ...cryptoFirst, frequencies: ['one_time', 'monthly'] },
			{ openTribute: false, openMonthly: true, openFrequency: 'yearly' },
			480
		);

		// crypto opens on the single quantity box under the pill; card opens on the tiled grid.
		expect(once).toBeLessThan(monthly);
		expect(yearly).toBe(monthly);
		expect(unoffered).toBe(monthly);
	});
});
