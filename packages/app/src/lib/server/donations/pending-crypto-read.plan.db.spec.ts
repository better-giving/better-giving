import { expect, it } from 'vitest';
import { createPaymentProviders } from '../payments/factory';
import { nextCryptoReadDue, readPendingCryptoGifts } from './pending-crypto-read';
import { statementsOf } from '../integrations/statements.testing';
import { all, stmt } from '$lib/server/db/database.testing';

// the read-back and its next-due read run on every `crypto` ring, which every `payment` insert
// rings (../background/doorbell.ts), over a table that grows with every gift ever taken, so what
// neither may do is scan `payment`. the plan is read for the statement each read itself prepares,
// with the values it binds: a partial index is only chosen when sqlite can see the bound
// `method` and `status` match the index's own `where`.

it('reads pending crypto gifts through their partial index, never a scan of payment', async () => {
	const processors = createPaymentProviders({
		NOWPAYMENTS_API_KEY: 'notarealnowpaymentskey',
		NOWPAYMENTS_OUTCOME_CURRENCY: 'usdttrc20',
		NOWPAYMENTS_IPN_SECRET: 'notarealipnsecret'
	});
	const email = { send: async () => ({ ok: true as const }) };

	const prepared = await statementsOf((db) =>
		readPendingCryptoGifts({ db, processors, email, giftOrigin: null }, new Date())
	);

	const [read] = prepared;
	expect(read?.sql).toMatch(/from "payment"/);
	const results = await all<{ detail: string }>(
		stmt(`explain query plan ${read?.sql}`, ...(read?.params ?? []))
	);
	const plan = results.map((step) => step.detail);
	expect(plan).toContainEqual(
		expect.stringMatching(/USING INDEX payment_pending_crypto_provider_created_at_idx\b/)
	);
	expect(plan).not.toContainEqual(expect.stringMatching(/^SCAN payment\b/));
});

it('finds when the next read is due through the same index, never a scan of payment', async () => {
	const [read, ...rest] = await statementsOf((db) => nextCryptoReadDue(db, new Date()));

	expect(rest).toEqual([]);
	const results = await all<{ detail: string }>(
		stmt(`explain query plan ${read?.sql}`, ...(read?.params ?? []))
	);
	expect(results.map((step) => step.detail)).toEqual([
		'SEARCH payment USING INDEX payment_pending_crypto_provider_created_at_idx (provider=? AND created_at<?)'
	]);
});
