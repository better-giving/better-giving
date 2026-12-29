import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseContact } from '../contacts/contact-input';
import { postableId } from '../db/accounts';
import { createDb, type Db } from '../db/client';
import { client, run, stmt } from '../db/database.testing';
import { donation, pledge } from '../db/schema';
import type { EmailMessage, EmailProvider } from '../email/provider';
import { readPublishedConfig } from '../forms/published-config';
import {
	DONATION_METADATA_KEY,
	type PaymentProvider,
	type RecurringGiftNotice,
	type Settlement
} from '../payments/provider';
import { enablePledgeRail } from '../payments/pledge-rails';
import { processorsOf, soleProcessor } from '../payments/processors.testing';
import { setDonorAddressEnabled } from './donor-address-setting';
import { markPledgeTold, savePledge } from './pledges';
import { sendPledgeTold } from './pledge-told';
import { listDonations } from './queries';
import { mintQuote } from './quote';
import { receivePledge, sendReceivedPledgeMail } from './receive-pledge';
import { recordAuthorizedGift, recordDonation } from './record';
import { settleDelivery, settleTransaction } from './settle';
import { replaceTickers } from './tickers';

const FUND = postableId('donationsDeductible');
const FORM_ID = 'frm_donoraddr000001';
const ADDRESS = {
	street: '123 Oak St',
	city: 'Austin',
	state: 'TX',
	postalCode: '78701',
	country: 'United States'
} as const;
const ONE_LINE = '123 Oak St, Austin, TX 78701, United States';
const T0 = new Date('2026-09-01T12:00:00.000Z');
const T1 = new Date('2026-10-01T12:00:00.000Z');

const STRIPE_ENV = {
	STRIPE_SECRET_KEY: 'sk_test_1',
	STRIPE_PUBLISHABLE_KEY: 'pk_test_1',
	STRIPE_WEBHOOK_SECRET: 'whsec_1'
};

const MINT_ENV = {
	...STRIPE_ENV,
	CHARIOT_API_KEY: 'chr_test_1',
	TURNSTILE_SECRET_KEY: '0xSECRET'
};

const STOCK_DETAILS = {
	brokerageName: 'Harbor Street Securities',
	dtcNumber: '0164',
	accountNumber: 'Z12-345678',
	accountName: 'Hope Foundation'
};

const IRA_DETAILS = {
	payeeName: 'Hope Foundation',
	mailingAddress: '1 Main St\nSpringfield, IL 62701'
};

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	for (const table of [
		'webhook_delivery',
		'zapier_delivery',
		'quickbooks_sync',
		'ledger_entry',
		'entry_group',
		'gift_match',
		'line_item',
		'payment',
		'pledge',
		'pledge_rail',
		'ticker_name',
		'ticker',
		'donation',
		'recurring_plan',
		'contact',
		'form',
		'donor_address_setting',
		'org_profile',
		'auth_user'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
			                   suggested_amounts, allowed_origins, created_at, updated_at)
			 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[2500]', '[]', 0, 0)`,
			FORM_ID,
			FUND
		)
	);
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, deductibility_statement, address_line1,
		                               city, country, created_at, updated_at)
		      values ('default', 'Hope Foundation', '12-3456789', 'No goods or services were provided.',
		              '1 Main St', 'Springfield', 'United States', 0, 0)`)
	);
	await run(
		stmt(`insert into auth_user (id, name, email, email_verified, created_at, updated_at)
		      values ('01900000-0000-7000-8000-00000000a001', 'Hope Ops', 'ops@hope.example', 1, 0, 0)`)
	);
});

function donor() {
	const parsed = parseContact({
		kind: 'individual',
		first_name: 'Ada',
		last_name: 'Okafor',
		primary_email: 'ada@example.org'
	});
	if (!parsed.ok) throw new Error('fixture donor did not parse');
	return parsed.value;
}

function mailer() {
	const sent: EmailMessage[] = [];
	const email: EmailProvider = {
		async send(message) {
			sent.push(message);
			return { ok: true };
		}
	};
	return { email, sent };
}

function fakeProvider(
	processor: PaymentProvider['processor'],
	options: {
		readonly settlement?: Settlement;
		readonly recurring?: RecurringGiftNotice;
	}
): PaymentProvider {
	return {
		processor,
		async verifyEvent(delivery: { readonly body: string }) {
			const parsed = JSON.parse(delivery.body) as
				| { kind: 'settlement'; id: string; providerTxnId: string }
				| { kind: 'recurring'; id: string; providerGiftId: string };
			if (parsed.kind === 'recurring') {
				return {
					ok: true,
					value: {
						kind: 'recurring',
						id: parsed.id,
						type: 'invoice.paid',
						providerGiftId: parsed.providerGiftId,
						occurredAt: T1
					}
				};
			}
			return {
				ok: true,
				value: {
					kind: 'settlement',
					id: parsed.id,
					type: 'payment_intent.succeeded',
					providerTxnId: parsed.providerTxnId,
					occurredAt: T0
				}
			};
		},
		async readSettlement() {
			if (!options.settlement) throw new Error('no settlement configured');
			return { ok: true, value: options.settlement };
		},
		async readRecurringGift() {
			if (!options.recurring) throw new Error('no recurring notice configured');
			return { ok: true, value: options.recurring };
		},
		async readAccountChargeability() {
			return {
				ok: true,
				value: {
					chargesEnabled: true,
					rails: { card: 'active', ach: 'active', apple_pay: 'active', google_pay: 'active' }
				}
			};
		},
		async readRecurringGiftProvision() {
			return { ok: true, value: 'ready' };
		},
		async readRailSwitchboard() {
			return {
				ok: true,
				value: {
					card: { offered: true, switchedOn: true },
					ach: { offered: true, switchedOn: true },
					apple_pay: { offered: false, switchedOn: false },
					google_pay: { offered: false, switchedOn: false }
				}
			};
		},
		async createIntent(request: { readonly idempotencyKey: string }) {
			return {
				ok: true,
				value: {
					providerTxnId: `${processor}_txn_${request.idempotencyKey}`,
					paymentToken: `${processor}_tok_${request.idempotencyKey}`
				}
			};
		},
		async createRecurringGift(request: { readonly idempotencyKey: string }) {
			return {
				ok: true,
				value: {
					providerGiftId: `sub_${request.idempotencyKey}`,
					providerCustomerId: `cus_${request.idempotencyKey}`,
					state: 'pending',
					paymentToken: `sub_tok_${request.idempotencyKey}`,
					startedAt: T0
				}
			};
		}
	} as unknown as PaymentProvider;
}

describe('donor postal address end-to-end flows', () => {
	it('reads the site-wide switch in readPublishedConfig', async () => {
		const read = () =>
			readPublishedConfig(
				db,
				FORM_ID,
				STRIPE_ENV,
				async () => ['one_time', 'monthly'],
				async () => ['card'],
				async () => []
			);

		const off = await read();
		expect(off.ok && 'askDonorAddress' in off.config).toBe(false);

		await setDonorAddressEnabled(db, true);
		const on = await read();
		expect(on.ok && on.config.askDonorAddress).toBe(true);
	});

	it('stores donor address on a gift, exposes it in listDonations, and includes it on receipt and settled notice', async () => {
		const donationId = '019fb900-0000-7000-8000-000000000001';
		const recorded = await recordDonation(db, {
			donationId,
			donor: donor(),
			donorAddress: ADDRESS,
			formId: FORM_ID,
			origin: null,
			currency: 'USD',
			totalMinor: 5_000,
			feeMinor: 0,
			lines: [{ label: 'Donation', revenueAccountId: FUND, amountMinor: 5_000 }],
			benefit: null,
			consentedToContact: false,
			note: undefined,
			tribute: null,
			programId: null,
			method: 'card',
			processor: 'stripe',
			providerTxnId: 'pi_addr_1',
			occurredAt: T0
		});
		expect(recorded.ok).toBe(true);

		const { email, sent } = mailer();
		const provider = fakeProvider('stripe', {
			settlement: {
				providerTxnId: 'pi_addr_1',
				status: 'succeeded',
				method: 'card',
				amountMinor: 5_000,
				currency: 'USD',
				feeMinor: 175,
				metadata: { [DONATION_METADATA_KEY]: donationId },
				occurredAt: T0,
				arrival: null
			}
		});
		const settled = await settleTransaction(
			{ db, provider, processors: soleProcessor(provider), email },
			{ providerTxnId: 'pi_addr_1', eventId: 'evt_addr_1' }
		);
		expect(settled).toMatchObject({ ok: true, outcome: 'posted' });

		const receipt = sent.find((m) => m.to === 'ada@example.org');
		const notice = sent.find((m) => m.to === 'ops@hope.example');
		expect(receipt?.text).toContain(`Donor address: ${ONE_LINE}`);
		expect(notice?.text).toContain(`Donor address: ${ONE_LINE}`);

		const listed = await listDonations(db);
		expect(listed.donations[0]?.donorAddress).toEqual(ADDRESS);
	});

	it('clones donor address onto recurring renewals and sends it on renewal receipts', async () => {
		const initial = await recordDonation(db, {
			donationId: '019fb900-0000-7000-8000-000000000010',
			donor: donor(),
			donorAddress: null,
			formId: FORM_ID,
			origin: null,
			currency: 'USD',
			totalMinor: 1_000,
			feeMinor: 0,
			lines: [{ label: 'Donation', revenueAccountId: FUND, amountMinor: 1_000 }],
			benefit: null,
			consentedToContact: false,
			note: undefined,
			tribute: null,
			programId: null,
			method: 'card',
			processor: 'stripe',
			providerTxnId: 'pi_seed_contact',
			occurredAt: T0
		});
		if (!initial.ok) throw new Error(initial.detail);

		const openingId = '019fb900-0000-7000-8000-000000000011';
		expect(
			(
				await recordAuthorizedGift(db, {
					donationId: openingId,
					contactId: initial.value.contactId,
					donorName: donor().displayName,
					donorAddress: ADDRESS,
					formId: FORM_ID,
					origin: null,
					currency: 'USD',
					totalMinor: 2_500,
					feeMinor: 0,
					lines: [{ label: 'Donation', revenueAccountId: FUND, amountMinor: 2_500 }],
					note: undefined,
					tribute: null,
					programId: null,
					occurredAt: T0
				})
			).ok
		).toBe(true);

		const { email, sent } = mailer();
		const firstProvider = fakeProvider('stripe', {
			recurring: {
				about: 'collection',
				providerGiftId: 'sub_addr_1',
				providerCustomerId: 'cus_addr_1',
				providerTxnId: 'pi_sub_1',
				interval: 'monthly',
				state: 'active',
				nextChargeAt: T1,
				endedAt: null,
				metadata: { [DONATION_METADATA_KEY]: openingId }
			},
			settlement: {
				providerTxnId: 'pi_sub_1',
				status: 'succeeded',
				method: 'card',
				amountMinor: 2_500,
				currency: 'USD',
				feeMinor: 100,
				metadata: {},
				occurredAt: T0,
				arrival: null
			}
		});
		await settleDelivery(
			{ db, provider: firstProvider, processors: soleProcessor(firstProvider), email },
			{
				body: JSON.stringify({ kind: 'recurring', id: 'evt_sub_1', providerGiftId: 'sub_addr_1' }),
				headers: {}
			}
		);

		const renewalProvider = fakeProvider('stripe', {
			recurring: {
				about: 'collection',
				providerGiftId: 'sub_addr_1',
				providerCustomerId: 'cus_addr_1',
				providerTxnId: 'pi_sub_2',
				interval: 'monthly',
				state: 'active',
				nextChargeAt: new Date('2026-11-01T12:00:00.000Z'),
				endedAt: null,
				metadata: { [DONATION_METADATA_KEY]: openingId }
			},
			settlement: {
				providerTxnId: 'pi_sub_2',
				status: 'succeeded',
				method: 'card',
				amountMinor: 2_500,
				currency: 'USD',
				feeMinor: 100,
				metadata: {},
				occurredAt: T1,
				arrival: null
			}
		});
		const renewed = await settleDelivery(
			{ db, provider: renewalProvider, processors: soleProcessor(renewalProvider), email },
			{
				body: JSON.stringify({ kind: 'recurring', id: 'evt_sub_2', providerGiftId: 'sub_addr_1' }),
				headers: {}
			}
		);
		expect(renewed).toMatchObject({ ok: true, outcome: 'posted' });

		const rows = await db.select().from(donation).where(eq(donation.donorStreet, '123 Oak St'));
		expect(rows.map((r) => r.id)).toContain(openingId);
		expect(rows.filter((r) => r.id !== openingId)).toHaveLength(1);
		expect(rows.filter((r) => r.id !== openingId)[0]).toMatchObject({
			donorStreet: '123 Oak St',
			donorCity: 'Austin',
			donorState: 'TX',
			donorPostalCode: '78701',
			donorCountry: 'United States'
		});

		const donorReceipts = sent.filter((m) => m.to === 'ada@example.org');
		expect(donorReceipts).toHaveLength(2);
		expect(donorReceipts[0]?.text).toContain(`Donor address: ${ONE_LINE}`);
		expect(donorReceipts[1]?.text).toContain(`Donor address: ${ONE_LINE}`);
		const notice = sent.find((m) => m.to === 'ops@hope.example');
		expect(notice?.text).toContain(`Donor address: ${ONE_LINE}`);
	});

	it('saves donor address on a pledge, includes it in pledge-told mail, copies it to donation on receive, and prints it on receipt', async () => {
		const pledgeId = '019fb900-0000-7000-8000-000000000021';
		const saved = await savePledge(
			db,
			{
				id: pledgeId,
				formId: FORM_ID,
				origin: null,
				currency: 'USD',
				pledged: { method: 'stock', ticker: 'AAPL', sharesMillionths: 10_000_000 },
				donor: donor(),
				donorAddress: ADDRESS,
				consentedToContact: false,
				note: undefined,
				noteOnPage: undefined,
				tribute: null,
				programId: null
			},
			() => 'HOPE-AAPL-9Z1K'
		);
		expect(saved.ok).toBe(true);

		const [storedPledge] = await db.select().from(pledge).where(eq(pledge.id, pledgeId));
		expect(storedPledge).toMatchObject({
			donorStreet: '123 Oak St',
			donorCity: 'Austin',
			donorState: 'TX',
			donorPostalCode: '78701',
			donorCountry: 'United States'
		});

		const { email, sent } = mailer();
		const told = await markPledgeTold(db, { id: pledgeId, formId: FORM_ID }, T0);
		if (!told.found || !told.claimed) throw new Error('expected pledge to be claimed');
		await sendPledgeTold({ db, email }, told.pledge);
		expect(sent.find((m) => m.to === 'ops@hope.example')?.text).toContain(
			`Donor address: ${ONE_LINE}`
		);

		const received = await receivePledge(db, {
			pledgeId,
			amountMinor: 250_000,
			dated: new Date('2026-10-15T00:00:00.000Z')
		});
		if (!received.ok) throw new Error('expected pledge to be received');
		expect(received.gift.donorAddress).toEqual(ADDRESS);
		for (const key of [
			'donorStreet',
			'donorCity',
			'donorState',
			'donorPostalCode',
			'donorCountry'
		]) {
			expect(received.gift).not.toHaveProperty(key);
		}

		const [storedGift] = await db.select().from(donation).where(eq(donation.id, pledgeId));
		expect(storedGift).toMatchObject({
			donorStreet: '123 Oak St',
			donorCity: 'Austin',
			donorState: 'TX',
			donorPostalCode: '78701',
			donorCountry: 'United States'
		});

		await sendReceivedPledgeMail({ db, email }, received.gift);
		expect(sent.find((m) => m.to === 'ada@example.org')?.text).toContain(
			`Donor address: ${ONE_LINE}`
		);
	});

	it('copies donor address onto a crypto repeat deposit donation', async () => {
		const firstId = '019fb900-0000-7000-8000-000000000031';
		expect(
			(
				await recordDonation(db, {
					donationId: firstId,
					donor: donor(),
					donorAddress: ADDRESS,
					formId: FORM_ID,
					origin: null,
					currency: 'USD',
					totalMinor: 5_000,
					feeMinor: 0,
					lines: [{ label: 'Donation', revenueAccountId: FUND, amountMinor: 5_000 }],
					benefit: null,
					consentedToContact: false,
					note: undefined,
					tribute: null,
					programId: null,
					method: 'crypto',
					processor: 'nowpayments',
					providerTxnId: 'np_first',
					deposit: {
						coin: 'xrp',
						network: 'xrp',
						validUntil: new Date('2026-09-02T12:00:00.000Z')
					},
					occurredAt: T0
				})
			).ok
		).toBe(true);

		const { email, sent } = mailer();
		const provider = fakeProvider('nowpayments', {
			settlement: {
				providerTxnId: 'np_repeat',
				status: 'succeeded',
				method: 'crypto',
				amountMinor: 3_000,
				currency: 'USD',
				feeMinor: 50,
				metadata: {},
				occurredAt: T1,
				arrival: {
					coin: 'xrp',
					coinAmount: '12.5',
					valuedBy: 'arrival_rate',
					repeatOf: 'np_first'
				}
			}
		});
		const repeated = await settleTransaction(
			{ db, provider, processors: soleProcessor(provider), email },
			{ providerTxnId: 'np_repeat', eventId: 'evt_np_repeat' }
		);
		expect(repeated).toMatchObject({ ok: true, outcome: 'posted' });

		const rows = await db.select().from(donation).where(eq(donation.donorStreet, '123 Oak St'));
		const repeatRow = rows.find((r) => r.id !== firstId);
		expect(repeatRow).toMatchObject({
			donorStreet: '123 Oak St',
			donorCity: 'Austin',
			donorState: 'TX',
			donorPostalCode: '78701',
			donorCountry: 'United States'
		});
		expect(sent.find((m) => m.to === 'ada@example.org')?.text).toContain(
			`Donor address: ${ONE_LINE}`
		);
		expect(sent.find((m) => m.to === 'ops@hope.example')?.text).toContain(
			`Donor address: ${ONE_LINE}`
		);
	});

	it('refuses mintQuote without donorAddress when enabled, and persists it across card, recurring, pledge, and DAF paths', async () => {
		await setDonorAddressEnabled(db, true);
		await enablePledgeRail(db, { rail: 'stock', details: STOCK_DETAILS });
		await enablePledgeRail(db, { rail: 'ira_qcd', details: IRA_DETAILS });
		await replaceTickers(db, [
			{ symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', kind: 'company' }
		]);

		let intentCalls = 0;
		const stripe = fakeProvider('stripe', {});
		const originalCreateIntent = stripe.createIntent.bind(stripe);
		stripe.createIntent = async (request) => {
			intentCalls += 1;
			return originalCreateIntent(request);
		};
		const chariot = fakeProvider('chariot', {});
		const { email } = mailer();
		const deps = {
			db,
			env: MINT_ENV,
			processors: processorsOf(stripe, chariot),
			verifyChallenge: async () => ({ ok: true as const }),
			email,
			defer: () => {}
		};
		const post = (body: Record<string, unknown>) =>
			mintQuote(deps, {
				formId: FORM_ID,
				body,
				request: new Request(`https://mint-quote.example/api/v1/forms/${FORM_ID}/donations`, {
					method: 'POST'
				})
			});
		const baseBody = {
			formId: FORM_ID,
			amountMinor: 5_000,
			currency: 'USD',
			frequency: 'one_time',
			method: 'card',
			coversFee: false,
			email: 'ada@example.org',
			firstName: 'Ada',
			lastName: 'Okafor',
			consentedToContact: false
		};

		const missing = await post(baseBody);
		expect(missing).toMatchObject({ ok: false, reason: 'invalid_request' });
		expect(intentCalls).toBe(0);
		expect(await db.select().from(donation)).toHaveLength(0);

		const card = await post({ ...baseBody, donorAddress: ADDRESS });
		expect(card).toMatchObject({ ok: true });

		const recurring = await post({
			...baseBody,
			frequency: 'monthly',
			donorAddress: ADDRESS
		});
		expect(recurring).toMatchObject({ ok: true });

		const daf = await post({
			...baseBody,
			method: 'daf',
			authorizationId: 'cfe09e64-6a74-4dab-a565-361185a6f248',
			authorizedMinor: 5_000,
			donorAddress: ADDRESS
		});
		expect(daf).toMatchObject({ ok: true });

		const { amountMinor: _unusedAmount, ...pledgeBase } = baseBody;
		const stockPledgeId = '019fb900-0000-7000-8000-000000000041';
		const stockPledge = await post({
			...pledgeBase,
			pledgeId: stockPledgeId,
			method: 'stock',
			ticker: 'AAPL',
			shares: '5',
			donorAddress: ADDRESS
		});
		expect(stockPledge).toMatchObject({ ok: true });

		const iraPledgeId = '019fb900-0000-7000-8000-000000000042';
		const iraPledge = await post({
			...baseBody,
			pledgeId: iraPledgeId,
			method: 'ira_qcd',
			custodian: 'Fidelity',
			donorAddress: ADDRESS
		});
		expect(iraPledge).toMatchObject({ ok: true });

		const storedColumns = {
			donorStreet: '123 Oak St',
			donorCity: 'Austin',
			donorState: 'TX',
			donorPostalCode: '78701',
			donorCountry: 'United States'
		};
		const savedDonations = await db.select().from(donation);
		expect(savedDonations).toHaveLength(3);
		for (const row of savedDonations) {
			expect(row).toMatchObject(storedColumns);
		}
		const savedPledges = await db.select().from(pledge);
		expect(savedPledges.map((row) => row.id).sort()).toEqual([stockPledgeId, iraPledgeId]);
		for (const row of savedPledges) {
			expect(row).toMatchObject(storedColumns);
		}
	});
});
