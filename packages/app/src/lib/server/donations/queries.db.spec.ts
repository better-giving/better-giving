import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/client';
import { parseKeysetCursor } from '../db/keyset-cursor';
import type { DonationStatus } from '../../donations/statuses';
import {
	DONATION_LIST_LIMIT,
	findRecordedGift,
	listDonations,
	readGiftsByMonth,
	readMatchGift,
	readRecentGifts
} from './queries';
import { ensureDonationPage } from '../pages/donation-page';
import { CAMPAIGN_NAME, insertPage } from '../pages/page-row.testing';
import { emptySupporterTables, pendingPage } from '../supporters/fundraiser.testing';
import { client, first, run, stmt } from '$lib/server/db/database.testing';

// the gifts list, against a real database over the committed migrations.
//
// what this file holds and ./queries.spec.ts does not: the ordering, the cap and its probe row,
// the donor's name arriving with the gift, and the note surviving the round trip. the states
// themselves are asserted there, over rows written by hand — a fixture cannot produce every shape
// the projection has to answer for, and the one case that crosses over is here to prove the read
// hands the projection the rows it needs at all.
//
// fixtures are written past drizzle on purpose: what this page reads is columns, and a fixture
// going through the module that reads them would be testing itself.

let db: Db;

let revenueAccountId: string;

beforeAll(async () => {
	db = createDb(client);
	const row = await first<{ id: string }>(
		stmt(`select id from account where is_postable = 1 and code = '4110'`)
	);
	if (!row)
		throw new Error(
			'no 4110 account — has the chart of accounts in migrations/0000_initial_schema.sql moved?'
		);
	revenueAccountId = row.id;
});

beforeEach(async () => {
	// children first — every FK in this schema is `NO ACTION`.
	await run(stmt('delete from dispute'));
	await run(stmt('delete from payment'));
	await run(stmt('delete from gift_match'));
	await run(stmt('delete from donation'));
	await run(stmt('delete from recurring_plan'));
	await run(stmt('delete from contact'));
	await run(stmt('delete from form'));
	await run(stmt('delete from program'));
});

let sequence = 0;

/** an id in the shape the app mints, ordered by the counter so a case can rely on it. */
function nextId(): string {
	sequence += 1;
	return `019fb200-0000-7000-8000-${String(sequence).padStart(12, '0')}`;
}

/** a donor, named, with the consent answer left unasked. */
async function donor(displayName: string): Promise<string> {
	const id = nextId();
	await run(
		stmt(
			`insert into contact (id, kind, display_name, attributes, created_at, updated_at)
		 values (?, 'individual', ?, '{}', 0, 0)`,
			id,
			displayName
		)
	);
	return id;
}

type GiftOptions = {
	receivedAt?: number;
	totalMinor?: number;
	note?: string | null;
	source?: string | null;
	id?: string;
	recurringId?: string | null;
	tributeKind?: string | null;
	tributeHonoree?: string | null;
	programId?: string | null;
	formId?: string | null;
	supporterPageId?: string | null;
	chosenInterval?: string | null;
	chosenMethod?: string | null;
};

/**
 * a standing commitment for this donor, and the form it was made on.
 *
 * the form is here because `recurring_plan.form_id` is NOT NULL — a commitment with no form would
 * have nowhere to post anything after the browser that made it had gone.
 */
async function commitment(contactId: string): Promise<string> {
	const formId = nextId();
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins, created_at, updated_at)
		 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
			formId,
			revenueAccountId
		)
	);
	const id = nextId();
	await run(
		stmt(
			`insert into recurring_plan (id, contact_id, form_id, amount_minor, currency, interval,
		                             status, provider, provider_subscription_id,
		                             provider_customer_id, started_at, next_charge_at, ended_at,
		                             created_at, updated_at)
		 values (?, ?, ?, 2500, 'USD', 'monthly', 'active', 'stripe', ?, ?, 0, null, null, 0, 0)`,
			id,
			contactId,
			formId,
			`sub_${id}`,
			`cus_${id}`
		)
	);
	return id;
}

/** one gift, with no settlement attempt on it yet. */
async function gift(contactId: string, over: GiftOptions = {}): Promise<string> {
	const {
		receivedAt = 1_700_000_000_000,
		totalMinor = 10_000,
		note = null,
		source = null,
		id = nextId(),
		recurringId = null,
		tributeKind = null,
		tributeHonoree = null,
		programId = null,
		formId = null,
		supporterPageId = null,
		chosenInterval = null,
		chosenMethod = null
	} = over;
	await run(
		stmt(
			`insert into donation (id, contact_id, total_minor, currency, received_at, source, note,
		                       recurring_id, tribute_kind, tribute_honoree, program_id, form_id,
		                       supporter_page_id, chosen_interval, chosen_method, created_at)
		 values (?, ?, ?, 'USD', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
			id,
			contactId,
			totalMinor,
			receivedAt,
			source,
			note,
			recurringId,
			tributeKind,
			tributeHonoree,
			programId,
			formId,
			supporterPageId,
			chosenInterval,
			chosenMethod
		)
	);
	return id;
}

/** one settlement attempt against a gift, and its id. */
async function attempt(
	donationId: string,
	direction: 'inbound' | 'refund',
	status: 'pending' | 'succeeded' | 'failed' | 'cancelled',
	occurredAt: number,
	amountMinor = 10_000,
	method = 'card'
): Promise<string> {
	const id = nextId();
	await run(
		stmt(
			`insert into payment (id, donation_id, amount_minor, currency, direction, method, status, occurred_at, created_at)
		 values (?, ?, ?, 'USD', ?, ?, ?, ?, 0)`,
			id,
			donationId,
			amountMinor,
			direction,
			method,
			status,
			occurredAt
		)
	);
	return id;
}

/** a dispute on one attempt, open where `outcome` is null. */
async function disputeOn(paymentId: string, outcome: 'won' | 'lost' | null): Promise<void> {
	await run(
		stmt(
			`insert into dispute (payment_id, outcome, closed_at, created_at, updated_at)
		 values (?, ?, ?, 0, 0)`,
			paymentId,
			outcome,
			outcome === null ? null : 1
		)
	);
}

describe('the gifts list', () => {
	it('names the donor on every gift', async () => {
		// a list that identified gifts only by uuid is not a screen a fundraiser can use.
		const ada = await donor('Ada Okafor');
		await gift(ada);

		const { donations } = await listDonations(db);
		expect(donations.map((d) => d.donorName)).toEqual(['Ada Okafor']);
	});

	it('lists gifts by business date, newest first', async () => {
		const ada = await donor('Ada Okafor');
		const older = await gift(ada, { receivedAt: 1_000 });
		const newer = await gift(ada, { receivedAt: 2_000 });

		const { donations } = await listDonations(db);
		expect(donations.map((d) => d.id)).toEqual([newer, older]);
	});

	it('breaks a tie on the business date by id, so the order never reshuffles', async () => {
		// `received_at` is Unix ms, so two gifts entered in one request tie on it — and an
		// unordered list is one that comes back differently on the next load.
		const ada = await donor('Ada Okafor');
		const first = await gift(ada, { receivedAt: 5_000 });
		const second = await gift(ada, { receivedAt: 5_000 });

		const { donations } = await listDonations(db);
		expect(donations.map((d) => d.id)).toEqual([second, first]);
	});

	it('hands the note over whole', async () => {
		// the donor wrote it to be read. it is stored, so a list that dropped it would be the
		// same loss the missing column was, moved one step later.
		const message = 'In memory of my mother, who taught at the school for thirty years.';
		const ada = await donor('Ada Okafor');
		await gift(ada, { note: message });

		const { donations } = await listDonations(db);
		expect(donations[0]?.note).toBe(message);
	});

	it('projects the state from the gift’s own attempts', async () => {
		// the read's half of the projection: the right `payment` rows reach it, keyed to the right
		// gift. which state each shape of rows produces is ./queries.spec.ts.
		const ada = await donor('Ada Okafor');
		const retried = await gift(ada, { receivedAt: 2_000 });
		const untouched = await gift(ada, { receivedAt: 1_000 });
		await attempt(retried, 'inbound', 'failed', 100);
		await attempt(retried, 'inbound', 'succeeded', 200);

		const { donations } = await listDonations(db);
		expect(donations.map((d) => [d.id, d.status])).toEqual([
			[retried, 'completed'],
			[untouched, 'pending']
		]);
	});

	it('ends the list at exactly a full batch', async () => {
		const ada = await donor('Ada Okafor');
		for (let i = 0; i < DONATION_LIST_LIMIT; i += 1) await gift(ada, { receivedAt: i });

		const { donations, next } = await listDonations(db);
		expect(donations).toHaveLength(DONATION_LIST_LIMIT);
		expect(next).toBeNull();
	});

	it('hands over every gift once across batches, newest first, through a tie on when it came', async () => {
		// every gift in the second batch arrived in the same millisecond as the last of the first, so
		// only the id tells where the list was left.
		const ada = await donor('Ada Okafor');
		const made: string[] = [];
		for (let i = 0; i < DONATION_LIST_LIMIT + 2; i += 1) {
			made.push(await gift(ada, { receivedAt: Math.max(1, i - 5) }));
		}
		// recorded last and dated first, so a list left off by its id alone would pass it over.
		const backdated = await gift(ada, { receivedAt: 0 });

		const first = await listDonations(db);
		expect(first.donations).toHaveLength(DONATION_LIST_LIMIT);
		const second = await listDonations(db, {}, parseKeysetCursor(first.next ?? ''));
		expect(second.donations).toHaveLength(3);
		expect(second.next).toBeNull();
		const ids = [...first.donations, ...second.donations].map((d) => d.id);
		expect(ids).toEqual([...made].reverse().concat(backdated));
	});

	it('says how often a charge’s plan runs, without publishing which plan', async () => {
		const ada = await donor('Ada Okafor');
		const plan = await commitment(ada);
		const collected = await gift(ada, { receivedAt: 2_000, recurringId: plan });
		const oneOff = await gift(ada, { receivedAt: 1_000 });

		const { donations } = await listDonations(db);
		expect(donations.map((d) => [d.id, d.interval])).toEqual([
			[collected, 'monthly'],
			[oneOff, null]
		]);
		expect(Object.keys(donations[0] ?? {})).not.toContain('recurringId');
	});

	it('brings the dedication back off the gift’s own columns', async () => {
		// the read's half: the two columns are selected and reach the projection paired. which
		// stored values become a dedication and which become none is ./queries.spec.ts.
		const ada = await donor('Ada Okafor');
		await gift(ada, { tributeKind: 'memory', tributeHonoree: 'Margaret Chen' });

		const { donations } = await listDonations(db);
		expect(donations[0]?.tribute).toEqual({ kind: 'memory', honoree: 'Margaret Chen' });
	});

	it('never carries the person the donor asked us to tell', async () => {
		// those columns are operational state the notification owns. a third party's name, address and
		// personal message reaching a browser are columns selected for no screen.
		const ada = await donor('Ada Okafor');
		const id = await gift(ada, { tributeKind: 'honor', tributeHonoree: 'Margaret Chen' });
		await run(
			stmt(
				`update donation set tribute_notify_name = 'Iris Chen',
			                     tribute_notify_email = 'iris@example.org',
			                     tribute_notify_message = 'Thinking of Iris.' where id = ?`,
				id
			)
		);

		const { donations } = await listDonations(db);
		// the honoree is on the same row and does cross, which is what makes the absences below
		// a claim about the projection rather than about the row being empty.
		expect(donations[0]?.tribute?.honoree).toBe('Margaret Chen');
		expect(JSON.stringify(donations)).not.toContain('iris@example.org');
		expect(JSON.stringify(donations)).not.toContain('Iris Chen');
		expect(JSON.stringify(donations)).not.toContain('Thinking of Iris.');
	});

	it('names the cause a gift was credited to', async () => {
		const programId = nextId();
		await run(
			stmt(
				`insert into program (id, name, status, created_at, updated_at)
			 values (?, 'Clean water', 'active', 0, 0)`,
				programId
			)
		);
		const ada = await donor('Ada Okafor');
		await gift(ada, { programId });

		const { donations } = await listDonations(db);
		expect(donations[0]).toMatchObject({ programId, programName: 'Clean water' });
	});

	// the join is left, because a gift credited to no cause is the ordinary one — an inner join
	// would drop every gift this deployment has taken.
	it('names none for a gift credited to no cause', async () => {
		const ada = await donor('Ada Okafor');
		await gift(ada);

		const { donations } = await listDonations(db);
		expect(donations).toHaveLength(1);
		expect(donations[0]?.programName).toBeNull();
	});

	it('hands back an empty list on a deployment that has taken no gifts', async () => {
		expect(await listDonations(db)).toEqual({ donations: [], next: null });
	});
});

describe('listDonations() — what a gift was made through', () => {
	afterEach(emptySupporterTables);

	/** the settings row the page `pageId` owns. */
	async function formOf(pageId: string): Promise<string> {
		const row = await first<{ form_id: string }>(
			stmt('select form_id from page where id = ?', pageId)
		);
		if (!row) throw new Error(`the fixture page ${pageId} is missing`);
		return row.form_id;
	}

	it('names the form, the campaign or the supporter page, and the donation page by its kind alone', async () => {
		const ada = await donor('Ada Okafor');
		const plan = await first<{ form_id: string }>(
			stmt('select form_id from recurring_plan where id = ?', await commitment(ada))
		);
		const campaign = await formOf(await insertPage(db, 'campaign'));
		const { pageId: supporterPageId } = await pendingPage(db, { title: 'Run for the shelter' });
		const donationPage = await formOf((await ensureDonationPage(db)).id);
		const throughs: [GiftOptions, unknown][] = [
			[{ formId: plan?.form_id ?? null }, { kind: 'form', name: 'General Fund' }],
			[{ formId: donationPage }, { kind: 'donation_page', name: null }],
			[{ formId: campaign }, { kind: 'campaign', name: CAMPAIGN_NAME }],
			[
				{ formId: donationPage, supporterPageId },
				{ kind: 'supporter_page', name: 'Run for the shelter' }
			],
			[{ source: 'Gala table' }, null]
		];
		for (const [through] of throughs) await gift(ada, through);

		const { donations } = await listDonations(db);
		expect(donations.map((d) => d.origin).reverse()).toEqual(throughs.map(([, origin]) => origin));
	});
});

describe('listDonations() — the status filter', () => {
	/** one gift per shape of attempts the projection answers, with the state it reads as. */
	async function seedEveryShape() {
		const ada = await donor('Ada Okafor');
		const shapes: [DonationStatus, string][] = [];
		const add = async (status: DonationStatus, attempts: (id: string) => Promise<unknown>) => {
			const id = await gift(ada);
			await attempts(id);
			shapes.push([status, id]);
		};
		await add('pending', async () => {});
		await add('pending', (id) => attempt(id, 'inbound', 'pending', 100));
		await add('pending', async (id) => {
			await attempt(id, 'inbound', 'failed', 100);
			await attempt(id, 'inbound', 'pending', 200);
		});
		await add('completed', (id) => attempt(id, 'inbound', 'succeeded', 100));
		await add('completed', async (id) => {
			await attempt(id, 'inbound', 'succeeded', 100);
			await attempt(id, 'inbound', 'failed', 200);
			await attempt(id, 'refund', 'pending', 300);
		});
		await add('failed', (id) => attempt(id, 'inbound', 'failed', 100));
		await add('cancelled', async (id) => {
			await attempt(id, 'inbound', 'failed', 100);
			await attempt(id, 'inbound', 'cancelled', 200);
		});
		// a tie on the business time falls to the greater id, as `latestOf` breaks it.
		await add('cancelled', async (id) => {
			await attempt(id, 'inbound', 'failed', 100);
			await attempt(id, 'inbound', 'cancelled', 100);
		});
		await add('refunded', async (id) => {
			await attempt(id, 'inbound', 'succeeded', 100);
			await attempt(id, 'refund', 'succeeded', 200);
		});
		await add('partially_refunded', async (id) => {
			await attempt(id, 'inbound', 'succeeded', 100);
			await attempt(id, 'refund', 'succeeded', 200, 4_000);
		});
		await add('disputed', async (id) => {
			await disputeOn(await attempt(id, 'inbound', 'succeeded', 100), null);
			await attempt(id, 'refund', 'succeeded', 200);
		});
		await add('completed', async (id) => {
			await disputeOn(await attempt(id, 'inbound', 'succeeded', 100), 'won');
			await attempt(id, 'refund', 'cancelled', 200);
		});
		// an open dispute names no state on a gift nothing was collected for.
		await add('failed', async (id) => {
			await disputeOn(await attempt(id, 'inbound', 'failed', 100), null);
		});
		return shapes;
	}

	it.each([
		'pending',
		'completed',
		'failed',
		'cancelled',
		'refunded',
		'partially_refunded',
		'disputed'
	] as const)('keeps exactly the gifts the projection reads as %s', async (status) => {
		const shapes = await seedEveryShape();
		const { donations } = await listDonations(db, { statuses: [status] });

		expect(donations.map((d) => d.id).sort()).toEqual(
			shapes
				.filter(([s]) => s === status)
				.map(([, id]) => id)
				.sort()
		);
		expect(donations.every((d) => d.status === status)).toBe(true);
	});

	it('ors the statuses asked for, and keeps every gift where none is', async () => {
		const shapes = await seedEveryShape();
		const kept = await listDonations(db, { statuses: ['failed', 'cancelled'] });
		expect(kept.donations.map((d) => d.status).sort()).toEqual([
			'cancelled',
			'cancelled',
			'failed',
			'failed'
		]);
		expect((await listDonations(db, { statuses: [] })).donations).toHaveLength(shapes.length);
	});
});

describe('listDonations() — the Method filter', () => {
	it('keeps the gifts whose rail is one asked for, read off the attempt `projectRail` reads', async () => {
		const ada = await donor('Ada Okafor');
		const card = await gift(ada);
		await attempt(card, 'inbound', 'succeeded', 100, 10_000, 'card');
		// collected by card: a later Venmo try the processor refused names no rail.
		const cardThenVenmo = await gift(ada);
		await attempt(cardThenVenmo, 'inbound', 'succeeded', 100, 10_000, 'card');
		await attempt(cardThenVenmo, 'inbound', 'failed', 200, 10_000, 'venmo');
		// nothing collected: the latest try is the rail.
		const triedVenmo = await gift(ada);
		await attempt(triedVenmo, 'inbound', 'failed', 100, 10_000, 'card');
		await attempt(triedVenmo, 'inbound', 'pending', 200, 10_000, 'venmo');
		const cash = await gift(ada);
		await attempt(cash, 'inbound', 'succeeded', 100, 10_000, 'cash');

		const ids = async (methods: Parameters<typeof listDonations>[1]) =>
			(await listDonations(db, methods)).donations.map((d) => d.id).sort();
		expect(await ids({ methods: ['card'] })).toEqual([card, cardThenVenmo].sort());
		expect(await ids({ methods: ['venmo', 'cash'] })).toEqual([triedVenmo, cash].sort());
	});

	it('keeps an unfinished repeating gift under the rail chosen for it, until another settles it', async () => {
		const ada = await donor('Ada Okafor');
		const chosen = { chosenInterval: 'monthly', chosenMethod: 'paypal' };
		const unfinished = await gift(ada, chosen);
		const settled = await gift(ada, chosen);
		await attempt(settled, 'inbound', 'succeeded', 100, 10_000, 'card');

		const ids = async (method: 'paypal' | 'card') =>
			(await listDonations(db, { methods: [method] })).donations.map((d) => d.id);
		expect(await ids('paypal')).toEqual([unfinished]);
		expect(await ids('card')).toEqual([settled]);
	});
});

describe('readGiftsByMonth()', () => {
	it('counts a gift in the month its money first moved, and only the once', async () => {
		// the month is the first *settled* inbound attempt's business time, which is the rule
		// `readDonorSummary` in ../contacts/queries.ts applies to a donor. a gift retried across a
		// month boundary is one gift in the month it collected in — counting the row again for the
		// second attempt would state more gifts than the deployment has taken.
		const ada = await donor('Ada Okafor');
		const first = await gift(ada);
		await attempt(first, 'inbound', 'failed', Date.UTC(2026, 7, 20));
		await attempt(first, 'inbound', 'succeeded', Date.UTC(2026, 8, 2));
		await attempt(first, 'inbound', 'succeeded', Date.UTC(2026, 9, 2));

		expect(await readGiftsByMonth(db)).toEqual([{ month: '2026-09', gifts: 1 }]);
	});

	it('counts nothing for a gift whose only attempt is still pending', async () => {
		// a gift with no succeeded attempt has taken no money, and a headline counting it would
		// state a month's giving off the strength of an intention.
		const ada = await donor('Ada Okafor');
		await attempt(await gift(ada), 'inbound', 'pending', Date.UTC(2026, 8, 2));

		expect(await readGiftsByMonth(db)).toEqual([]);
	});

	it('buckets on business time to the millisecond, and never on the gift’s own', async () => {
		// `received_at` is when the gift was made and `occurred_at` when the money moved. every
		// fixture here was received at one fixed instant, so a read grouping on the gift's column
		// would put both in one month.
		const ada = await donor('Ada Okafor');
		await attempt(await gift(ada), 'inbound', 'succeeded', Date.UTC(2026, 8, 1) - 1);
		await attempt(await gift(ada), 'inbound', 'succeeded', Date.UTC(2026, 8, 1));

		expect(await readGiftsByMonth(db)).toEqual([
			{ month: '2026-08', gifts: 1 },
			{ month: '2026-09', gifts: 1 }
		]);
	});
});

describe('listDonations() — the employer match', () => {
	/** a gift with a match row holding these columns, or none where `columns` is null. */
	async function matched(columns: Record<string, string | number> | null): Promise<string> {
		const id = await gift(await donor('Maya Reyes'));
		if (columns === null) return id;
		const names = Object.keys(columns);
		await run(
			stmt(
				`insert into gift_match (id, donation_id, token, created_at${names.map((n) => `, ${n}`).join('')})
				 values (?, ?, ?, 0${names.map(() => ', ?').join('')})`,
				nextId(),
				id,
				`${String(sequence).padStart(4, '0')}abcdefghjkmnpqrstvwxyz012345`,
				...Object.values(columns)
			)
		);
		return id;
	}

	/** one gift per word, one with nobody named and no stamps, and one recorded before matching. */
	async function seedEveryState() {
		const employer = 'Northwind';
		return {
			voided: await matched({
				employer,
				matched_at: 1,
				matched_by: 's',
				voided_at: 2,
				voided_by: 'system',
				void_reason: 'Gift refunded'
			}),
			matched: await matched({ employer, matched_at: 1, matched_by: 's', pack_sent_at: 1 }),
			filed: await matched({ filed_at: 1, filed_by: 'donor' }),
			send_failed: await matched({ employer, pack_failed_at: 1, reminded_at: 2 }),
			reminded: await matched({ employer, pack_sent_at: 1, reminded_at: 2 }),
			pack_sent: await matched({ employer, pack_sent_at: 1 }),
			untouched: await matched({}),
			before: await matched(null)
		};
	}

	it('carries each gift’s word and employer, and nothing for a gift recorded before matching', async () => {
		const ids = await seedEveryState();
		const { donations } = await listDonations(db);
		const byId = new Map(donations.map((d) => [d.id, d.match]));

		expect(byId.get(ids.voided)).toEqual({ status: 'voided', employer: 'Northwind' });
		expect(byId.get(ids.filed)).toEqual({ status: 'filed', employer: null });
		expect(byId.get(ids.untouched)).toEqual({ status: null, employer: null });
		expect(byId.get(ids.before)).toBeNull();
	});

	it.each(['voided', 'matched', 'filed', 'send_failed', 'reminded', 'pack_sent'] as const)(
		'filters to the gifts whose word is %s, as the row reads it',
		async (word) => {
			const ids = await seedEveryState();
			const { donations } = await listDonations(db, { matches: [word] });

			expect(donations.map((d) => d.id)).toEqual([ids[word]]);
			expect(donations[0]?.match?.status).toBe(word);
		}
	);

	it('filters to the gifts that name no employer, those recorded before matching among them', async () => {
		const ids = await seedEveryState();
		const { donations } = await listDonations(db, { matches: ['no_employer'] });

		expect(donations.map((d) => d.id).sort()).toEqual(
			[ids.filed, ids.untouched, ids.before].sort()
		);
	});

	it('ors the words asked for, and keeps every gift where none is', async () => {
		const ids = await seedEveryState();
		const either = await listDonations(db, { matches: ['matched', 'send_failed'] });
		expect(either.donations.map((d) => d.id).sort()).toEqual([ids.matched, ids.send_failed].sort());
		expect((await listDonations(db, { matches: [] })).donations).toHaveLength(8);
	});
});

describe('donor name stored per gift', () => {
	it('shows the gift’s own donor name on lists, recent gifts, recorded gift, and match gift, falling back to the contact', async () => {
		const contactId = await donor('Alice Smith');
		const aliceGift = await gift(contactId, { receivedAt: 1_700_000_000_000 });
		const bobGift = await gift(contactId, { receivedAt: 1_700_000_001_000 });
		await run(stmt(`update donation set donor_name = 'Bob Smith' where id = ?`, bobGift));
		await attempt(aliceGift, 'inbound', 'succeeded', 1_700_000_000_000);
		await attempt(bobGift, 'inbound', 'succeeded', 1_700_000_001_000);

		const listed = await listDonations(db);
		const byId = new Map(listed.donations.map((d) => [d.id, d.donorName]));
		expect(byId.get(aliceGift)).toBe('Alice Smith');
		expect(byId.get(bobGift)).toBe('Bob Smith');

		const recent = await readRecentGifts(db);
		expect(new Map(recent.map((d) => [d.id, d.donorName])).get(bobGift)).toBe('Bob Smith');
		expect(new Map(recent.map((d) => [d.id, d.donorName])).get(aliceGift)).toBe('Alice Smith');

		expect((await findRecordedGift(db, bobGift))?.donorName).toBe('Bob Smith');
		expect((await findRecordedGift(db, aliceGift))?.donorName).toBe('Alice Smith');

		expect((await readMatchGift(db, bobGift))?.donorName).toBe('Bob Smith');
		expect((await readMatchGift(db, aliceGift))?.donorName).toBe('Alice Smith');
	});
});
