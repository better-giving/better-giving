import { describe, expect, it } from 'vitest';
import {
	estimateDeductedFee,
	estimateFee,
	estimateWithContribution,
	feeRuleIn,
	MAX_FEE_PERCENT,
	reconcile,
	RECONCILIATION_KINDS,
	RECONCILIATION_LABELS
} from './fee';
import type { FeeRule, FeeRules, FormCurrency } from './v1';

// node pool, no browser and no Stripe — the whole point of keeping the fee arithmetic in a
// module of its own. Every claim below is decidable from two numbers and a rule.

/** Stripe's ordinary US card price at the time of writing; the shape matters, not the rate. */
const CARD: FeeRule = { percent: 0.029, fixedMinor: 30 };

/** Stripe's US bank-debit price at the time of writing: 0.8% capped at $5.00, no flat charge. */
const ACH: FeeRule = { percent: 0.008, fixedMinor: 0, capMinor: 500 };

/** a donor-advised fund grant through Chariot: 2.9%, no flat charge, granted in whole dollars. */
const DAF: FeeRule = { percent: 0.029, fixedMinor: 0, roundUpMinor: 100 };

/** unwraps an estimate that must have been computable, reporting the rule if it was not. */
function estimated(amountMinor: number, rule: FeeRule) {
	const estimate = estimateFee(amountMinor, rule);
	if (estimate === null) {
		throw new Error(`expected ${amountMinor} under ${JSON.stringify(rule)} to be estimable`);
	}
	return estimate;
}

/**
 * the gross-up an estimate is measured against, in integers with no float anywhere in it.
 *
 * `ceil((amount + fixed) / (1 - percent))` computed in BigInt at the rate's six-decimal
 * resolution — an oracle the binary-float quotient cannot agree with by accident.
 */
function exactCeiling(amountMinor: number, rule: FeeRule): bigint {
	const scale = 1_000_000n;
	const numerator = BigInt(amountMinor + rule.fixedMinor) * scale;
	const denominator = scale - BigInt(Math.round(rule.percent * 1_000_000));
	const quotient = numerator / denominator;
	return numerator % denominator === 0n ? quotient : quotient + 1n;
}

describe('estimateFee', () => {
	it('grosses the total up so the org nets the amount the donor chose', () => {
		// the formula is the point and it is not `amount * percent + fixed`. The processor
		// charges its percentage on the total it captures, so a fee added on top is itself
		// charged for. Solving total = amount + total*percent + fixed gives
		// total = (amount + fixed) / (1 - percent) — and the naive version leaves the org
		// short by percent*fee on every gift, forever, in a direction nobody audits.
		//
		// $25.00 at 2.9% + 30c: (2500 + 30) / 0.971 = 2605.56… → 2606.
		const estimate = estimated(2500, CARD);
		expect(estimate.totalMinor).toBe(2606);
		expect(estimate.feeMinor).toBe(106);
	});

	it('rounds the total up, never down, so the shortfall is never the org’s', () => {
		// a half-cent rounded down is an underpayment the org absorbs silently on every gift.
		// Rounding up costs the donor at most one minor unit and keeps the invariant that what
		// the org receives is at least what the donor chose to give.
		const { totalMinor, feeMinor } = estimated(2500, CARD);
		const chargedByProcessor = Math.round(totalMinor * CARD.percent) + CARD.fixedMinor;
		expect(totalMinor - chargedByProcessor).toBeGreaterThanOrEqual(2500);
		expect(feeMinor).toBe(totalMinor - 2500);
	});

	it('charges the flat part alone when the rule has no percentage', () => {
		// a rail priced as a flat charge — ACH is commonly capped this way — must not divide by
		// anything, and the arithmetic has to degrade to plain addition rather than to a
		// special case somebody forgets to write.
		expect(estimated(10_000, { percent: 0, fixedMinor: 500 })).toEqual({
			feeMinor: 500,
			totalMinor: 10_500
		});
	});

	it('prices a rule with no cap exactly as it always did', () => {
		// the cap is an addition to `FeeRule` in a contract that may only be added to, so the
		// rails that carry no cap have to be untouched by it — an absent bound is not a bound of
		// zero, and reading it as one would make every card fee the flat charge alone.
		expect(estimated(2500, CARD)).toEqual({ feeMinor: 106, totalMinor: 2606 });
		expect(estimated(2500, { percent: 0.008, fixedMinor: 0 }).totalMinor).toBe(2521);
	});

	it('agrees with an uncapped rule on every gift below the cap', () => {
		// a cap that is never reached must not move a single number. the two rules differ only in
		// the bound, so any disagreement here is the cap leaking into arithmetic it does not
		// govern.
		const uncapped: FeeRule = { percent: ACH.percent, fixedMinor: ACH.fixedMinor };
		for (const amountMinor of [100, 2500, 10_000, 50_000, 61_999, 62_000]) {
			expect(estimated(amountMinor, ACH)).toEqual(estimated(amountMinor, uncapped));
		}
	});

	it('stops the proportional part at the cap once the gift is large enough to reach it', () => {
		// the rule this exists for: Stripe's US bank debit is 0.8% capped at $5.00, so past the
		// cap the fee is flat and the total is the gift plus the cap. an uncapped gross-up quotes
		// 0.8% of the whole gift — $8.00 on a $1000 donation against the $5.00 actually taken —
		// which is an over-collection stated on the screen that asks for money.
		expect(estimated(100_000, ACH)).toEqual({ feeMinor: 500, totalMinor: 100_500 });
		// the point the cap starts binding: 0.8% of a $625 charge is exactly $5.00, so $620 net
		// is the last gift the uncapped gross-up and the capped one agree on.
		expect(estimated(62_000, ACH).totalMinor).toBe(62_500);
		expect(estimated(62_001, ACH)).toEqual({ feeMinor: 500, totalMinor: 62_501 });
	});

	it('adds the flat charge above the cap rather than inside it', () => {
		// the cap bounds the proportional part alone. read as a bound on the whole fee it would
		// quote under what the processor takes on a rail priced with both, and the difference is
		// a shortfall the org absorbs.
		expect(estimated(100_000, { percent: 0.008, fixedMinor: 30, capMinor: 500 })).toEqual({
			feeMinor: 530,
			totalMinor: 100_530
		});
	});

	it('never asks a donor covering the fee for more than the capped fee', () => {
		// the fee-coverage path is the one that spends the donor's money, so the bound is
		// asserted over a spread rather than at the one amount somebody had in mind — and with
		// the org still whole at every point, because a cap the gross-up honoured by undercharging
		// would move the shortfall onto the org instead of the donor.
		for (const amountMinor of [100, 62_000, 62_001, 100_000, 1_000_000, 250_000_000]) {
			const { feeMinor, totalMinor } = estimated(amountMinor, ACH);
			expect(feeMinor).toBeLessThanOrEqual(500 + ACH.fixedMinor);
			const chargedByProcessor =
				Math.min(Math.round(totalMinor * ACH.percent), 500) + ACH.fixedMinor;
			expect(totalMinor - chargedByProcessor).toBeGreaterThanOrEqual(amountMinor);
		}
	});

	it('lands on the exact ceiling with a cap present, not one minor unit above it', () => {
		// the fixed-point arithmetic the gross-up is computed on is what puts 7% of 465 at 500
		// rather than at 501, and a cap must not reintroduce the float path it exists to avoid:
		// both numbers the cap chooses between are integers, so the choice adds no rounding of
		// its own. the cent is not the point — a total one above the server's exact answer makes
		// the confirm screen report an adjustment over a difference that was never there.
		expect(estimated(465, { percent: 0.07, fixedMinor: 0, capMinor: 500 }).totalMinor).toBe(500);
		expect(estimated(435, { percent: 0.07, fixedMinor: 30, capMinor: 500 }).totalMinor).toBe(500);
	});

	it('reports no estimate for a cap that is not a non-negative amount', () => {
		// a malformed bound is a misconfigured rule, and it degrades the way every other one
		// does: no fee line, the authoritative quote is the only number the donor is shown.
		expect(estimateFee(100_000, { percent: 0.008, fixedMinor: 0, capMinor: -500 })).toBeNull();
		expect(
			estimateFee(100_000, { percent: 0.008, fixedMinor: 0, capMinor: Number.NaN })
		).toBeNull();
		// a cap of nothing is a price: the rail takes its flat charge and no proportion at all.
		expect(estimated(100_000, { percent: 0.008, fixedMinor: 30, capMinor: 0 })).toEqual({
			feeMinor: 30,
			totalMinor: 100_030
		});
	});

	// thirty US cents and a five-dollar cap at a day's rate are parts of a yen: rounded first, the fee
	// comes out a yen off the one the server takes.
	it('takes a flat charge and a cap with parts of a unit as they stand, and rounds the fee once', () => {
		// (8,100 + 48.6) / 0.971 = 8,391.97.
		expect(estimated(8_100, { percent: 0.029, fixedMinor: 48.6 })).toEqual({
			feeMinor: 292,
			totalMinor: 8_392
		});
		expect(estimated(1_000_000, { percent: 0.008, fixedMinor: 0, capMinor: 810.4 })).toEqual({
			feeMinor: 811,
			totalMinor: 1_000_811
		});
	});

	// the largest gift taken, in hundredths of a rupiah.
	it('prices a gift in a currency worth little to the unit', () => {
		const gift = 83_000_000_000;
		const { feeMinor, totalMinor } = estimated(gift, { percent: 0.029, fixedMinor: 498_000.5 });
		expect(totalMinor).toBe(gift + feeMinor);
		expect(feeMinor).toBe(2_479_400_619);
	});

	it('rounds a covered fee up to the rule’s step', () => {
		// $50.00 grosses up to $51.50, a $1.50 fee, rounded up to $2.00 because a fund grants whole
		// dollars.
		expect(estimated(5000, DAF)).toEqual({ feeMinor: 200, totalMinor: 5200 });
		// $100.00 grosses up to $102.99.
		expect(estimated(10_000, DAF)).toEqual({ feeMinor: 300, totalMinor: 10_300 });
	});

	it('reports no estimate rather than a number when the rule cannot be grossed up', () => {
		// a processor that takes 100% has no gross-up: the equation's denominator is zero and
		// every larger percentage inverts the sign, which would put a negative fee on the screen
		// asking for money. This is misconfiguration, and the honest response is to show no
		// estimate at all and let the authoritative quote be the only number the donor sees —
		// never to throw, because a donation form that throws on load stops donations.
		expect(estimateFee(2500, { percent: 1, fixedMinor: 0 })).toBeNull();
		expect(estimateFee(2500, { percent: 1.5, fixedMinor: 0 })).toBeNull();
		expect(estimateFee(2500, { percent: -0.1, fixedMinor: 0 })).toBeNull();
	});

	it('lands on the exact ceiling rather than one minor unit above it', () => {
		// both of these gross up to exactly 500, and a binary-float quotient puts both at 501.
		// The cent is not the point: a total one above the server's exact answer makes every gift
		// at such a rate reconcile as `adjusted`, so the confirm screen tells the donor the total
		// changed over a difference that was never there.
		expect(estimated(465, { percent: 0.07, fixedMinor: 0 }).totalMinor).toBe(500);
		expect(estimated(435, { percent: 0.07, fixedMinor: 30 }).totalMinor).toBe(500);
	});

	it('never totals below the exact ceiling, so the org is never short', () => {
		// the invariant the rounding exists for, over a spread rather than over the one rate
		// somebody had in mind — a half minor unit rounded down is an underpayment the org absorbs
		// silently, on every gift, in the direction nobody audits.
		for (const percent of [0, 0.008, 0.029, 0.035, 0.07, 0.199, 0.5]) {
			for (const fixedMinor of [0, 30, 500]) {
				for (const amountMinor of [435, 465, 500, 999, 2500, 10_000, 123_457, 5_000_000]) {
					const rule = { percent, fixedMinor };
					expect(BigInt(estimated(amountMinor, rule).totalMinor)).toBeGreaterThanOrEqual(
						exactCeiling(amountMinor, rule)
					);
				}
			}
		}
	});

	it('reports no estimate at all when the config published no rule for the rail', () => {
		// `feeRules` arrives as untrusted JSON keyed by rail, and a response missing one key hands
		// this function `undefined` through a type that says otherwise. Answering `null` is what
		// keeps that from being a TypeError thrown inside a state transition — which stops the
		// whole form rather than one fee line, leaving a live-looking button on a frozen page.
		expect(estimateFee(2500, undefined)).toBeNull();
	});

	it('refuses a rate no processor charges rather than producing a garbage total', () => {
		// the arithmetic degrades long before the denominator reaches zero: at rates approaching 1
		// the gross-up divides by almost nothing, and `1 - Number.EPSILON` put 4503599627370496000
		// minor units on the screen that asks for money. Above the ceiling the estimate is
		// withheld and the authoritative quote is the only number the donor sees, which is the
		// same degradation an absent rule gets.
		expect(estimateFee(2500, { percent: 1 - Number.EPSILON, fixedMinor: 0 })).toBeNull();
		expect(estimateFee(2500, { percent: 0.9, fixedMinor: 0 })).toBeNull();
		// the boundary is read off the constant rather than off a copy of its value, so raising
		// the ceiling moves this test with it instead of leaving it asserting a retired rate.
		expect(estimateFee(2500, { percent: MAX_FEE_PERCENT * 1.02, fixedMinor: 0 })).toBeNull();
		// the ceiling itself is still a price.
		expect(estimateFee(2500, { percent: MAX_FEE_PERCENT, fixedMinor: 0 })).not.toBeNull();
	});

	it('reports no estimate for an amount that is not a positive whole minor unit', () => {
		// `2500.5` cents is not money, and the one place a float can enter is a host page
		// setting an attribute. Refusing here keeps the fraction from compounding through the
		// gross-up into a total nobody can reconcile.
		expect(estimateFee(0, CARD)).toBeNull();
		expect(estimateFee(-2500, CARD)).toBeNull();
		expect(estimateFee(2500.5, CARD)).toBeNull();
		expect(estimateFee(Number.NaN, CARD)).toBeNull();
	});
});

describe('estimateDeductedFee', () => {
	it('takes the fee out of the gift rather than adding it on top', () => {
		// the opposite quantity from the gross-up, and the whole reason this function exists: what
		// the processor deducts from the gift is `min(proportional, cap) + fixed` on the gift itself,
		// never solved against a total the fee is part of. $50.00 at 2.9% + 30c leaves $48.25, where
		// the gross-up of the same gift would have charged the donor $51.81.
		expect(estimateDeductedFee(5000, CARD)).toEqual({ feeMinor: 175, netMinor: 4825 });
	});

	it('rounds a deducted fee up to the rule’s step', () => {
		// 2.9% of $50.00 is $1.45 and of $100.00 is $2.90; each goes up to the next whole dollar.
		expect(estimateDeductedFee(5000, DAF)).toEqual({ feeMinor: 200, netMinor: 4800 });
		expect(estimateDeductedFee(10_000, DAF)).toEqual({ feeMinor: 300, netMinor: 9700 });
		// 2.9% of $3448.28 is $100.00012: a fraction of a cent past a step is still past it.
		expect(estimateDeductedFee(344_828, DAF)).toEqual({ feeMinor: 10_100, netMinor: 334_728 });
	});

	it('leaves a fee already on a step where it is, on both readings', () => {
		// 20% of $4.00 grosses up to exactly $1.00, and 2% of $100.00 deducts exactly $2.00.
		const stepped: FeeRule = { percent: 0.2, fixedMinor: 0, roundUpMinor: 100 };
		expect(estimateFee(400, stepped)).toEqual({ feeMinor: 100, totalMinor: 500 });
		expect(estimateFee(401, stepped)).toEqual({ feeMinor: 200, totalMinor: 601 });
		expect(estimateDeductedFee(10_000, { ...stepped, percent: 0.02 })).toEqual({
			feeMinor: 200,
			netMinor: 9800
		});
	});

	it('splits a covered total back into the gift it was grossed up from', () => {
		// the quote endpoint splits a fund's grant back into its gift and fee (`splitGrant` in the app's
		// src/lib/server/donations/quote.ts), so a rounded fee that crossed another step on the larger
		// total would record the gift a whole step short.
		for (let amountMinor = 100; amountMinor <= 20_000; amountMinor += 37) {
			const { totalMinor } = estimated(amountMinor, DAF);
			expect(estimateDeductedFee(totalMinor, DAF)?.netMinor).toBe(amountMinor);
		}
	});

	it('stops the proportional part at the cap, and leaves it alone below one', () => {
		// the same bound the gross-up honours, applied to the gift rather than to a total: 0.8% of
		// $1000.00 is $8.00 and the rail takes $5.00. read as a bound on the whole fee it would also
		// swallow the flat charge, so the flat part is added above it here as it is there.
		expect(estimateDeductedFee(100_000, ACH)).toEqual({ feeMinor: 500, netMinor: 99_500 });
		expect(estimateDeductedFee(100_000, { percent: 0.008, fixedMinor: 30, capMinor: 500 })).toEqual(
			{ feeMinor: 530, netMinor: 99_470 }
		);
		// below the cap the bound must not move a single number — an absent bound is not a bound of
		// zero, and a capped rule and an uncapped one price the same gift identically here.
		expect(estimateDeductedFee(5000, ACH)).toEqual({ feeMinor: 40, netMinor: 4960 });
		expect(estimateDeductedFee(5000, { percent: 0.008, fixedMinor: 0 })).toEqual({
			feeMinor: 40,
			netMinor: 4960
		});
	});

	it('rounds the proportional part to nearest rather than up, and takes a half upwards', () => {
		// the gross-up rounds up because a half rounded down is a shortfall the org absorbs on a gift
		// the donor believed they had covered. this number is charged to nobody, so nearest is the
		// reading wrong by the least — and 2.9% of $25.00 is exactly 72.5 minor units, which is the
		// half that decides it. rounding up would state 73 for the wrong reason and rounding down 72.
		expect(estimateDeductedFee(2500, CARD)?.feeMinor).toBe(103);
		// and it is genuinely to nearest rather than up: 2.9% of $10.00 is 29 exactly, and of $10.10
		// is 29.29 — which rounds down to 29 where a ceiling would state 30.
		expect(estimateDeductedFee(1000, CARD)?.feeMinor).toBe(59);
		expect(estimateDeductedFee(1010, CARD)?.feeMinor).toBe(59);
	});

	it('reports no deduction where the fee would leave the org nothing', () => {
		// a gift smaller than the flat charge prices to a fee larger than the gift, and the row would
		// state an org receiving a negative amount. `minAmountMinor` is a per-form figure with a floor
		// of one minor unit (`config.ts`), so this is a configuration rather than an impossibility —
		// and no figure is the honest reading of a price the gift cannot carry.
		expect(estimateDeductedFee(30, CARD)).toBeNull();
		expect(estimateDeductedFee(29, CARD)).toBeNull();
		// the first gift that carries its own price, and the proportional part is a whole minor unit
		// by then: 2.9% of 32 rounds to 1 on top of the 30 flat.
		expect(estimateDeductedFee(32, CARD)).toEqual({ feeMinor: 31, netMinor: 1 });
	});

	it('holds that floor alone, where the gross-up still prices the same gift', () => {
		// the one degradation the two readings do not share, and it is deliberate. the predicate they
		// do share is misconfiguration; this floor is a priceable rule meeting a gift it cannot be
		// taken out of, which is a fact about the deduction and not about the rule. covering the fee
		// on that gift is a real charge a donor can be asked for, and withholding it would take a
		// chargeable figure off the row — and, through `estimate`, route the gift past the
		// reconciliation that measures authority's total against what the donor was shown.
		expect(estimateDeductedFee(30, CARD)).toBeNull();
		expect(estimateFee(30, CARD)).toEqual({ feeMinor: 32, totalMinor: 62 });
	});

	it('withholds the deduction on every degradation the gross-up withholds on', () => {
		// the two readings of the fee row share one predicate, so a misconfigured rule takes both
		// figures off the row together. a donor shown one and not the other reads a row that
		// contradicts itself — the switch says the org pays a fee that the row says does not exist.
		for (const [amountMinor, rule] of [
			[5000, undefined],
			[0, CARD],
			[-5000, CARD],
			[5000.5, CARD],
			[Number.NaN, CARD],
			[5000, { percent: 1, fixedMinor: 0 }],
			[5000, { percent: -0.1, fixedMinor: 0 }],
			[5000, { percent: MAX_FEE_PERCENT * 1.02, fixedMinor: 0 }],
			[5000, { percent: 0.029, fixedMinor: -30 }],
			[5000, { percent: 0.029, fixedMinor: Number.NaN }],
			[5000, { percent: 0.008, fixedMinor: 0, capMinor: -500 }],
			[5000, { percent: 0.029, fixedMinor: 0, roundUpMinor: 0 }],
			[5000, { percent: 0.029, fixedMinor: 0, roundUpMinor: -100 }],
			[5000, { percent: 0.029, fixedMinor: 0, roundUpMinor: 0.5 }],
			[5000, { percent: 0.029, fixedMinor: 0, roundUpMinor: Number.NaN }]
		] as const) {
			expect(estimateDeductedFee(amountMinor, rule)).toBeNull();
			expect(estimateFee(amountMinor, rule)).toBeNull();
		}
		// and the ceiling itself is still a price on both readings.
		expect(estimateDeductedFee(5000, { percent: MAX_FEE_PERCENT, fixedMinor: 0 })).not.toBeNull();
	});
});

describe('reconcile', () => {
	it('reports the total as estimated when authority charges the figure that was shown', () => {
		// the ordinary case, and it still gets a name rather than a null: "this is what you were
		// shown" is a claim, not the absence of one.
		const result = reconcile(estimated(2500, CARD), { feeMinor: 106, totalMinor: 2606 }, 2606);
		expect(result.kind).toBe('as_estimated');
		expect(result.totalMinor).toBe(2606);
	});

	it('states the difference when authority disagrees, rather than overwriting it', () => {
		// the state the correction screen exists for. The rule is a published rate; the server
		// knows the real one, and the day Stripe prices a method differently the two disagree.
		// A silent overwrite means a donor pressed Donate under a total of $26.06 and was charged
		// $26.50 — so the difference is carried, signed, and said out loud.
		const result = reconcile(estimated(2500, CARD), { feeMinor: 150, totalMinor: 2650 }, 2606);
		expect(result).toEqual({
			kind: 'adjusted',
			shownTotalMinor: 2606,
			totalMinor: 2650,
			deltaMinor: 44
		});
	});

	it('signs the delta so a total that fell is distinguishable from one that rose', () => {
		// a cheaper-than-estimated total is still an adjustment — the donor is owed the same
		// sentence — but "we corrected this down" and "we corrected this up" are not the same
		// news, and an absolute delta would render them identically.
		const result = reconcile(estimated(2500, CARD), { feeMinor: 80, totalMinor: 2580 }, 2606);
		expect(result.kind).toBe('adjusted');
		expect(result).toMatchObject({ deltaMinor: -26 });
	});

	it('reports an unestimated total when the donor was never shown an estimate', () => {
		// a declined fee, a rail with no published rule and an unusable one all reach this function
		// with no estimate to compare against. Calling that `as_estimated` would be a lie about a
		// number nobody saw, so it is its own kind.
		const result = reconcile(null, { feeMinor: 0, totalMinor: 2500 }, 2500);
		expect(result.kind).toBe('unestimated');
		expect(result.totalMinor).toBe(2500);
	});

	// the discriminator, asserted on its own rather than inferred from the four cases above: the
	// kind is decided by what the donor saw and never by whether an estimate happened to exist. a
	// rule keyed off the estimate would put a correction screen in front of every donor who
	// declined the fee — which is an ordinary gift, not an edge.
	it('is decided by the figure the donor saw, not by whether there was an estimate', () => {
		// no estimate and the gift itself as the total, charged exactly: nothing to correct.
		expect(reconcile(null, { feeMinor: 0, totalMinor: 5000 }, 5000).kind).toBe('unestimated');
		// no estimate and a total that moved anyway — an unusable fee rule under a donor who is
		// covering it. the donor saw $50.00 and is being charged $51.75, which is a correction.
		expect(reconcile(null, { feeMinor: 175, totalMinor: 5175 }, 5000)).toEqual({
			kind: 'adjusted',
			shownTotalMinor: 5000,
			totalMinor: 5175,
			deltaMinor: 175
		});
	});
});

describe('the reconciliation vocabulary', () => {
	it('names every kind a reconciliation can be in', () => {
		// keyed by the union rather than by `string`, so a fourth kind is a type error here
		// rather than silence on the screen that states the money.
		for (const kind of RECONCILIATION_KINDS) {
			expect(RECONCILIATION_LABELS[kind]).toBeTypeOf('string');
		}
		expect(RECONCILIATION_KINDS).toHaveLength(3);
	});
});

describe('a gift with a contribution to the sponsor beside it', () => {
	it('is the gift’s own estimate when the contribution is nothing', () => {
		// $50.00 on a card grosses up to $51.81: (5000 + 30) / 0.971 = 5180.2, rounded up.
		expect(estimateWithContribution(5000, 0, CARD)).toStrictEqual({
			giftFeeMinor: 181,
			contributionFeeMinor: 0,
			totalMinor: 5181
		});
	});

	/** a proportion and nothing else. */
	const PERCENT_ONLY: FeeRule = { percent: 0.05, fixedMinor: 0 };

	it.each([
		// 1000 / 0.95 = 1052.6 → 1053; 1100 / 0.95 = 1157.9 → 1158
		['a percentage alone', PERCENT_ONLY, 1000, 100, { gift: 53, contribution: 5, total: 1158 }],
		// 5030 / 0.971 = 5180.2 → 5181; 5530 / 0.971 = 5695.2 → 5696
		['a flat charge beside it', CARD, 5000, 500, { gift: 181, contribution: 15, total: 5696 }],
		// past the cap both fees are the cap, so the contribution adds nothing to it
		['a capped percentage', ACH, 100_000, 10_000, { gift: 500, contribution: 0, total: 110_500 }],
		// the figures below are worked by hand, so the split is held to numbers `estimateFee` did not
		// produce. the cap binds at 500 / 0.008 = 62 500: 5000 / 0.992 = 5040.3 → 5041, a fee of 41, and
		// 80 000 / 0.992 = 80 645.2 → 80 646 is past 80 000 + 500, so the sum's fee is the cap, 500, and
		// the contribution's part is the 459 the gift's own fee left under it.
		[
			'a gift under the cap whose sum with the contribution goes over it',
			ACH,
			5000,
			75_000,
			{ gift: 41, contribution: 459, total: 80_500 }
		],
		// 10 030 / 0.971 = 10 329.6 → 10 330; 12 030 / 0.971 = 12 389.3 → 12 390
		[
			'a flat charge on a larger gift',
			CARD,
			10_000,
			2000,
			{ gift: 330, contribution: 60, total: 12_390 }
		],
		// 10 000 / 0.971 = 10 298.7 → 10 300; 10 050 / 0.971 = 10 350.2 → 10 400
		[
			'a contribution holding cents, its total rounded up to the step',
			DAF,
			10_000,
			50,
			{ gift: 300, contribution: 50, total: 10_400 }
		],
		// 2500 / 0.971 = 2574.7 → 2600; 2510 / 0.971 = 2585 → 2600, whose fee is 90 against the gift's 100
		[
			'a contribution that fills what the gift alone rounded up',
			DAF,
			2500,
			10,
			{ gift: 90, contribution: 0, total: 2600 }
		]
	])('splits the fee under %s', (_, rule, gift, contribution, expected) => {
		expect(estimateWithContribution(gift, contribution, rule)).toStrictEqual({
			giftFeeMinor: expected.gift,
			contributionFeeMinor: expected.contribution,
			totalMinor: expected.total
		});
	});

	it.each([
		['a percentage alone', PERCENT_ONLY],
		['a percentage and a flat charge', CARD],
		['a capped percentage', ACH],
		['a total rounded up to a step', DAF]
	])('covers gift and contribution in full under %s, neither part negative', (_, rule) => {
		for (const gift of [100, 2500, 5000, 99_999, 1_000_000]) {
			for (const contribution of [1, 250, 1500, 75_000]) {
				const split = estimateWithContribution(gift, contribution, rule);
				if (split === null) throw new Error('priced nothing');
				const { giftFeeMinor, contributionFeeMinor, totalMinor } = split;
				// a fund's step is the whole dollars it grants in, and no part of what the processor keeps.
				const processorKeeps =
					Math.min(Math.round(totalMinor * rule.percent), rule.capMinor ?? Infinity) +
					rule.fixedMinor;

				expect(gift + contribution + giftFeeMinor + contributionFeeMinor).toBe(totalMinor);
				expect(giftFeeMinor).toBeGreaterThanOrEqual(0);
				expect(giftFeeMinor).toBeLessThanOrEqual(estimated(gift, rule).feeMinor);
				expect(contributionFeeMinor).toBeGreaterThanOrEqual(0);
				expect(totalMinor % (rule.roundUpMinor ?? 1)).toBe(0);
				expect(totalMinor - processorKeeps).toBeGreaterThanOrEqual(gift + contribution);
			}
		}
	});

	it.each([
		['no rule for the rail', 5000, 500, undefined],
		['a rate past the widest it treats as a price', 5000, 500, { percent: 0.6, fixedMinor: 0 }],
		['a gift that is not a whole amount', 50.5, 500, CARD],
		['a negative contribution', 5000, -100, CARD],
		['a fractional contribution', 5000, 0.5, CARD],
		['a contribution that is not a number', 5000, Number.NaN, CARD],
		// the gift alone prices, and gift plus contribution is past what a number holds exactly.
		['a sum too large to price when the gift is not', 5000, Number.MAX_SAFE_INTEGER, CARD]
	])('says nothing on %s', (_, gift, contribution, rule) => {
		expect(estimateWithContribution(gift, contribution, rule)).toBeNull();
	});
});

describe('pricing in the currency the donor gives in', () => {
	/** dollars at the US card price, euros at a cheaper one, each total over nothing but card and bank. */
	const CURRENCIES: readonly FormCurrency[] = [
		{ code: 'USD', suggestedAmountsMinor: [], feeRules: { card: CARD, ach: ACH } as FeeRules },
		{
			code: 'EUR',
			suggestedAmountsMinor: [],
			feeRules: { card: { percent: 0.015, fixedMinor: 25 }, ach: ACH } as FeeRules
		}
	];

	it('prices a gift at the rule of the currency it is given in', () => {
		expect(estimateFee(10_000, feeRuleIn(CURRENCIES, 'USD', 'card'))).toEqual({
			feeMinor: 330,
			totalMinor: 10_330
		});
		expect(estimateFee(10_000, feeRuleIn(CURRENCIES, 'EUR', 'card'))).toEqual({
			feeMinor: 178,
			totalMinor: 10_178
		});
	});

	it('reads the currency code in either case', () => {
		expect(feeRuleIn(CURRENCIES, 'eur', 'card')).toEqual({ percent: 0.015, fixedMinor: 25 });
	});

	it('holds no price for a currency the form does not offer', () => {
		expect(feeRuleIn(CURRENCIES, 'GBP', 'card')).toBeUndefined();
	});

	it('holds no price for a rail in a currency it does not take, whatever the table says', () => {
		expect(feeRuleIn(CURRENCIES, 'EUR', 'ach')).toBeUndefined();
		expect(feeRuleIn(CURRENCIES, 'USD', 'ach')).toEqual(ACH);
	});
});
