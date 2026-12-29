import { describe, expect, it } from 'vitest';
import { readFormConfig } from './config';
import { estimateFee } from './fee';

// node pool: reading a value someone else fetched is pure, so every claim about untrusted JSON is
// assertable with an object literal and no network.

/** the shape `/api/v1/forms/:id/config` is contracted to answer with. */
const RESPONSE = {
	formId: 'frm_a8x2k9',
	providers: [{ name: 'stripe', publishableKey: 'pk_test_x' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [2500, 10_000],
			feeRules: { card: { percent: 0.029, fixedMinor: 30 } }
		}
	],
	minAmountMinor: 500,
	maxAmountMinor: 5_000_000,
	frequencies: ['one_time', 'monthly'],
	paymentMethods: ['card', 'apple_pay'],
	feeCoverage: 'optional',
	locale: 'en-US',
	orgLegalName: 'Acme Relief Fund',
	ein: '12-3456789',
	deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
};

/** the response with its one currency priced by `feeRules` instead. */
function pricedAt(feeRules: unknown): unknown {
	return { ...RESPONSE, currencies: [{ ...RESPONSE.currencies[0], feeRules }] };
}

/** the response with its one currency suggesting `amounts` instead, or none where undefined. */
function suggesting(amounts: unknown): unknown {
	const { suggestedAmountsMinor: _, ...usd } = RESPONSE.currencies[0] ?? {};
	return {
		...RESPONSE,
		currencies: [amounts === undefined ? usd : { ...usd, suggestedAmountsMinor: amounts }]
	};
}

/** one coin as the response lists it, with every field of it readable. */
const TETHER = {
	coin: 'usdttrc20',
	ticker: 'usdt',
	name: 'Tether USD (Tron)',
	network: 'trx',
	memoRequired: false
};

/** the response with one field replaced or removed. */
function withField(field: string, value: unknown): unknown {
	const body: Record<string, unknown> = { ...RESPONSE };
	if (value === undefined) delete body[field];
	else body[field] = value;
	return body;
}

describe('reading a usable response', () => {
	it('carries the contract through unchanged', () => {
		const config = readFormConfig(RESPONSE);

		expect(config).toEqual(RESPONSE);
	});

	it('carries a form pinned to one cause through as the name a donor reads', () => {
		// the pin is the server's to write onto the gift, so what the wire carries is words for the
		// screen and nothing a request is built from.
		const config = readFormConfig(withField('program', { mode: 'pinned', name: 'Clean water' }));

		expect(config?.program).toEqual({ mode: 'pinned', name: 'Clean water' });
	});

	it('carries the causes a donor may choose between in the order the org set them', () => {
		const program = {
			mode: 'choice',
			options: [
				{ id: 'prg_water', name: 'Clean water' },
				{ id: 'prg_school', name: 'Schools' }
			]
		};

		expect(readFormConfig(withField('program', program))?.program).toEqual(program);
	});

	it('reads a form with no program at all as carrying none', () => {
		expect(readFormConfig(RESPONSE)).not.toHaveProperty('program');
	});

	it('carries the coins a donor may pay in, beside the crypto rail', () => {
		const coins = [
			TETHER,
			{ coin: 'xrp', ticker: 'xrp', name: 'Ripple', network: 'xrp', memoRequired: true }
		];
		const config = readFormConfig({
			...RESPONSE,
			paymentMethods: ['card', 'crypto'],
			coins
		});

		expect(config?.paymentMethods).toEqual(['card', 'crypto']);
		expect(config?.coins).toEqual(
			coins.map((coin) => ({ ...coin, popular: false, stablecoin: false }))
		);
	});

	// which of them draws a row in the payment box is the surface's (`the IRA (QCD) option` in
	// ./embed/surface.dom.spec.ts): stock is picked on the first step and never has one.
	it('carries the two pledge rails through, in the order served, at the zero price served', () => {
		const config = readFormConfig({
			...RESPONSE,
			paymentMethods: ['stock', 'card', 'ira_qcd'],
			currencies: [
				{
					code: 'USD',
					suggestedAmountsMinor: [],
					feeRules: {
						card: { percent: 0.029, fixedMinor: 30 },
						stock: { percent: 0, fixedMinor: 0 },
						ira_qcd: { percent: 0, fixedMinor: 0 }
					}
				}
			]
		});

		expect(config?.paymentMethods).toEqual(['stock', 'card', 'ira_qcd']);
		expect(estimateFee(10_000, config?.currencies[0]?.feeRules.ira_qcd)).toEqual({
			feeMinor: 0,
			totalMinor: 10_000
		});
	});

	it('keeps an optional field only when it is readable', () => {
		const config = readFormConfig({ ...RESPONSE, turnstileSiteKey: '0x4AAA' });

		expect(config?.turnstileSiteKey).toBe('0x4AAA');
		expect(readFormConfig(withField('turnstileSiteKey', '  '))).not.toHaveProperty(
			'turnstileSiteKey'
		);
	});

	it('keeps the ALTCHA challenge address exactly as served, and drops an empty one', () => {
		const config = readFormConfig({
			...RESPONSE,
			altchaChallengeUrl: '/api/v1/forms/form_123/challenge'
		});

		expect(config?.altchaChallengeUrl).toBe('/api/v1/forms/form_123/challenge');
		expect(readFormConfig(withField('altchaChallengeUrl', ' '))).not.toHaveProperty(
			'altchaChallengeUrl'
		);
	});

	it('promises a receipt only when the response says true', () => {
		// missing, false, and anything that is not boolean true still parse. the thank-you is what
		// reads this, and a dropped config would be a form that never renders.
		expect(readFormConfig({ ...RESPONSE, receipts: true })).toEqual({
			...RESPONSE,
			receipts: true
		});
		for (const value of [undefined, false, 'true', 1, null]) {
			expect(readFormConfig(withField('receipts', value))).toEqual(RESPONSE);
		}
	});

	it('carries the words a page draws under a suggested amount, keyed by the amount', () => {
		expect(
			readFormConfig({
				...RESPONSE,
				amountLabels: { '2500': 'Feeds a family', '10000': ' A well ' }
			})
		).toEqual({ ...RESPONSE, amountLabels: { '2500': 'Feeds a family', '10000': 'A well' } });
	});

	it('drops a label it cannot read and reads none left as no labels at all', () => {
		// a caption is decoration on a tile, so an unreadable one costs the tile its caption and never
		// costs the donor the form.
		expect(
			readFormConfig({
				...RESPONSE,
				amountLabels: {
					'2500': 'Feeds a family',
					'25.5': 'half',
					'-100': 'less',
					'500': ' ',
					'900': 3
				}
			})
		).toEqual({ ...RESPONSE, amountLabels: { '2500': 'Feeds a family' } });
		for (const value of [undefined, null, 'labels', [], { '0': 'nothing' }]) {
			expect(readFormConfig(withField('amountLabels', value))).toEqual(RESPONSE);
		}
	});

	it('carries a goal and what it has raised, and drops one it cannot read', () => {
		const goal = { goalMinor: 500_000, raisedMinor: 0 };
		expect(readFormConfig({ ...RESPONSE, goal })).toEqual({ ...RESPONSE, goal });
		for (const value of [
			undefined,
			null,
			500_000,
			{ goalMinor: 0, raisedMinor: 100 },
			{ goalMinor: 500_000 },
			{ goalMinor: 500_000, raisedMinor: -1 }
		]) {
			expect(readFormConfig(withField('goal', value))).toEqual(RESPONSE);
		}
	});

	it('carries the page a donor lands on over https alone', () => {
		const landingUrl = 'https://www.example.org/thank-you?from=form';
		expect(readFormConfig({ ...RESPONSE, landingUrl })).toEqual({ ...RESPONSE, landingUrl });
		for (const value of [undefined, '', 'http://example.org', 'javascript:alert(1)', '/thanks']) {
			expect(readFormConfig(withField('landingUrl', value))).toEqual(RESPONSE);
		}
	});

	it('carries the form’s colour, and drops one it cannot draw', () => {
		const brandColour = '#ff5a1f';
		expect(readFormConfig({ ...RESPONSE, brandColour })).toEqual({ ...RESPONSE, brandColour });
		for (const value of [undefined, null, '', 'red', '#f50', '#ff5a1f; color: red']) {
			expect(readFormConfig(withField('brandColour', value))).toEqual(RESPONSE);
		}
	});
});

describe('a response the form cannot solicit a gift on', () => {
	// the identity a gift is asked for under is not decoration, and there is no safe reading of a
	// missing one. CLAUDE.md keeps these three required on the wire for the same reason.
	it.each(['orgLegalName', 'ein', 'deductibilityStatement'])(
		'refuses a config with no %s',
		(field) => {
			expect(readFormConfig(withField(field, undefined))).toBeNull();
		}
	);

	it.each(['formId', 'currencies', 'providers'])('refuses a config with no %s', (field) => {
		expect(readFormConfig(withField(field, undefined))).toBeNull();
	});

	it.each(['minAmountMinor', 'maxAmountMinor'])('refuses a config with no %s', (field) => {
		// without both bounds no amount is ever complete, so the form would render and refuse
		// every gift with nothing on screen to say why.
		expect(readFormConfig(withField(field, undefined))).toBeNull();
	});

	it('refuses bounds that cross', () => {
		expect(readFormConfig({ ...RESPONSE, minAmountMinor: 900, maxAmountMinor: 800 })).toBeNull();
	});

	it('refuses a config offering no frequency it recognises', () => {
		expect(readFormConfig(withField('frequencies', ['fortnightly']))).toBeNull();
	});

	it('refuses a config offering no rail it recognises', () => {
		expect(readFormConfig(withField('paymentMethods', []))).toBeNull();
	});

	it('refuses a config whose only provider has no publishable key', () => {
		expect(readFormConfig(withField('providers', [{ name: 'stripe' }]))).toBeNull();
	});

	// a set with nothing in it names no processor, which is the same config as one with no field
	// at all: a form that collects a gift and has nothing to send it through.
	it('refuses a config naming no processor', () => {
		expect(readFormConfig(withField('providers', []))).toBeNull();
	});

	it('refuses a set that is not a list', () => {
		expect(
			readFormConfig(withField('providers', { name: 'stripe', publishableKey: 'pk_test_x' }))
		).toBeNull();
	});

	/**
	 * the two processors a deployment holds, kept in the order it named them.
	 *
	 * each adapter takes its own entry by `name` (`STRIPE_RAILS` and `PAYPAL_RAILS` in
	 * ./embed/rails.ts say which rails each draws), so the order is the deployment's own and this
	 * parse neither sorts it nor prefers one.
	 */
	it('carries every processor a deployment names', () => {
		const providers = [
			{ name: 'stripe', publishableKey: 'pk_test_x' },
			{ name: 'paypal', publishableKey: 'AZ_client_id' }
		];

		expect(readFormConfig(withField('providers', providers))?.providers).toEqual(providers);
	});

	// an entry nobody can initialise an SDK from is dropped rather than refusing the whole config:
	// the deployment's other processor still draws its own rails, which is the direction that keeps
	// a donation form on screen.
	it('drops an unreadable entry and keeps the processors it can read', () => {
		const config = readFormConfig(
			withField('providers', [{ name: 'paypal' }, { name: 'stripe', publishableKey: 'pk_test_x' }])
		);

		expect(config?.providers).toEqual([{ name: 'stripe', publishableKey: 'pk_test_x' }]);
	});

	it('carries the script a processor’s SDK is to be loaded from', () => {
		const paypal = {
			name: 'paypal',
			publishableKey: 'AZ_client_id',
			sdkUrl: 'https://www.paypal.example.test/web-sdk/v6/core'
		};

		expect(readFormConfig(withField('providers', [paypal]))?.providers).toEqual([paypal]);
	});

	// an entry naming a script it may not load is dropped whole rather than read with the address
	// stripped: the adapter's default script against keys issued elsewhere is a button that fails
	// for a reason the donor's page cannot see.
	it.each([
		['another path', 'https://www.paypal.example.test/sdk/js'],
		['plain http', 'http://www.paypal.example.test/web-sdk/v6/core'],
		['a relative path', '/web-sdk/v6/core'],
		['a value that is not a string', 42]
	])('drops an entry whose script address is %s', (_, sdkUrl) => {
		const config = readFormConfig(
			withField('providers', [
				{ name: 'paypal', publishableKey: 'AZ_client_id', sdkUrl },
				{ name: 'stripe', publishableKey: 'pk_test_x' }
			])
		);

		expect(config?.providers).toEqual([{ name: 'stripe', publishableKey: 'pk_test_x' }]);
	});

	// a program the response states and this file cannot read is not a field with a safe reading:
	// every reading available is a gift credited somewhere the org did not say, so the form does not
	// render at all rather than solicit one.
	it.each([
		['a mode it does not know', { mode: 'general', name: 'Clean water' }],
		['a pin with no name on it', { mode: 'pinned' }],
		['a choice whose options are not a list', { mode: 'choice', options: { id: 'prg_water' } }],
		['a cause with no id', { mode: 'choice', options: [{ name: 'Clean water' }] }],
		['a cause with no name', { mode: 'choice', options: [{ id: 'prg_water' }] }],
		['a program that is not an object', 'Clean water']
	])('refuses a program carrying %s', (_case, program) => {
		expect(readFormConfig(withField('program', program))).toBeNull();
	});

	it('refuses something that is not an object at all', () => {
		expect(readFormConfig('<!doctype html>')).toBeNull();
		expect(readFormConfig(null)).toBeNull();
		expect(readFormConfig([RESPONSE])).toBeNull();
	});

	it.each(['orgLegalName', 'ein', 'deductibilityStatement'])(
		'refuses a blank string for the %s',
		(field) => {
			// an empty string is an absent field wearing a type.
			expect(readFormConfig(withField(field, '   '))).toBeNull();
		}
	);
});

describe('a response with a safe reading', () => {
	it('reads a fee mode it does not recognise as the donor’s own decision', () => {
		// a word from a deployment newer than this snippet, or one retired from
		// `FEE_COVERAGE_MODES` in ./v1.ts. either way the donor gets the line and the choice, which
		// is the only mode the contract carries — never a silent no-fee reading, which would take
		// the decision away from them and quietly cost the org the fee.
		const config = readFormConfig(withField('feeCoverage', 'whatever'));

		expect(config?.feeCoverage).toBe('optional');
	});

	it('reads a missing fee mode the same way', () => {
		expect(readFormConfig(withField('feeCoverage', undefined))?.feeCoverage).toBe('optional');
	});

	it('keeps only the rails whose price it could read', () => {
		// ./v1.ts types `feeRules` as total over the rails and says the response need not be.
		// `estimateFee` takes `undefined` for exactly this, so a missing rail is a fee line that
		// does not render rather than a throw inside a state transition.
		const config = readFormConfig(
			pricedAt({
				card: { percent: 0.029, fixedMinor: 30 },
				ach: { percent: 'free' },
				google_pay: { percent: -1, fixedMinor: 0 }
			})
		);

		expect(Object.keys(config?.currencies[0]?.feeRules ?? {})).toEqual(['card']);
	});

	it('carries a fixed fee and a cap that are parts of a minor unit', () => {
		const rules = {
			card: { percent: 0.029, fixedMinor: 48.6 },
			ach: { percent: 0.008, fixedMinor: 0, capMinor: 810.4 }
		};

		expect(readFormConfig(pricedAt(rules))?.currencies[0]?.feeRules).toEqual(rules);
	});

	it('carries a rail’s fee cap through', () => {
		// the bound is what keeps a bank-debit gift past $625 from quoting more than the $5.00
		// the processor takes, so dropping it silently would restore the over-collection on the
		// screen that asks for money — see `estimateFee` in ./fee.ts.
		const config = readFormConfig(
			pricedAt({ ach: { percent: 0.008, fixedMinor: 0, capMinor: 500 } })
		);

		expect(config?.currencies[0]?.feeRules.ach).toEqual({
			percent: 0.008,
			fixedMinor: 0,
			capMinor: 500
		});
	});

	it('leaves a rail priced without a cap uncapped rather than bounding it at zero', () => {
		// an absent bound is not a bound of nothing. defaulted to zero it would price every card
		// gift at the flat charge alone, which is a fee line under what the processor takes.
		const config = readFormConfig(pricedAt({ card: { percent: 0.029, fixedMinor: 30 } }));

		expect(config?.currencies[0]?.feeRules.card).toEqual({ percent: 0.029, fixedMinor: 30 });
		expect('capMinor' in (config?.currencies[0]?.feeRules.card ?? {})).toBe(false);
	});

	it('drops a rail whose cap is not a non-negative amount', () => {
		// a malformed bound is a malformed price, and it degrades the way every other one does:
		// the rail is dropped and no fee line renders for it. keeping the rule with the cap
		// stripped would quote the uncapped rate, which is the over-collection this field exists
		// to prevent, arrived at by discarding the field.
		const config = readFormConfig(
			pricedAt({
				card: { percent: 0.029, fixedMinor: 30 },
				ach: { percent: 0.008, fixedMinor: 0, capMinor: null },
				apple_pay: { percent: 0.029, fixedMinor: 30, capMinor: -500 },
				google_pay: { percent: 0.029, fixedMinor: 30, capMinor: 'none' }
			})
		);

		expect(Object.keys(config?.currencies[0]?.feeRules ?? {})).toEqual(['card']);
	});

	it('carries a rail’s rounding step through', () => {
		// a fund grants whole dollars; with the step dropped, a covered total would hold cents.
		const config = readFormConfig(
			pricedAt({ daf: { percent: 0.029, fixedMinor: 0, roundUpMinor: 100 } })
		);

		expect(config?.currencies[0]?.feeRules.daf).toEqual({
			percent: 0.029,
			fixedMinor: 0,
			roundUpMinor: 100
		});
	});

	it('drops a rail whose rounding step is not a whole positive amount', () => {
		// kept with the step stripped, the rule would state a covered total with cents, which a fund
		// does not grant.
		const config = readFormConfig(
			pricedAt({
				card: { percent: 0.029, fixedMinor: 30 },
				ach: { percent: 0.008, fixedMinor: 0, capMinor: 500, roundUpMinor: 0 },
				apple_pay: { percent: 0.029, fixedMinor: 30, roundUpMinor: -100 },
				google_pay: { percent: 0.029, fixedMinor: 30, roundUpMinor: 0.5 },
				daf: { percent: 0.029, fixedMinor: 0, roundUpMinor: '100' }
			})
		);

		expect(Object.keys(config?.currencies[0]?.feeRules ?? {})).toEqual(['card']);
	});

	it('reads a coin’s logo, and only from an absolute https url', () => {
		// the path is drawn into a page this project does not own, so a relative one would resolve
		// against the host's own origin and fetch an image from a site that serves none.
		const listed = (logo: unknown) =>
			readFormConfig({
				...RESPONSE,
				paymentMethods: ['card', 'crypto'],
				coins: [{ ...TETHER, logo }]
			})?.coins?.[0];

		expect(listed('https://example.test/coins/usdt.svg')?.logo).toBe(
			'https://example.test/coins/usdt.svg'
		);
		expect(listed('/images/coins/usdt.svg')).not.toHaveProperty('logo');
		expect(listed('http://example.test/coins/usdt.svg')).not.toHaveProperty('logo');
		// an image reads this against the page it stands on, though `new URL` repairs it.
		expect(listed('https:example.test/coins/usdt.svg')).not.toHaveProperty('logo');
		expect(listed(7)).not.toHaveProperty('logo');
	});

	it('keeps a coin whose cosmetic fields are unreadable, reporting the flags false', () => {
		// the logo and the two flags are cosmetic, so an unreadable one takes its own fallback rather
		// than dropping a coin the way `memoRequired` does.
		const config = readFormConfig({
			...RESPONSE,
			paymentMethods: ['card', 'crypto'],
			coins: [{ ...TETHER, logo: '', popular: 'yes', stablecoin: 1 }]
		});

		expect(config?.coins).toEqual([{ ...TETHER, popular: false, stablecoin: false }]);
	});

	it('carries the two flags the processor’s list says about a coin', () => {
		const config = readFormConfig({
			...RESPONSE,
			paymentMethods: ['card', 'crypto'],
			coins: [{ ...TETHER, popular: true, stablecoin: true }]
		});

		expect(config?.coins?.[0]?.popular).toBe(true);
		expect(config?.coins?.[0]?.stablecoin).toBe(true);
	});

	it('drops a coin it cannot read and keeps the coins it can', () => {
		// a memo coin read as needing none is a deposit that reaches no gift, so a `memoRequired`
		// that is not a boolean drops the coin rather than defaulting it. a coin with no ticker is
		// dropped like one with no name.
		const config = readFormConfig({
			...RESPONSE,
			paymentMethods: ['card', 'crypto'],
			coins: [
				TETHER,
				{ coin: 'xrp', ticker: 'xrp', name: 'Ripple', network: 'xrp', memoRequired: 'yes' },
				{ coin: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false },
				{ coin: '', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false },
				'eth'
			]
		});

		expect(config?.coins).toEqual([{ ...TETHER, popular: false, stablecoin: false }]);
	});

	it.each([
		['absent', undefined],
		['not a list', { coin: 'btc' }],
		['empty', []],
		['all unreadable', [{ coin: 'btc' }]]
	])('withdraws the crypto rail when its coin list is %s', (_, coins) => {
		// a rail with no coin to pick is one nothing can be quoted on.
		const config = readFormConfig({ ...RESPONSE, paymentMethods: ['card', 'crypto'], coins });

		expect(config?.paymentMethods).toEqual(['card']);
		expect(config).not.toHaveProperty('coins');
	});

	it('refuses a config whose only rail is crypto with no coin to pick', () => {
		expect(readFormConfig({ ...RESPONSE, paymentMethods: ['crypto'] })).toBeNull();
	});

	it('offers a crypto rail it holds no price for, with no fee to state on it', () => {
		// the case `FormConfig` in ./v1.ts says actually happens: a rail newer than the table serving
		// its prices. the rail still reaches the donor; the fee line does not render.
		const config = readFormConfig({
			...RESPONSE,
			paymentMethods: ['card', 'crypto'],
			coins: [{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false }]
		});

		expect(config?.paymentMethods).toEqual(['card', 'crypto']);
		expect(estimateFee(2500, config?.currencies[0]?.feeRules.crypto)).toBeNull();
	});

	it('reads a choice between no causes as no program at all', () => {
		// a select drawn over nothing is a question with no answers, and the gift goes where it is
		// needed most either way — which is what an absent program already means.
		expect(
			readFormConfig(withField('program', { mode: 'choice', options: [] }))
		).not.toHaveProperty('program');
	});

	it('reads an unusable locale as a formatting default', () => {
		expect(readFormConfig(withField('locale', 42))?.locale).toBe('en-US');
	});

	it('drops a suggested amount the form would refuse anyway', () => {
		// a tile the bounds check in ./value.ts cannot accept is a tile that does nothing when
		// pressed, which is worse than one fewer tile.
		const config = readFormConfig(suggesting([100, 2500, 25.5, 'lots', 9_000_000]));

		expect(config?.currencies[0]?.suggestedAmountsMinor).toEqual([2500]);
	});

	it('accepts a form with no suggested amounts at all', () => {
		// the free amount entry is still there, so this is a usable form rather than a broken one.
		expect(readFormConfig(suggesting(undefined))?.currencies[0]?.suggestedAmountsMinor).toEqual([]);
	});

	it('orders the vocabularies by the contract rather than by the response', () => {
		// two deployments that enabled the same frequencies render them the same way round.
		const config = readFormConfig(withField('frequencies', ['yearly', 'one_time', 'monthly']));

		expect(config?.frequencies).toEqual(['one_time', 'monthly', 'yearly']);
	});

	it('keeps the methods taken less often than the form, at cadences the form offers', () => {
		const read = (methodFrequencies: unknown) =>
			readFormConfig(withField('methodFrequencies', methodFrequencies))?.methodFrequencies;
		expect(
			read({ card: ['one_time', 'yearly'], paypal: ['yearly'], cheque: ['one_time'] })
		).toEqual({ card: ['one_time'] });
		expect(read('card')).toBeUndefined();
	});

	it('ignores a member of a vocabulary it does not know', () => {
		const config = readFormConfig(withField('paymentMethods', ['card', 'wire_transfer']));

		expect(config?.paymentMethods).toEqual(['card']);
	});
});

/** a euro offer beside `RESPONSE`'s dollars, with presets and a price of its own. */
const EUR = {
	code: 'EUR',
	suggestedAmountsMinor: [2000, 5000],
	feeRules: { card: { percent: 0.015, fixedMinor: 25 } }
};

describe('the currencies a form offers', () => {
	it('carries each currency with its own presets and its own price, in the order served', () => {
		const config = readFormConfig({ ...RESPONSE, currencies: [...RESPONSE.currencies, EUR] });

		expect(config?.currencies).toEqual([...RESPONSE.currencies, EUR]);
	});

	it('reads a currency code in capitals whatever case it arrived in', () => {
		const config = readFormConfig({ ...RESPONSE, currencies: [{ ...EUR, code: 'eur' }] });

		expect(config?.currencies.map(({ code }) => code)).toEqual(['EUR']);
	});

	it('drops a currency whose code is not three letters and keeps the ones it can read', () => {
		const config = readFormConfig({
			...RESPONSE,
			currencies: [{ ...EUR, code: 'EURO' }, { ...EUR, code: 42 }, 'USD', EUR]
		});

		expect(config?.currencies).toEqual([EUR]);
	});

	it('keeps the first of a currency served twice', () => {
		const config = readFormConfig({
			...RESPONSE,
			currencies: [EUR, { ...EUR, suggestedAmountsMinor: [9900] }]
		});

		expect(config?.currencies).toEqual([EUR]);
	});

	it.each([
		['an empty list', []],
		['no list', 'USD'],
		['only unreadable entries', [{ code: '' }]]
	])('refuses a config offering %s', (_, currencies) => {
		expect(readFormConfig({ ...RESPONSE, currencies })).toBeNull();
	});

	it('holds each currency’s presets to the form’s bounds', () => {
		const config = readFormConfig({
			...RESPONSE,
			currencies: [{ ...EUR, suggestedAmountsMinor: [100, 2000, 9_000_000] }]
		});

		expect(config?.currencies[0]?.suggestedAmountsMinor).toEqual([2000]);
	});

	const YEN = {
		...EUR,
		code: 'JPY',
		decimals: 0,
		minAmountMinor: 810,
		maxAmountMinor: 8_100_000,
		maxContributionMinor: 810_000,
		suggestedAmountsMinor: [4100, 8100],
		amountLabels: { '4100': 'Feeds a family' },
		methods: { card: {}, paypal: { maxRecurringTotalMinor: 99_999 } }
	};
	const offering = (...others: readonly unknown[]) =>
		readFormConfig({ ...RESPONSE, currencies: [...RESPONSE.currencies, ...others] });

	it('carries what a currency states of its own beside its presets and its price', () => {
		expect(offering(YEN)?.currencies[1]).toStrictEqual(YEN);
	});

	it('holds a currency’s presets to its own bounds where it has them', () => {
		const presets = [500, 4100, 9_000_000];
		expect(offering({ ...YEN, suggestedAmountsMinor: presets })?.currencies[1]).toMatchObject({
			suggestedAmountsMinor: [4100]
		});
	});

	// read past one of these, a gift is charged in another unit than the one typed, or taken at an
	// amount its currency refuses.
	it.each([
		['decimals that are not a whole number', { decimals: 1.5 }],
		['more decimals than any currency has', { decimals: 5 }],
		['a smallest gift that is no amount', { minAmountMinor: '810' }],
		['a smallest gift past the largest', { minAmountMinor: 9_000_000 }]
	])('drops a currency with %s', (_, over) => {
		expect(offering({ ...YEN, ...over })?.currencies.map(({ code }) => code)).toEqual(['USD']);
	});

	it('keeps a rail whose limit is unreadable, with no limit', () => {
		const methods = { card: { maxTotalMinor: 'none' }, cheque: {} };
		expect(offering({ ...YEN, methods })?.currencies[1]?.methods).toEqual({ card: {} });
	});

	it('opens on the currency named where the form offers it, and on its own otherwise', () => {
		const opening = (openingCurrency: unknown) =>
			readFormConfig({ ...RESPONSE, currencies: [...RESPONSE.currencies, YEN], openingCurrency })
				?.openingCurrency;

		expect(opening('jpy')).toBe('JPY');
		expect(opening('GBP')).toBeUndefined();
		expect(opening(undefined)).toBeUndefined();
	});
});

/** a fiscal sponsor as the response names one, its `ein` the one `RESPONSE` states. */
const SPONSOR = { legalName: 'Better Giving Fiscal Sponsorship Inc.', ein: '12-3456789' };

/** a contribution offered beside it, starting on the middle rate. */
const CONTRIBUTION = { options: [0.05, 0.1, 0.15], startsAt: 0.1 };

describe('a fiscal sponsor and the contribution offered beside it', () => {
	it('reads a config naming neither exactly as it read before either existed', () => {
		expect(readFormConfig(RESPONSE)).toStrictEqual({
			formId: 'frm_a8x2k9',
			providers: [{ name: 'stripe', publishableKey: 'pk_test_x' }],
			currencies: [
				{
					code: 'USD',
					suggestedAmountsMinor: [2500, 10_000],
					feeRules: { card: { percent: 0.029, fixedMinor: 30 } }
				}
			],
			minAmountMinor: 500,
			maxAmountMinor: 5_000_000,
			frequencies: ['one_time', 'monthly'],
			paymentMethods: ['card', 'apple_pay'],
			feeCoverage: 'optional',
			locale: 'en-US',
			orgLegalName: 'Acme Relief Fund',
			ein: '12-3456789',
			deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
		});
	});

	it('reads a sponsor and its contribution', () => {
		const config = readFormConfig({ ...RESPONSE, sponsor: SPONSOR, contribution: CONTRIBUTION });

		expect(config?.sponsor).toStrictEqual(SPONSOR);
		expect(config?.contribution).toStrictEqual(CONTRIBUTION);
	});

	// the legal identity a gift is solicited under: `ein` and `deductibilityStatement` are the
	// sponsor's where one is present, so a sponsor that cannot be read leaves them naming an entity the
	// form does not, and the config is refused rather than drawn.
	it.each([
		['a sponsor that is not a record', 'Better Giving Fiscal Sponsorship Inc.'],
		['a sponsor that is null', null],
		['a sponsor with a blank legal name', { ...SPONSOR, legalName: '  ' }],
		['a sponsor with no legal name', { ein: SPONSOR.ein }],
		['a sponsor with no ein', { legalName: SPONSOR.legalName }],
		['a sponsor whose ein is not the config’s', { ...SPONSOR, ein: '98-7654321' }]
	])('refuses a config carrying %s', (_, sponsor) => {
		expect(readFormConfig({ ...RESPONSE, sponsor, contribution: CONTRIBUTION })).toBeNull();
		expect(readFormConfig({ ...RESPONSE, sponsor })).toBeNull();
	});

	it('states the sponsor’s ein as the config’s own, whatever padding either arrived with', () => {
		const config = readFormConfig({
			...RESPONSE,
			ein: ' 12-3456789 ',
			sponsor: { ...SPONSOR, ein: '12-3456789' }
		});

		expect(config?.sponsor?.ein).toBe(config?.ein);
	});

	it('reads a sponsor whose ein is the config’s number written another way', () => {
		const config = readFormConfig({ ...RESPONSE, sponsor: { ...SPONSOR, ein: '123456789' } });

		expect(config?.sponsor).toStrictEqual(SPONSOR);
		expect(config?.sponsor?.ein).toBe(config?.ein);
	});

	it.each([
		['a different number', { ...SPONSOR, ein: '12-3456780' }],
		['a number with a digit more', { ...SPONSOR, ein: '12-34567890' }]
	])('refuses a config whose sponsor ein is %s from the config’s', (_, sponsor) => {
		expect(readFormConfig({ ...RESPONSE, sponsor })).toBeNull();
	});

	it('refuses a sponsor and a config whose eins hold no digits to compare', () => {
		const sponsor = { ...SPONSOR, ein: 'pending' };

		expect(readFormConfig({ ...RESPONSE, ein: 'pending', sponsor })).toBeNull();
	});

	it('reads a sponsor’s legal name with its padding trimmed', () => {
		const config = readFormConfig({
			...RESPONSE,
			sponsor: { ...SPONSOR, legalName: `  ${SPONSOR.legalName}  ` }
		});

		expect(config?.sponsor?.legalName).toBe(SPONSOR.legalName);
	});

	it('reads a sponsor whose ein is the config’s with the padding trimmed', () => {
		const config = readFormConfig({ ...RESPONSE, sponsor: { ...SPONSOR, ein: ' 12-3456789 ' } });

		expect(config?.sponsor).toStrictEqual(SPONSOR);
	});

	it('reads a sponsor served with no contribution as asking for none', () => {
		const config = readFormConfig({ ...RESPONSE, sponsor: SPONSOR });

		expect(config?.sponsor).toStrictEqual(SPONSOR);
		expect(config).not.toHaveProperty('contribution');
	});

	it('drops a contribution served with no sponsor to receive it, and still loads', () => {
		const config = readFormConfig({ ...RESPONSE, contribution: CONTRIBUTION });

		expect(config).not.toBeNull();
		expect(config).not.toHaveProperty('contribution');
	});

	it.each([
		['rates that are not a list', { options: '0.1' }],
		['no rates at all', { options: [] }],
		['a rate above the whole gift', { options: [0.1, 1.5] }],
		['a negative rate', { options: [-0.05, 0.1] }],
		['a rate that is not a number', { options: [0.1, '0.15'] }],
		['a rate that is not finite', { options: [0.1, Number.NaN] }],
		['a starting rate it does not offer', { options: [0.05, 0.1], startsAt: 0.2 }]
	])('drops a contribution with %s whole and keeps the sponsor', (_, contribution) => {
		const config = readFormConfig({ ...RESPONSE, sponsor: SPONSOR, contribution });

		expect(config?.sponsor).toStrictEqual(SPONSOR);
		expect(config).not.toHaveProperty('contribution');
	});

	it('reads a contribution with no starting rate as one that starts off, adding no key', () => {
		const config = readFormConfig({
			...RESPONSE,
			sponsor: SPONSOR,
			contribution: { options: [0, 0.1] }
		});

		expect(config?.contribution).toStrictEqual({ options: [0, 0.1] });
	});

	it('reads a starting rate of 0 as the rate the row starts on, when 0 is one of its options', () => {
		const config = readFormConfig({
			...RESPONSE,
			sponsor: SPONSOR,
			contribution: { options: [0, 0.1], startsAt: 0 }
		});

		expect(config?.contribution).toStrictEqual({ options: [0, 0.1], startsAt: 0 });
	});

	it('reads a rate of exactly 1 as a rate, and 0 as one too', () => {
		const config = readFormConfig({
			...RESPONSE,
			sponsor: SPONSOR,
			contribution: { options: [0, 0.5, 1], startsAt: 1 }
		});

		expect(config?.contribution).toStrictEqual({ options: [0, 0.5, 1], startsAt: 1 });
	});

	it('drops a contribution whose starting rate is null, which is no option it offers', () => {
		const config = readFormConfig({
			...RESPONSE,
			sponsor: SPONSOR,
			contribution: { options: [0.05, 0.1], startsAt: null }
		});

		expect(config?.sponsor).toStrictEqual(SPONSOR);
		expect(config).not.toHaveProperty('contribution');
	});

	it('keeps an absent starting rate absent, and does not read it as null', () => {
		const absent = readFormConfig({
			...RESPONSE,
			sponsor: SPONSOR,
			contribution: { options: [0.05, 0.1] }
		});

		expect(absent?.contribution).toStrictEqual({ options: [0.05, 0.1] });
		expect(absent?.contribution).not.toHaveProperty('startsAt');
	});
});

describe('askDonorAddress', () => {
	it('carries boolean true through and omits false, missing, or non-boolean values', () => {
		expect(readFormConfig(withField('askDonorAddress', true))?.askDonorAddress).toBe(true);
		expect(readFormConfig(withField('askDonorAddress', false))).not.toHaveProperty(
			'askDonorAddress'
		);
		expect(readFormConfig(RESPONSE)).not.toHaveProperty('askDonorAddress');
		expect(readFormConfig(withField('askDonorAddress', 'true'))).not.toHaveProperty(
			'askDonorAddress'
		);
	});
});
