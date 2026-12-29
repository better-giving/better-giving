import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POSTING_ACCOUNTS } from '$lib/server/db/accounts';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { contact, recurringPlan } from '$lib/server/db/schema';
import {
	call,
	cookieJar,
	form,
	freshSupporterDeployment,
	lastWork,
	openLink,
	request,
	tokenIn
} from '../supporter-routes.testing';
import { signInAsMember } from '../webhook-routes.testing';
import * as recurringCancel from './_supporter.fundraise.recurring.$id.cancel';
import * as recurringIndex from './_supporter.fundraise.recurring._index';
import * as signIn from './fundraise.sign-in';

type Message = { to: string; subject: string; html: string; text: string };
const mailed = vi.hoisted(() => [] as Message[]);

vi.mock('$lib/server/email/factory', () => ({
	createEmailProvider: () => ({
		async send(message: Message) {
			mailed.push(message);
			return { ok: true as const };
		}
	})
}));

vi.mock('$lib/server/payments/factory', () => ({
	createPaymentProviders: () => ({
		configured: ['stripe'],
		unset: () => [],
		for: () => ({
			cancelRecurringGift: async () => ({
				ok: true as const,
				value: { endedAt: new Date('2026-12-28T12:00:00.000Z') }
			})
		})
	})
}));

let db: Db;
let seq = 0;
const nextId = () => `019fc800-0000-7000-8000-${String(++seq).padStart(12, '0')}`;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	mailed.length = 0;
	for (const table of ['auth_session', 'auth_user']) await run(stmt(`delete from ${table}`));
	await freshSupporterDeployment();
});

async function seedPlan(email: string, amountMinor = 2500) {
	const now = new Date('2026-12-10T12:00:00.000Z');
	const contactId = nextId();
	await db.insert(contact).values({
		id: contactId,
		kind: 'individual',
		displayName: 'Jordan Ellis',
		primaryEmail: email,
		createdAt: now,
		updatedAt: now
	});
	const formId = `frm_${String(++seq).padStart(16, '0')}`;
	await run(
		stmt(
			`insert into form (id, name, revenue_account_id, currency, created_at, updated_at)
			 values (?, 'Form', ?, 'USD', 0, 0)`,
			formId,
			POSTING_ACCOUNTS.donationsDeductible.id
		)
	);
	const planId = nextId();
	await db.insert(recurringPlan).values({
		id: planId,
		contactId,
		formId,
		amountMinor,
		currency: 'USD',
		interval: 'monthly',
		status: 'active',
		provider: 'stripe',
		providerSubscriptionId: `sub_secret_${planId}`,
		providerCustomerId: `cus_secret_${planId}`,
		startedAt: now,
		nextChargeAt: new Date('2027-01-15T12:00:00.000Z'),
		createdAt: now,
		updatedAt: now
	});
	return { contactId, planId };
}

async function signInDonor(email: string) {
	const posted = await call(
		signIn.action,
		request('/fundraise/sign-in', { body: form({ email }) })
	);
	expect(posted.status).toBe(303);
	await lastWork.settled();
	const token = tokenIn(mailed.at(-1)!.text);
	const jar = cookieJar();
	jar.take(await openLink(token));
	return jar;
}

describe('Recurring gifts routes and guards', () => {
	it('refuses signed-out visitors and staff sessions on both endpoints, and 405s GET on cancel', async () => {
		const { planId } = await seedPlan('jordan@example.org');
		const staff = await signInAsMember(db);

		const getCancel = await call(
			recurringCancel.loader,
			request(`/fundraise/recurring/${planId}/cancel`)
		);
		expect(getCancel.status).toBe(405);
		expect(getCancel.headers.get('allow')).toBe('POST');

		for (const cookie of ['', staff]) {
			const hdr = cookie ? { cookie } : {};
			expect(
				(await call(recurringIndex.loader, request('/fundraise/recurring', hdr))).location
			).toBe('/fundraise/sign-in');
			expect(
				(
					await call(
						recurringCancel.action,
						request(`/fundraise/recurring/${planId}/cancel`, { ...hdr, body: new FormData() }),
						{ id: planId }
					)
				).location
			).toBe('/fundraise/sign-in');
		}
	});

	it('lists own plans without processor ids, cancels own plan, and 404s another donor’s plan', async () => {
		const jordan = await seedPlan('jordan@example.org', 2500);
		const other = await seedPlan('other@example.org', 5000);
		const jar = await signInDonor('jordan@example.org');

		const loaded = await call(
			recurringIndex.loader,
			request('/fundraise/recurring', { cookie: jar.header() })
		);
		expect(loaded.status).toBe(200);
		expect(loaded.data).toMatchObject({
			email: 'jordan@example.org',
			tab: 'active',
			plans: [{ id: jordan.planId, amount: '$25.00', status: 'active' }]
		});
		const wire = JSON.stringify(loaded.data);
		expect(wire).not.toContain('sub_secret_');
		expect(wire).not.toContain('cus_secret_');
		expect(wire).not.toContain(jordan.contactId);

		const forbidden = await call(
			recurringCancel.action,
			request(`/fundraise/recurring/${other.planId}/cancel`, {
				cookie: jar.header(),
				body: new FormData()
			}),
			{ id: other.planId }
		);
		expect(forbidden.status).toBe(404);

		const cancelled = await call(
			recurringCancel.action,
			request(`/fundraise/recurring/${jordan.planId}/cancel`, {
				cookie: jar.header(),
				body: new FormData()
			}),
			{ id: jordan.planId }
		);
		expect(cancelled.status).toBe(200);
		expect(cancelled.data).toEqual({ status: 'cancelled' });
		expect(cancelled.headers.get('cache-control')).toBe('no-store');
	});
});
