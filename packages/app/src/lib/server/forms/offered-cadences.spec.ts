import { describe, expect, it } from 'vitest';
import { FREQUENCIES } from '@better-giving/form/v1';
import type {
	PaymentProvider,
	PaymentResult,
	ProcessorName,
	RecurringGiftStanding
} from '../payments/provider';
import { processorsOf, soleProcessor } from '../payments/processors.testing';
import { offeredCadences, readOfferedCadences } from './offered-cadences';

// how often a gift may repeat, away from anything that serves it.
//
// a node spec rather than a db one because nothing here touches the database (CLAUDE.md splits
// the projects by that), and the seam is the port, which is a value: a case that wants an account
// holding a usable product just says so. ./cadence-cache.spec.ts is the other half, which reads the edge cache.

/**
 * a port that answers the read arm from a script and refuses every other arm by name.
 *
 * `prepareRecurringGifts` throws rather than answering, which is what pins the difference this
 * module rests on: it is find-or-create, so a read that reached it would put a product on an
 * operator's account as a side effect of a donor loading a form.
 */
function port(
	read: PaymentResult<RecurringGiftStanding>,
	processor: ProcessorName = 'stripe'
): PaymentProvider {
	const unused = (name: string) => () => {
		throw new Error(`${name} is not part of reading how often a gift may repeat`);
	};
	return {
		processor,
		async readRecurringGiftProvision() {
			return read;
		},
		prepareRecurringGifts: unused('prepareRecurringGifts'),
		createRecurringGift: unused('createRecurringGift'),
		cancelRecurringGift: unused('cancelRecurringGift'),
		createIntent: unused('createIntent'),
		verifyEvent: unused('verifyEvent'),
		readSettlement: unused('readSettlement'),
		readApproval: unused('readApproval'),
		readRecurringGift: unused('readRecurringGift'),
		readReversal: unused('readReversal'),
		readAccountChargeability: unused('readAccountChargeability'),
		readRailSwitchboard: unused('readRailSwitchboard'),
		listWebhookEndpoints: unused('listWebhookEndpoints'),
		registerWebhookEndpoint: unused('registerWebhookEndpoint'),
		resubscribeWebhookEndpoint: unused('resubscribeWebhookEndpoint'),
		replaceWebhookEndpoint: unused('replaceWebhookEndpoint'),
		listWalletDomains: unused('listWalletDomains'),
		registerWalletDomain: unused('registerWalletDomain'),
		listPayableCoins: unused('listPayableCoins'),
		estimateCoinValue: unused('estimateCoinValue')
	};
}

const REFUSAL = {
	ok: false,
	reason: 'not_configured',
	detail: 'This deployment cannot take a payment: `STRIPE_SECRET_KEY` is not set.'
} as const;

describe('offeredCadences', () => {
	it('offers every cadence the wire names where the account holds a usable product', () => {
		expect(offeredCadences({ stripe: { state: 'ready' } })).toEqual([...FREQUENCIES]);
	});

	it('offers one-time alone where the account holds nothing', () => {
		expect(offeredCadences({ stripe: { state: 'absent' } })).toEqual(['one_time']);
	});

	/**
	 * an archived product cannot be charged against, so it offers what an absent one does.
	 *
	 * the two are separate standings and stay separate — `RecurringGiftStanding` in
	 * ../payments/provider.ts says why — and they agree here because what a donor may pick is
	 * decided by whether a repeating gift can be collected, which is false on both.
	 */
	it('offers one-time alone where the account holds an archived product', () => {
		expect(offeredCadences({ stripe: { state: 'archived' } })).toEqual(['one_time']);
	});

	/**
	 * a read nobody could make offers one-time alone, which is the narrow direction.
	 *
	 * a cadence offered and not chargeable is a donor picking Monthly and meeting a failure at the
	 * last step, on a page nobody here can see. one that is chargeable and not offered costs a
	 * donor nothing they can tell.
	 */
	it('offers one-time alone where the standing could not be read', () => {
		expect(offeredCadences({ stripe: { state: 'unreadable', detail: REFUSAL.detail } })).toEqual([
			'one_time'
		]);
	});

	/**
	 * the invariant that replaces `publishedConfig`'s refusal over an empty list.
	 *
	 * `readFormConfig` in packages/form/src/config.ts drops a config offering nothing, which is a donation
	 * form that renders nothing on a site nobody here can see — so no arm may answer with an empty
	 * list, and one-time is what every arm has in common.
	 */
	it('never answers with an empty list, and always offers one-time', () => {
		const provisions = [
			{ state: 'ready' },
			{ state: 'absent' },
			{ state: 'archived' },
			{ state: 'unreadable', detail: 'anything' }
		] as const;
		for (const provision of provisions) {
			expect(offeredCadences({ stripe: provision })).toContain('one_time');
		}
	});

	/**
	 * a deployment that can charge on no processor offers one-time alone.
	 *
	 * the fresh fork. the composition below is an intersection, and over no readings at all an
	 * intersection is everything — which would be this module offering Monthly on a deployment with
	 * no processor to collect it.
	 */
	it('offers one-time alone where no processor is ready', () => {
		expect(offeredCadences({})).toEqual(['one_time']);
	});

	/**
	 * every processor read has to be able to collect a cadence before a donor is shown it.
	 *
	 * `frequencies` on `FormConfig` in packages/form/src/v1.ts is every rail's list but where staff
	 * chose fewer for one (`methodFrequencies`), and a donor picks a cadence before a rail, so a
	 * cadence one processor cannot collect is one some donors would pick and none of them could pay —
	 * and CLAUDE.md's repeating-gifts rule is that such a cadence is not offered in the first place.
	 */
	it('offers a cadence only where every processor read can collect it', () => {
		expect(offeredCadences({ stripe: { state: 'ready' }, paypal: { state: 'absent' } })).toEqual([
			'one_time'
		]);
	});
});

describe('readOfferedCadences', () => {
	it('reads the account and offers every cadence where it is ready', async () => {
		expect(await readOfferedCadences(soleProcessor(port({ ok: true, value: 'ready' })))).toEqual([
			...FREQUENCIES
		]);
	});

	it('offers one-time alone where the port refused', async () => {
		expect(await readOfferedCadences(soleProcessor(port(REFUSAL)))).toEqual(['one_time']);
	});

	/**
	 * the same read on a deployment holding PayPal and no Stripe, which is a whole fork of this
	 * project rather than a variant of one.
	 *
	 * asserted through `readOfferedCadences` rather than through the composition above, because what
	 * these cover is the part no value case can: the read maps over whichever processors the
	 * deployment configured and asks each one's own adapter, so a PayPal-only deployment's answer
	 * comes off PayPal's account and nothing else.
	 */
	it('offers every cadence on a PayPal deployment whose account holds a usable product', async () => {
		const paypal = soleProcessor(port({ ok: true, value: 'ready' }, 'paypal'));

		expect(await readOfferedCadences(paypal)).toEqual([...FREQUENCIES]);
	});

	it('offers one-time alone on a PayPal deployment whose account holds nothing', async () => {
		const paypal = soleProcessor(port({ ok: true, value: 'absent' }, 'paypal'));

		expect(await readOfferedCadences(paypal)).toEqual(['one_time']);
	});

	/**
	 * a deployment holding both, where one account can collect and the other cannot.
	 *
	 * the intersection, read end to end: a donor picks a cadence before a rail, so a cadence one of
	 * the two cannot collect is one some donors would pick and none of them could pay.
	 */
	it('offers one-time alone where one of two ready accounts cannot collect', async () => {
		const both = processorsOf(
			port({ ok: true, value: 'ready' }),
			port({ ok: true, value: 'absent' }, 'paypal')
		);

		expect(await readOfferedCadences(both)).toEqual(['one_time']);
	});

	/**
	 * Chariot takes one-time grants and NOWPayments one-deposit payments, so neither is a member of
	 * the intersection: what a deployment holding either beside a card processor offers is that
	 * processor's answer alone.
	 */
	const ONE_TIME_ONLY = (['chariot', 'nowpayments'] as const).map((name) =>
		port({ ok: false, reason: 'unsupported', detail: 'one-time gifts only' }, name)
	);

	it.each(ONE_TIME_ONLY)(
		'offers every cadence where Stripe can collect, whatever $processor answers',
		async (oneTime) => {
			const held = processorsOf(port({ ok: true, value: 'ready' }), oneTime);

			expect(await readOfferedCadences(held)).toEqual([...FREQUENCIES]);
		}
	);

	it.each(ONE_TIME_ONLY)(
		'offers one-time alone on a deployment holding only $processor',
		async (oneTime) => {
			expect(await readOfferedCadences(soleProcessor(oneTime))).toEqual(['one_time']);
		}
	);

	it('offers every cadence where both ready accounts can collect', async () => {
		const both = processorsOf(
			port({ ok: true, value: 'ready' }),
			port({ ok: true, value: 'ready' }, 'paypal')
		);

		expect(await readOfferedCadences(both)).toEqual([...FREQUENCIES]);
	});
});
