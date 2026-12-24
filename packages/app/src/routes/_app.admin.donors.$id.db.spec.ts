import { uuidv7 } from 'uuidv7';
import { beforeAll, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { postableId } from '$lib/server/db/accounts';
import {
	contact,
	donation,
	form,
	payment,
	type PaymentMethod,
	recurringPlan
} from '$lib/server/db/schema';
import { feeEntry } from '$lib/server/donations/entries';
import { postingStatements } from '$lib/server/ledger/posting';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { signInAsDeployer } from '../staff-session.testing';
import { finishSetup } from '../webhook-routes.testing';
import * as layout from './_app';
import * as donorPage from './_app.admin.donors.$id';

// what a donor's address answers with, through the chain that serves it: who may open it, which
// donors it refuses, and the words its figures cross in. the figures themselves are
// $lib/server/contacts/donor-page.db.spec.ts's.

const ORIGIN = 'https://give.example';

/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
const PASSWORD = 'a-long-enough-password';

let db: Db;
let request: RouteRequester;
let session: string;

beforeAll(async () => {
	db = createDb(client);
	const env = await finishSetup(PASSWORD);
	const mounted = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/donors/:id', module: donorPage }
	]);
	request = (incoming, options) => mounted(incoming, { env, ...options });
	session = await signInAsDeployer(db, { env, password: PASSWORD, origin: ORIGIN });
});

beforeEach(async () => {
	for (const table of ['payment', 'donation', 'recurring_plan', 'contact']) {
		await run(stmt(`delete from ${table}`));
	}
});

async function donor(over: Partial<typeof contact.$inferInsert> = {}): Promise<string> {
	const id = uuidv7();
	await db.insert(contact).values({ id, kind: 'individual', displayName: 'Ada Okafor', ...over });
	return id;
}

type GiftOver = {
	/** the part of the amount the donor added to cover the fee. */
	coverMinor?: number;
	refundMinor?: number;
	/** what the processor kept. */
	feeMinor?: number;
	planId?: string;
	method?: PaymentMethod;
};

async function gift(
	contactId: string,
	amountMinor: number,
	at: Date,
	{ coverMinor = 0, refundMinor, feeMinor, planId, method = 'card' }: GiftOver = {}
): Promise<void> {
	const id = uuidv7();
	await db.insert(donation).values({
		id,
		contactId,
		totalMinor: amountMinor,
		feeMinor: coverMinor,
		currency: 'USD',
		receivedAt: at,
		recurringId: planId ?? null
	});
	const byHand = method === 'check';
	const paid = {
		id: uuidv7(),
		donationId: id,
		amountMinor,
		currency: 'USD',
		method,
		provider: byHand ? 'manual' : 'stripe',
		providerTxnId: byHand ? null : `txn_${id}`,
		direction: 'inbound',
		status: 'succeeded',
		occurredAt: at
	} as const;
	await db.insert(payment).values(paid);
	if (refundMinor !== undefined) {
		await db.insert(payment).values({
			...paid,
			id: uuidv7(),
			amountMinor: refundMinor,
			direction: 'refund',
			providerTxnId: `re_${id}`,
			parentPaymentId: paid.id
		});
	}
	const fee = feeEntry(
		{
			paymentId: paid.id,
			donationId: id,
			revenue: [{ accountId: postableId('donationsDeductible'), amountMinor }]
		},
		{
			providerTxnId: `txn_${id}`,
			status: 'succeeded',
			method,
			amountMinor,
			currency: 'USD',
			feeMinor: feeMinor ?? null,
			metadata: {},
			occurredAt: at,
			arrival: null
		}
	);
	if (fee !== null) {
		const [head, ...rest] = postingStatements(db, fee);
		if (head !== undefined) await db.batch([head, ...rest]);
	}
}

/** an active monthly plan of `amountMinor`, begun at `startedAt`. */
async function plan(
	contactId: string,
	amountMinor: number,
	startedAt: Date,
	over: Partial<typeof recurringPlan.$inferInsert> = {}
): Promise<string> {
	const id = uuidv7();
	const formId = uuidv7();
	await db.insert(form).values({
		id: formId,
		name: 'General Fund',
		status: 'live',
		revenueAccountId: postableId('donationsDeductible'),
		currency: 'USD',
		minMinor: 500,
		maxMinor: 1_000_000
	});
	await db.insert(recurringPlan).values({
		id,
		contactId,
		formId,
		amountMinor,
		currency: 'USD',
		interval: 'monthly',
		status: 'active',
		provider: 'stripe',
		providerSubscriptionId: `sub_${id}`,
		providerCustomerId: `cus_${id}`,
		startedAt,
		...over
	});
	return id;
}

const visit = (id: string, cookie = session) =>
	request(new Request(`${ORIGIN}/admin/donors/${id}`, { headers: { cookie } }));

async function load(id: string) {
	const response = await visit(id);
	expect(response.status).toBe(200);
	return (await response.json()) as {
		donorName: string;
		email: string | null;
		facts: { phone: string | null; mayContact: string | null };
		lifetime: { gifts: number; total: string; since: string | null };
		plans: { amount: string }[];
		pending: { month: string; year: string } | null;
		months: { month: string; amount: number; figures: unknown; unfinished: boolean }[];
		gifts: Record<string, unknown>[];
	};
}

it('answers 404 for an id no donor has, and for a donor who was archived', async () => {
	const archived = await donor({ archivedAt: new Date('2026-01-01T00:00:00Z') });
	for (const id of [uuidv7(), archived]) {
		const response = await visit(id);
		expect(response.status).toBe(404);
		expect(await response.json()).toBe('Donor not found');
	}
});

it('sends a visitor with no session to sign in, as the donor list does', async () => {
	const response = await visit(await donor(), '');
	expect(response.status).toBe(303);
	expect(response.headers.get('Location')).toContain('/login');
});

it('writes the total in whole dollars, and the first month with its year only once it is past', async () => {
	vi.useFakeTimers({ now: new Date('2026-10-22T12:00:00Z'), toFake: ['Date'] });
	onTestFinished(() => void vi.useRealTimers());

	const recent = await donor();
	await gift(recent, 123_456, new Date('2026-05-04T12:00:00Z'));
	expect((await load(recent)).lifetime).toEqual({ gifts: 1, total: '$1,235', since: 'May' });

	const longer = await donor();
	await gift(longer, 5_000, new Date('2025-05-04T12:00:00Z'));
	expect((await load(longer)).lifetime.since).toBe('May 2025');
});

it('writes each gift without its covered fee, net of its refund and fee, and each month of a plan by what became of it', async () => {
	vi.useFakeTimers({ now: new Date('2026-10-22T12:00:00Z'), toFake: ['Date'] });
	onTestFinished(() => void vi.useRealTimers());
	const id = await donor();
	const planId = await plan(id, 2_550, new Date('2026-09-05T09:00:00Z'));
	await gift(id, 2_550, new Date('2026-09-05T09:00:00Z'), { planId, feeMinor: 105 });
	await gift(id, 7_500, new Date('2026-09-20T00:00:00Z'), { method: 'check' });
	await gift(id, 5_000, new Date('2026-10-01T09:00:00Z'));
	await gift(id, 10_000, new Date('2026-10-02T09:00:00Z'), { refundMinor: 4_000, feeMinor: 320 });
	await gift(id, 1_054, new Date('2026-10-03T09:00:00Z'), { coverMinor: 54, feeMinor: 61 });

	const { gifts, months, pending, plans } = await load(id);

	const words = { refunded: false, paymentNumber: null };
	expect(gifts.map(({ id: _id, ...gift }) => gift)).toEqual([
		// $10.54 was paid, and what the processor kept comes out of that.
		{
			...words,
			receivedAt: '2026-10-03T09:00:00.000Z',
			amount: '$10.00',
			fees: '$0.61',
			net: '$9.93'
		},
		{
			...words,
			receivedAt: '2026-10-02T09:00:00.000Z',
			amount: '$60.00',
			fees: '$3.20',
			net: '$56.80'
		},
		{
			...words,
			receivedAt: '2026-10-01T09:00:00.000Z',
			amount: '$50.00',
			fees: null,
			net: null
		},
		{ ...words, receivedOn: 'Sep 20, 2026', amount: '$75.00', fees: '$0.00', net: '$75.00' },
		{
			...words,
			receivedAt: '2026-09-05T09:00:00.000Z',
			amount: '$25.50',
			fees: '$1.05',
			net: '$24.45',
			paymentNumber: 1
		}
	]);
	expect(plans.map((each) => each.amount)).toEqual(['$25.50']);
	expect(months.slice(7, 11)).toEqual([
		{
			month: 'Aug',
			amount: 0,
			figures: { rows: [{ label: 'Aug', figure: '—' }] },
			unfinished: false
		},
		{
			month: 'Sep',
			amount: 2_550,
			figures: { period: 'Sep', rows: [{ label: 'billed', figure: '$25.50' }] },
			unfinished: false
		},
		{
			month: 'Oct',
			amount: 2_550,
			figures: { period: 'Oct', rows: [{ label: 'pending', figure: '$25.50' }] },
			unfinished: true
		},
		{
			month: 'Nov',
			amount: 2_550,
			figures: { period: 'Nov', rows: [{ label: 'expected', figure: '$25.50' }] },
			unfinished: true
		}
	]);
	expect(pending).toEqual({ month: '$26', year: '$77' });
});

it('splits a month into what was billed, what is pending and what was cancelled', async () => {
	vi.useFakeTimers({ now: new Date('2026-10-22T12:00:00Z'), toFake: ['Date'] });
	onTestFinished(() => void vi.useRealTimers());
	const id = await donor();
	const begun = new Date('2026-10-05T09:00:00Z');
	const planId = await plan(id, 1_000, begun);
	await gift(id, 1_000, begun, { planId });
	await plan(id, 2_000, begun);
	await plan(id, 3_000, begun, {
		status: 'cancelled',
		endedAt: new Date('2026-10-12T09:00:00Z')
	});

	expect((await load(id)).months[9]).toEqual({
		month: 'Oct',
		amount: 3_000,
		figures: {
			period: 'Oct',
			rows: [
				{ label: 'billed', figure: '$10.00' },
				{ label: 'pending', figure: '$20.00' },
				{ label: 'cancelled', figure: '$30.00' }
			]
		},
		unfinished: true
	});
});

it('leaves out an answer the donor was never asked for, and keeps a no', async () => {
	expect((await load(await donor())).facts).toMatchObject({ phone: null, mayContact: null });
	expect((await load(await donor({ consentedToContact: false }))).facts.mayContact).toBe('No');
});
