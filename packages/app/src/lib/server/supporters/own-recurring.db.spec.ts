import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POSTING_ACCOUNTS } from '$lib/server/db/accounts';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import {
	contact,
	donation,
	page,
	program,
	type RecurringInterval,
	recurringPlan,
	supporter,
	supporterPage
} from '$lib/server/db/schema';
import { soleProcessor } from '$lib/server/payments/processors.testing';
import type {
	PaymentProvider,
	PaymentResult,
	RecurringGiftEnd
} from '$lib/server/payments/provider';
import type { RecurringPlanStatus } from '$lib/recurring/statuses';
import { emptySupporterTables, STARTED_AT } from './fundraiser.testing';
import {
	cancelOwnRecurring,
	listOwnRecurring,
	readRecurringTab,
	serializeOwnRecurring
} from './own-recurring';

let db: Db;
let seq = 0;
const nextId = () => `019fc700-0000-7000-8000-${String(++seq).padStart(12, '0')}`;
const NOW = new Date('2026-12-28T12:00:00.000Z');
const DAY_MS = 86_400_000;

function fakeProcessors(answer: PaymentResult<RecurringGiftEnd>, calls?: string[]) {
	const port = {
		processor: 'stripe' as const,
		cancelRecurringGift: async (subscriptionId: string) => {
			calls?.push(subscriptionId);
			return answer;
		}
	} as unknown as PaymentProvider;
	return soleProcessor(port);
}

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await emptySupporterTables();
	await run(stmt('delete from program'));
});

async function createContact(email: string, archivedAt: Date | null = null) {
	const id = nextId();
	await db.insert(contact).values({
		id,
		kind: 'individual',
		displayName: 'Jordan Ellis',
		primaryEmail: email,
		createdAt: STARTED_AT,
		updatedAt: STARTED_AT,
		archivedAt
	});
	return id;
}

async function createForm(programId: string | null = null) {
	const formId = `frm_${String(++seq).padStart(16, '0')}`;
	await run(
		stmt(
			`insert into form (id, name, revenue_account_id, currency, program_mode, program_id, created_at, updated_at)
			 values (?, 'Form', ?, 'USD', ?, ?, 0, 0)`,
			formId,
			POSTING_ACCOUNTS.donationsDeductible.id,
			programId === null ? 'none' : 'pinned',
			programId
		)
	);
	return formId;
}

async function createPlan(options: {
	readonly contactId: string;
	readonly formId?: string;
	readonly amountMinor: number;
	readonly interval?: RecurringInterval;
	readonly status?: RecurringPlanStatus;
	readonly startedAt?: Date;
	readonly nextChargeAt?: Date | null;
	readonly endedAt?: Date | null;
}) {
	const id = nextId();
	const formId = options.formId ?? (await createForm());
	await db.insert(recurringPlan).values({
		id,
		contactId: options.contactId,
		formId,
		amountMinor: options.amountMinor,
		currency: 'USD',
		interval: options.interval ?? 'monthly',
		status: options.status ?? 'active',
		provider: 'stripe',
		providerSubscriptionId: `sub_${nextId()}`,
		providerCustomerId: `cus_${nextId()}`,
		startedAt: options.startedAt ?? new Date(NOW.getTime() - 30 * DAY_MS),
		nextChargeAt: options.nextChargeAt ?? null,
		endedAt: options.endedAt ?? null,
		createdAt: STARTED_AT,
		updatedAt: STARTED_AT
	});
	return { id, formId };
}

describe('readRecurringTab', () => {
	it('defaults to active and accepts cancelled or all', () => {
		expect(readRecurringTab(new URLSearchParams())).toBe('active');
		expect(readRecurringTab(new URLSearchParams('tab=other'))).toBe('active');
		expect(readRecurringTab(new URLSearchParams('tab=cancelled'))).toBe('cancelled');
		expect(readRecurringTab(new URLSearchParams('tab=all'))).toBe('all');
	});
});

describe('listOwnRecurring', () => {
	it('reads across matching unarchived contacts, resolves supports, drops past dates, and orders per spec', async () => {
		const first = await createContact('Jordan@Example.org');
		const second = await createContact('jordan@example.org');
		const archived = await createContact('jordan@example.org', STARTED_AT);
		const stranger = await createContact('other@example.org');

		const liveProgId = nextId();
		const archivedProgId = nextId();
		await db.insert(program).values([
			{
				id: liveProgId,
				name: 'Backpack meals',
				createdAt: STARTED_AT,
				updatedAt: STARTED_AT
			},
			{
				id: archivedProgId,
				name: 'Old program',
				archivedAt: STARTED_AT,
				createdAt: STARTED_AT,
				updatedAt: STARTED_AT
			}
		]);

		// Supporter campaign (live, linked)
		const supId = nextId();
		await db.insert(supporter).values({
			id: supId,
			email: 'maya@example.org',
			name: 'Maya Reyes',
			createdAt: STARTED_AT
		});
		const supForm = await createForm();
		await db.insert(supporterPage).values({
			id: nextId(),
			supporterId: supId,
			slug: 'keep-the-trucks',
			title: 'Keep the trucks running',
			story: 'Help keep them moving.',
			goalMinor: 500_000,
			currency: 'USD',
			formId: supForm,
			status: 'live',
			publishedAt: STARTED_AT,
			createdAt: STARTED_AT,
			updatedAt: STARTED_AT
		});

		// Campaign page (published, linked)
		const campForm = await createForm();
		await db.insert(page).values({
			id: nextId(),
			type: 'campaign',
			name: 'Winter coat drive',
			slug: 'coat-drive',
			formId: campForm,
			content: '{}',
			published: true,
			firstPublishedAt: STARTED_AT,
			createdAt: STARTED_AT,
			updatedAt: STARTED_AT
		});

		// 1. Lapsed on supporter campaign -> must stand first
		const lapsed = await createPlan({
			contactId: first,
			formId: supForm,
			amountMinor: 1769,
			status: 'lapsed',
			endedAt: new Date(NOW.getTime() - 2 * DAY_MS)
		});

		// 2. Active with later future date (yearly on org general fund)
		const laterActive = await createPlan({
			contactId: second,
			amountMinor: 50000,
			interval: 'yearly',
			status: 'active',
			nextChargeAt: new Date(NOW.getTime() + 180 * DAY_MS)
		});

		// 3. Active with earlier future date (monthly to program chosen via donation)
		const earlierActive = await createPlan({
			contactId: first,
			amountMinor: 2500,
			status: 'active',
			nextChargeAt: new Date(NOW.getTime() + 15 * DAY_MS)
		});
		await db.insert(donation).values({
			id: nextId(),
			contactId: first,
			formId: earlierActive.formId,
			programId: liveProgId,
			recurringId: earlierActive.id,
			totalMinor: 2500,
			feeMinor: 0,
			nonDeductibleMinor: 0,
			currency: 'USD',
			receivedAt: new Date(NOW.getTime() - 10 * DAY_MS),
			createdAt: STARTED_AT
		});

		// 4. Active with a past nextChargeAt (counts as no date yet) on campaign page
		const noDateActive = await createPlan({
			contactId: second,
			formId: campForm,
			amountMinor: 1000,
			status: 'active',
			nextChargeAt: new Date(NOW.getTime() - 2 * DAY_MS)
		});

		// 5. Cancelled on archived program (plain text, stands last)
		const archivedProgForm = await createForm(archivedProgId);
		const cancelled = await createPlan({
			contactId: first,
			formId: archivedProgForm,
			amountMinor: 4000,
			status: 'cancelled',
			endedAt: new Date(NOW.getTime() - 5 * DAY_MS)
		});

		// Ignored rows: archived contact and another email
		await createPlan({ contactId: archived, amountMinor: 9999 });
		await createPlan({ contactId: stranger, amountMinor: 8888 });

		const processors = fakeProcessors({
			ok: true,
			value: { providerGiftId: 'sub_test', endedAt: NOW }
		});
		const listed = await listOwnRecurring(
			db,
			processors,
			'jordan@example.org',
			'Riverside Food Pantry',
			NOW
		);

		expect(listed.map((p) => p.id)).toEqual([
			lapsed.id,
			earlierActive.id,
			laterActive.id,
			noDateActive.id,
			cancelled.id
		]);

		expect(listed.map((p) => p.supports)).toEqual([
			{ name: 'Keep the trucks running', href: '/f/keep-the-trucks' },
			{ name: 'Backpack meals', href: `/programs/${liveProgId}` },
			{ name: 'Riverside Food Pantry', href: '/' },
			{ name: 'Winter coat drive', href: '/coat-drive' },
			{ name: 'Old program', href: null }
		]);

		// Past nextChargeAt and lapsed nextChargeAt both become null.
		expect(listed[0]?.nextChargeAt).toBeNull();
		expect(listed[1]?.nextChargeAt?.toISOString()).toBe(
			new Date(NOW.getTime() + 15 * DAY_MS).toISOString()
		);
		expect(listed[3]?.nextChargeAt).toBeNull();

		const serialized = serializeOwnRecurring(listed);
		expect(serialized[0]).toMatchObject({
			status: 'lapsed',
			amount: '$17.69',
			nextChargeAt: null,
			unreachable: false
		});
	});

	it('prefers a plan’s own donation program over a form pinned later to another program', async () => {
		const donor = await createContact('jordan@example.org');
		const originalProg = nextId();
		const laterFormProg = nextId();
		await db.insert(program).values([
			{ id: originalProg, name: 'Backpack meals', createdAt: STARTED_AT, updatedAt: STARTED_AT },
			{ id: laterFormProg, name: 'Summer camp', createdAt: STARTED_AT, updatedAt: STARTED_AT }
		]);
		const pinnedForm = await createForm(laterFormProg);
		const plan = await createPlan({
			contactId: donor,
			formId: pinnedForm,
			amountMinor: 2500,
			status: 'active'
		});
		await db.insert(donation).values({
			id: nextId(),
			contactId: donor,
			formId: pinnedForm,
			programId: originalProg,
			recurringId: plan.id,
			totalMinor: 2500,
			feeMinor: 0,
			nonDeductibleMinor: 0,
			currency: 'USD',
			receivedAt: STARTED_AT,
			createdAt: STARTED_AT
		});

		const listed = await listOwnRecurring(
			db,
			fakeProcessors({ ok: true, value: { providerGiftId: 'sub_test', endedAt: NOW } }),
			'jordan@example.org',
			'Riverside Food Pantry',
			NOW
		);
		expect(listed[0]?.supports).toEqual({
			name: 'Backpack meals',
			href: `/programs/${originalProg}`
		});
	});
});

describe('cancelOwnRecurring', () => {
	it('cancels the donor’s own plan via cancelForDonor and refuses another donor’s without calling the processor', async () => {
		const jordan = await createContact('jordan@example.org');
		const other = await createContact('other@example.org');
		const own = await createPlan({ contactId: jordan, amountMinor: 2500 });
		const theirs = await createPlan({ contactId: other, amountMinor: 5000 });

		const calls: string[] = [];
		const processors = fakeProcessors(
			{ ok: true, value: { providerGiftId: 'sub_test', endedAt: NOW } },
			calls
		);

		const refusedOther = await cancelOwnRecurring(db, processors, 'jordan@example.org', theirs.id);
		expect(refusedOther).toEqual({ ok: false, reason: 'not_found' });
		expect(calls).toEqual([]);

		const ok = await cancelOwnRecurring(db, processors, 'jordan@example.org', own.id);
		expect(ok).toEqual({ ok: true });
		expect(calls).toHaveLength(1);

		const [row] = await db
			.select({ status: recurringPlan.status })
			.from(recurringPlan)
			.where(eq(recurringPlan.id, own.id));
		expect(row?.status).toBe('cancelled');
	});

	it('maps retryable processor outages to unreached and permanent failures to refused', async () => {
		const jordan = await createContact('jordan@example.org');
		const plan = await createPlan({ contactId: jordan, amountMinor: 2500 });

		const unreached = await cancelOwnRecurring(
			db,
			fakeProcessors({ ok: false, reason: 'unreachable', detail: 'timeout' }),
			'jordan@example.org',
			plan.id
		);
		expect(unreached).toEqual({ ok: false, reason: 'unreached' });

		const refused = await cancelOwnRecurring(
			db,
			fakeProcessors({ ok: false, reason: 'invalid_request', detail: 'bad key' }),
			'jordan@example.org',
			plan.id
		);
		expect(refused).toEqual({ ok: false, reason: 'refused' });
	});
});
