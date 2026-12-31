import { STATUS_CODES } from 'node:http';
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '../db/client';
import { contact, dispute, donation, payment } from '../db/schema';
import { MINUTE_RUN, PACE } from '../outbox/budget';
import { parseContact } from '../contacts/contact-input';
import { commitDonor } from '../donations/donor';
import { readGiftPage, readGifts } from '../integrations/gift';
import { renderRefund, selectRefunds } from '../integrations/refund';
import type { WebhookEvent } from '../../webhooks/catalog';
import {
	DESTINATION_PAUSE_AFTER_MS,
	type PausedDestination,
	sendDueWebhooks,
	WEBHOOK_POST_TIMEOUT_MS,
	WEBHOOK_RETRY_JITTER,
	WEBHOOK_RETRY_SCHEDULE_MS
} from './deliver';
import type { EmailMessage, EmailProvider, SendResult } from '../email/provider';
import { createDestination, deleteDestination, resumeDestination } from './destinations';
import { mailPause } from './paused-mail';
import { stopRecurringPlan } from '../recurring/queries';
import {
	disputeOpenedWebhookStatements,
	giftRefundedWebhookStatements,
	recurringChargeFailedWebhookStatements,
	recurringGiftStartedWebhookStatements,
	webhookStatements
} from './events';
import { planStepsOf, statementsOf } from '../integrations/statements.testing';
import { all, client, first, run, stmt } from '$lib/server/db/database.testing';

// the delivery run against a real database, with each destination answered by a `fetch` written here.
//
// every gift is settled through `webhookStatements`, the statement the money path splices in, so
// the rows a run reads are the rows production writes. the clock is faked for `Date` alone: a run
// is handed the time it started at, as ../background/run.ts hands it, and the wall clock is set
// to the same moment, since the lease and the attempt's `webhook-timestamp` read it.
//
// a post is verified here by the Standard Webhooks algorithm as the spec states it
// (https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md,
// "Signature scheme" and "Verifying signatures"), written without ./sign.ts.

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	for (const table of [
		'webhook_delivery',
		'webhook_destination_event',
		'webhook_destination',
		'payment',
		'gift_match',
		'donation',
		'recurring_plan',
		'contact',
		'form'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(START);
	// the middle of the jitter, so every wait is its step exactly; a case about the jitter sets its own.
	vi.spyOn(Math, 'random').mockReturnValue(0.5);
});

afterEach(() => {
	vi.useRealTimers();
});

const START = new Date('2026-09-28T12:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const later = (ms: number) => new Date(START.getTime() + ms);

/** a run scheduled at `at`, with the wall clock there too. */
async function runAt(
	at: Date,
	fetch: typeof globalThis.fetch,
	onPaused: (destination: PausedDestination) => Promise<void> = async () => undefined
): Promise<void> {
	vi.setSystemTime(at);
	await sendDueWebhooks({ db, fetch, onPaused }, at);
}

/**
 * a run a minute up to `until` wherever something is due, each at the first minute boundary at
 * or after its earliest row falls due.
 */
async function runThrough(
	until: Date,
	fetch: typeof globalThis.fetch,
	onPaused?: (destination: PausedDestination) => Promise<void>
): Promise<void> {
	for (;;) {
		const due = await first<{ at: number | null }>(
			stmt(`select min(next_attempt_at) as at from webhook_delivery
			 where status = 'pending'
			   and destination_id in (select id from webhook_destination where paused_at is null)`)
		);
		if (due?.at == null) return;
		const fires = Math.ceil(due.at / MINUTE) * MINUTE;
		if (fires > until.getTime()) return;
		await runAt(new Date(fires), fetch, onPaused);
	}
}

let made = 0;

async function destination() {
	made += 1;
	const created = await createDestination(db, {
		url: `https://crm.example.org/hooks/${made}`,
		events: ['gift.made']
	});
	if (!created.ok) throw new Error(created.box);
	return created.destination;
}

/** a $50 gift from Ada Okafor, settled with its fan-out the way every caller commits one. */
async function settle(): Promise<string> {
	const contactId = uuidv7();
	const donationId = uuidv7();
	const paymentId = uuidv7();
	const at = new Date('2026-09-10T12:00:00.000Z');
	await db.batch([
		db.insert(contact).values({
			id: contactId,
			kind: 'individual',
			displayName: 'Ada Okafor',
			primaryEmail: 'ada@example.org'
		}),
		db
			.insert(donation)
			.values({ id: donationId, contactId, totalMinor: 5_000, currency: 'USD', receivedAt: at }),
		db.insert(payment).values({
			id: paymentId,
			donationId,
			amountMinor: 5_000,
			currency: 'USD',
			direction: 'inbound',
			method: 'check',
			status: 'succeeded',
			provider: 'manual',
			occurredAt: at
		}),
		...webhookStatements(db, { paymentId, contactId })
	]);
	return paymentId;
}

type Post = {
	readonly url: string;
	readonly headers: Headers;
	readonly body: string;
	readonly redirect: RequestRedirect | undefined;
	readonly signal: AbortSignal | null | undefined;
};

/** a `fetch` standing in for the receivers: each post recorded, and answered by `answer`. */
function receivers(answer: (post: Post) => Response | Error = () => new Response('ok')) {
	const posts: Post[] = [];
	const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const post = {
			url: String(input),
			headers: new Headers(init?.headers),
			body: String(init?.body),
			redirect: init?.redirect,
			signal: init?.signal
		};
		posts.push(post);
		const answered = answer(post);
		if (answered instanceof Error) throw answered;
		// the reason phrase a receiver's server puts on the wire; node's Response, unlike workerd's, does not make one up
		return answered.statusText === ''
			? new Response(answered.body, {
					status: answered.status,
					statusText: STATUS_CODES[answered.status] ?? '',
					headers: answered.headers
				})
			: answered;
	}) as typeof globalThis.fetch;
	return { fetch, posts };
}

/** the spec's verification, with its five-minute window around `now`. */
async function verifies(secret: string, post: Post, now: Date): Promise<boolean> {
	const id = post.headers.get('webhook-id');
	const timestamp = post.headers.get('webhook-timestamp');
	const signatures = post.headers.get('webhook-signature');
	if (id === null || timestamp === null || signatures === null) return false;
	if (Math.abs(now.getTime() / 1_000 - Number(timestamp)) > 5 * 60) return false;
	const keyBytes = Uint8Array.from(atob(secret.replace(/^whsec_/, '')), (c) => c.charCodeAt(0));
	const key = await crypto.subtle.importKey(
		'raw',
		keyBytes,
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['verify']
	);
	for (const versioned of signatures.split(' ')) {
		const [version, signature] = versioned.split(',');
		if (version !== 'v1' || signature === undefined) continue;
		const mac = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
		const content = new TextEncoder().encode(`${id}.${timestamp}.${post.body}`);
		if (await crypto.subtle.verify('HMAC', key, mac, content)) return true;
	}
	return false;
}

async function rows() {
	const results = await all<{
		id: string;
		status: string;
		attempts: number;
		next_attempt_at: number;
		leased_until: number | null;
		last_status: number | null;
		last_error: string | null;
		delivered_at: number | null;
	}>(
		stmt(`select id, status, attempts, next_attempt_at, leased_until, last_status, last_error,
		        delivered_at
		 from webhook_delivery order by destination_id`)
	);
	return results;
}

describe('sendDueWebhooks() — a gift made', () => {
	it('posts it to the destination signed, and records it delivered with the status and time', async () => {
		const target = await destination();
		const paymentId = await settle();
		const [owed] = await rows();
		const receiving = receivers(() => new Response('thanks', { status: 202 }));

		await runAt(START, receiving.fetch);

		expect(receiving.posts).toHaveLength(1);
		const [post] = receiving.posts;
		if (post === undefined) return;
		expect(post.url).toBe(target.url);
		expect(post.headers.get('content-type')).toBe('application/json');
		expect(post.headers.get('webhook-id')).toBe(owed?.id);
		expect(post.headers.get('webhook-timestamp')).toBe(String(START.getTime() / 1_000));
		expect(await verifies(target.signingSecret, post, START)).toBe(true);
		expect(JSON.parse(post.body)).toEqual({
			type: 'gift.made',
			timestamp: START.toISOString(),
			data: expect.objectContaining({
				id: paymentId,
				amount: '50.00',
				donor_name: 'Ada Okafor',
				donor_email: 'ada@example.org',
				status: 'settled'
			})
		});
		expect(await rows()).toEqual([
			expect.objectContaining({
				status: 'delivered',
				attempts: 1,
				leased_until: null,
				last_status: 202,
				last_error: null,
				delivered_at: START.getTime()
			})
		]);
	});

	it('carries the gift exactly as the read API answers it', async () => {
		await destination();
		await settle();
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		const {
			rows: [gift]
		} = await readGiftPage(db, { order: 'newest', limit: 1, after: null });
		expect(JSON.parse(receiving.posts[0]?.body ?? '{}').data).toEqual(gift);
	});

	it('does not verify against another destination’s secret', async () => {
		await destination();
		const other = await destination();
		await settle();
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		const toFirst = receiving.posts.find((post) => post.url !== other.url);
		if (toFirst === undefined) throw new Error('nothing was posted to the first destination');
		expect(await verifies(other.signingSecret, toFirst, START)).toBe(false);
	});

	it('posts a delivered row no second time', async () => {
		await destination();
		await settle();
		const receiving = receivers();

		await runAt(START, receiving.fetch);
		await runAt(new Date(START.getTime() + 25 * HOUR), receiving.fetch);

		expect(receiving.posts).toHaveLength(1);
	});
});

describe('sendDueWebhooks() — a post that fails', () => {
	it('waits out the published schedule, one step per failed post, and gives up after the last', async () => {
		await destination();
		await settle();
		const receiving = receivers(() => new Response('down for maintenance', { status: 503 }));

		let at = START;
		const waits: number[] = [];
		for (;;) {
			await runAt(at, receiving.fetch);
			const [row] = await rows();
			if (row?.status !== 'pending') break;
			waits.push(row.next_attempt_at - at.getTime());
			at = new Date(row.next_attempt_at);
		}

		expect(waits).toEqual([
			MINUTE,
			5 * MINUTE,
			30 * MINUTE,
			2 * HOUR,
			5 * HOUR,
			10 * HOUR,
			10 * HOUR,
			24 * HOUR,
			30 * HOUR
		]);
		expect(WEBHOOK_RETRY_SCHEDULE_MS).toEqual(waits);
		expect(receiving.posts).toHaveLength(10);
		expect(await rows()).toEqual([
			expect.objectContaining({
				status: 'failed',
				attempts: 10,
				leased_until: null,
				last_status: 503,
				last_error: '503 Service Unavailable — down for maintenance',
				delivered_at: null
			})
		]);
	});

	it('posts nothing before the next step is due', async () => {
		await destination();
		await settle();
		const receiving = receivers(() => new Response('no', { status: 500 }));

		await runAt(START, receiving.fetch);
		await runAt(new Date(START.getTime() + MINUTE - 1_000), receiving.fetch);

		expect(receiving.posts).toHaveLength(1);
	});

	it('spreads each wait by up to a tenth either way, so one outage’s rows do not retry as one', async () => {
		await destination();
		await settle();
		await settle();
		const receiving = receivers(() => new Response('', { status: 500 }));
		vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.999_999);

		await runAt(START, receiving.fetch);

		const waits = (await rows()).map((row) => row.next_attempt_at - START.getTime());
		expect(waits.sort((a, b) => a - b)).toEqual([54_000, 66_000]);
	});

	it('keeps a whole schedule, spread its earliest, past the pause, so a lone row pauses its destination', () => {
		const earliest = WEBHOOK_RETRY_SCHEDULE_MS.reduce(
			(sum, step) => sum + step * (1 - WEBHOOK_RETRY_JITTER),
			0
		);
		expect(earliest).toBeGreaterThan(DESTINATION_PAUSE_AFTER_MS);
	});

	it.each([
		[429, '900', 900_000],
		[503, '900', 900_000],
		[503, new Date(START.getTime() + 2 * HOUR).toUTCString(), 2 * HOUR],
		[503, '5', MINUTE],
		[503, String(10 * 24 * 60 * 60), 30 * HOUR],
		[500, '900', MINUTE],
		[503, 'soon', MINUTE]
	])(
		'on a %i asking to wait %s, waits %i ms: the longer of the step and the ask, within the longest step',
		async (status, asked, wait) => {
			await destination();
			await settle();
			const receiving = receivers(
				() => new Response('', { status, headers: { 'retry-after': asked } })
			);

			await runAt(START, receiving.fetch);

			const [row] = await rows();
			expect(row?.next_attempt_at).toBe(START.getTime() + wait);
		}
	);

	it('measures an ask from when the answer came, not from when the run began', async () => {
		await destination();
		await settle();
		const answeredAt = later(40_000);
		const receiving = receivers(() => {
			vi.setSystemTime(answeredAt);
			return new Response('', { status: 503, headers: { 'retry-after': '900' } });
		});

		await runAt(START, receiving.fetch);

		const [row] = await rows();
		expect(row?.next_attempt_at).toBe(answeredAt.getTime() + 900_000);
	});

	it('retries with the same webhook-id and a fresh timestamp and signature, each verifying', async () => {
		const target = await destination();
		await settle();
		let calls = 0;
		const receiving = receivers(() => {
			calls += 1;
			return new Response('', { status: calls === 1 ? 500 : 200 });
		});

		await runAt(START, receiving.fetch);
		const retryAt = new Date(START.getTime() + MINUTE);
		await runAt(retryAt, receiving.fetch);

		const [first, retry] = receiving.posts;
		if (first === undefined || retry === undefined) throw new Error('expected two posts');
		expect(retry.headers.get('webhook-id')).toBe(first.headers.get('webhook-id'));
		expect(retry.body).toBe(first.body);
		expect(retry.headers.get('webhook-timestamp')).toBe(String(retryAt.getTime() / 1_000));
		expect(retry.headers.get('webhook-signature')).not.toBe(first.headers.get('webhook-signature'));
		expect(await verifies(target.signingSecret, first, START)).toBe(true);
		expect(await verifies(target.signingSecret, retry, retryAt)).toBe(true);
		expect(await rows()).toEqual([
			expect.objectContaining({ status: 'delivered', attempts: 2, last_status: 200 })
		]);
	});

	// the stand-in never hangs; what bounds a receiver that does is the signal every post carries.
	it('hands every post a signal that ends it, so a receiver that never answers is a timeout', async () => {
		await destination();
		await settle();
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		expect(receiving.posts[0]?.signal).toBeInstanceOf(AbortSignal);
	});

	it('keeps the status of a refusal whose body breaks off mid-read', async () => {
		await destination();
		await settle();
		let pulls = 0;
		const broken = () =>
			new Response(
				new ReadableStream<Uint8Array>({
					pull(controller) {
						pulls += 1;
						if (pulls === 1) controller.enqueue(new TextEncoder().encode('upstream'));
						else controller.error(new TypeError('Network connection lost.'));
					}
				}),
				{ status: 502 }
			);

		await runAt(START, receivers(broken).fetch);

		expect(await rows()).toEqual([
			expect.objectContaining({
				status: 'pending',
				last_status: 502,
				last_error: '502 Bad Gateway — upstream'
			})
		]);
	});

	it.each([
		['a network fault', new TypeError('Network connection lost.')],
		['a timeout', new DOMException('The operation was aborted due to timeout', 'TimeoutError')]
	])('counts %s as a failed post with no status', async (_, fault) => {
		await destination();
		await settle();

		await runAt(START, receivers(() => fault).fetch);

		expect(await rows()).toEqual([
			expect.objectContaining({
				status: 'pending',
				attempts: 1,
				next_attempt_at: START.getTime() + MINUTE,
				last_status: null,
				last_error: String(fault)
			})
		]);
	});

	// the stand-in answers the 307 itself; what the runtime's `fetch` would do with one is its
	// `redirect` mode, and `manual` hands the 307 back rather than following it.
	it('follows no redirect and counts it a failed post', async () => {
		await destination();
		await settle();
		const receiving = receivers(
			() => new Response(null, { status: 307, headers: { location: 'https://elsewhere.example/' } })
		);

		await runAt(START, receiving.fetch);

		expect(receiving.posts.map((post) => post.redirect)).toEqual(['manual']);
		expect(await rows()).toEqual([
			expect.objectContaining({ status: 'pending', last_status: 307 })
		]);
	});

	it('marks when the destination began failing, and clears it on the post it next takes', async () => {
		const target = await destination();
		await settle();
		let calls = 0;
		const receiving = receivers(() => {
			calls += 1;
			return new Response('', { status: calls === 1 ? 500 : 200 });
		});
		const failingSince = async () =>
			(
				await first<{ failing_since: number | null }>(
					stmt('select failing_since from webhook_destination where id = ?', target.id)
				)
			)?.failing_since;

		await runAt(START, receiving.fetch);
		expect(await failingSince()).toBe(START.getTime());

		await runAt(new Date(START.getTime() + MINUTE), receiving.fetch);
		expect(await failingSince()).toBeNull();
	});
});

describe('sendDueWebhooks() — a destination failing for three days', () => {
	const failing = () => receivers(() => new Response('down', { status: 503 }));

	async function pausedAt(id: string) {
		return (
			await first<{ paused_at: number | null }>(
				stmt('select paused_at from webhook_destination where id = ?', id)
			)
		)?.paused_at;
	}

	it('pauses on a retry failing three days after the first failure, and says so once', async () => {
		const target = await destination();
		await settle();
		await settle();
		const receiving = failing();
		const paused = vi.fn(async (_: PausedDestination) => undefined);

		await runAt(START, receiving.fetch, paused);
		await runAt(later(MINUTE), receiving.fetch, paused);
		expect(await pausedAt(target.id)).toBeNull();

		const threeDays = later(DESTINATION_PAUSE_AFTER_MS);
		await runAt(threeDays, receiving.fetch, paused);

		expect(receiving.posts).toHaveLength(6);
		expect(await pausedAt(target.id)).toBe(threeDays.getTime());
		expect(paused).toHaveBeenCalledOnce();
		expect(paused).toHaveBeenCalledWith({ id: target.id, url: target.url, reason: 'failing' });
	});

	it('pauses a destination that never answers on a lone row’s retries, before the row runs out, and resumes it', async () => {
		const target = await destination();
		await settle();
		const receiving = failing();
		const paused = vi.fn(async (_: PausedDestination) => undefined);
		// every wait its earliest, the schedule at its shortest.
		vi.spyOn(Math, 'random').mockReturnValue(0);

		await runThrough(later(10 * 24 * HOUR), receiving.fetch, paused);

		expect(await pausedAt(target.id)).not.toBeNull();
		expect(paused).toHaveBeenCalledExactlyOnceWith({
			id: target.id,
			url: target.url,
			reason: 'failing'
		});
		expect(await resumeDestination(db, target.id, later(11 * 24 * HOUR))).toEqual({
			ok: true,
			requeued: 1
		});
	});

	it('does not pause on a row’s first failure, however long ago the failures began', async () => {
		const target = await destination();
		// an older row still failing keeps the mark three days back.
		vi.setSystemTime(later(-HOUR));
		await settle();
		vi.setSystemTime(START);
		await run(
			stmt(
				'update webhook_delivery set attempts = 1, next_attempt_at = ? where destination_id = ?',
				later(24 * HOUR).getTime(),
				target.id
			)
		);
		await run(
			stmt(
				'update webhook_destination set failing_since = ? where id = ?',
				START.getTime() - DESTINATION_PAUSE_AFTER_MS - HOUR,
				target.id
			)
		);
		await settle();
		const receiving = failing();
		const paused = vi.fn(async (_: PausedDestination) => undefined);

		await runAt(START, receiving.fetch, paused);
		expect(receiving.posts).toHaveLength(1);
		expect(await pausedAt(target.id)).toBeNull();

		await runAt(later(MINUTE), receiving.fetch, paused);
		expect(await pausedAt(target.id)).toBe(later(MINUTE).getTime());
		expect(paused).toHaveBeenCalledOnce();
	});

	it('does not pause on two quick failures after a quiet spell with nothing owed, and marks afresh', async () => {
		const target = await destination();
		await run(
			stmt(
				'update webhook_destination set failing_since = ? where id = ?',
				START.getTime() - 10 * 24 * HOUR,
				target.id
			)
		);
		await settle();
		const receiving = failing();
		const paused = vi.fn(async (_: PausedDestination) => undefined);

		await runAt(START, receiving.fetch, paused);
		await runAt(later(MINUTE), receiving.fetch, paused);

		expect(receiving.posts).toHaveLength(2);
		expect(await pausedAt(target.id)).toBeNull();
		expect(paused).not.toHaveBeenCalled();
		expect(
			(
				await first<{ failing_since: number }>(
					stmt('select failing_since from webhook_destination where id = ?', target.id)
				)
			)?.failing_since
		).toBe(START.getTime());
	});

	it('neither marks nor pauses on a failure landing the run no longer held the row for', async () => {
		const target = await destination();
		await settle();
		await run(stmt('update webhook_delivery set attempts = 1 where destination_id = ?', target.id));
		// a mark the row belongs to, far enough back that its retry failing would pause.
		const marked = START.getTime() - DESTINATION_PAUSE_AFTER_MS + 5 * MINUTE;
		// a later run took the row while this post was out: its lease is no longer this run's.
		const lostMidPost = (async () => {
			await run(stmt('update webhook_delivery set leased_until = ?', later(9 * MINUTE).getTime()));
			return new Response('', { status: 503 });
		}) as typeof fetch;
		const paused = vi.fn(async (_: PausedDestination) => undefined);

		await runAt(START, lostMidPost, paused);
		expect(
			await first(
				stmt('select paused_at, failing_since from webhook_destination where id = ?', target.id)
			)
		).toEqual({ paused_at: null, failing_since: null });

		await run(
			stmt('update webhook_delivery set leased_until = null, next_attempt_at = ?', START.getTime())
		);
		await run(
			stmt('update webhook_destination set failing_since = ? where id = ?', marked, target.id)
		);
		await runAt(later(10 * MINUTE), lostMidPost, paused);

		expect(await pausedAt(target.id)).toBeNull();
		expect(paused).not.toHaveBeenCalled();
	});

	it('starts the three days again from the first failure after a post is taken', async () => {
		const target = await destination();
		await settle();
		let answering = 503;
		const receiving = receivers(() => new Response('', { status: answering }));
		const paused = vi.fn(async (_: PausedDestination) => undefined);
		await runAt(START, receiving.fetch, paused);

		answering = 200;
		const taken = later(DESTINATION_PAUSE_AFTER_MS / 2);
		vi.setSystemTime(taken);
		await settle();
		await runAt(taken, receiving.fetch, paused);

		answering = 503;
		const failingAgain = new Date(taken.getTime() + HOUR);
		vi.setSystemTime(failingAgain);
		await settle();
		await runThrough(later(DESTINATION_PAUSE_AFTER_MS + 24 * HOUR), receiving.fetch, paused);

		expect(await pausedAt(target.id)).toBeNull();
		expect(paused).not.toHaveBeenCalled();
	});

	it('posts nothing more once paused, and tells of the pause no second time', async () => {
		const target = await destination();
		await settle();
		const receiving = failing();
		const paused = vi.fn(async (_: PausedDestination) => undefined);
		await runAt(START, receiving.fetch, paused);
		await runAt(later(DESTINATION_PAUSE_AFTER_MS), receiving.fetch, paused);
		const postsAtPause = receiving.posts.length;

		const fourthDay = later(DESTINATION_PAUSE_AFTER_MS + 24 * HOUR);
		vi.setSystemTime(fourthDay);
		await settle();
		await runThrough(fourthDay, receiving.fetch, paused);
		await runAt(fourthDay, receiving.fetch, paused);

		expect(receiving.posts).toHaveLength(postsAtPause);
		expect(paused).toHaveBeenCalledOnce();
		expect(await pausedAt(target.id)).toBe(later(DESTINATION_PAUSE_AFTER_MS).getTime());
		expect((await rows()).map((row) => row.status)).toEqual(['pending', 'pending']);
	});

	it('pauses at once on a 410, the row kept owed', async () => {
		const target = await destination();
		await settle();
		const receiving = receivers(() => new Response('', { status: 410 }));
		const paused = vi.fn(async (_: PausedDestination) => undefined);

		await runAt(START, receiving.fetch, paused);

		expect(await pausedAt(target.id)).toBe(START.getTime());
		expect(paused).toHaveBeenCalledExactlyOnceWith({
			id: target.id,
			url: target.url,
			reason: 'gone'
		});
		expect(await rows()).toEqual([
			expect.objectContaining({ status: 'pending', attempts: 1, last_status: 410 })
		]);
	});

	it('posts none of the destination’s other rows in the run that paused it', async () => {
		await destination();
		for (let gift = 0; gift < 5; gift++) await settle();
		const receiving = receivers(() => new Response('', { status: 410 }));

		await runAt(START, receiving.fetch);

		const unposted = (await rows()).filter((row) => row.attempts === 0);
		expect(receiving.posts.length).toBeLessThan(5);
		expect(unposted).toHaveLength(5 - receiving.posts.length);
		for (const row of unposted) expect(row).toMatchObject({ status: 'pending', last_status: null });
	});

	it('keeps the failing mark when a post in flight as the pause lands is taken', async () => {
		const target = await destination();
		await settle();
		await settle();
		let calls = 0;
		const receiving = receivers(() => new Response('', { status: calls === 1 ? 410 : 200 }));
		const staggered = (async (input: RequestInfo | URL, init?: RequestInit) => {
			calls += 1;
			if (calls > 1) await new Promise((resolve) => setTimeout(resolve, 5));
			return receiving.fetch(input, init);
		}) as typeof fetch;

		await runAt(START, staggered);

		expect(receiving.posts).toHaveLength(2);
		expect(
			await first(
				stmt('select paused_at, failing_since from webhook_destination where id = ?', target.id)
			)
		).toEqual({ paused_at: START.getTime(), failing_since: START.getTime() });
	});

	it('keeps the pause when telling of it throws, and never tells of it again', async () => {
		const target = await destination();
		await settle();
		const receiving = receivers(() => new Response('', { status: 410 }));
		const paused = vi.fn(async (_: PausedDestination) => {
			throw new Error('mail relay refused');
		});
		const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

		await runAt(START, receiving.fetch, paused);
		await runAt(later(DESTINATION_PAUSE_AFTER_MS), receiving.fetch, paused);

		expect(await pausedAt(target.id)).toBe(START.getTime());
		expect(paused).toHaveBeenCalledOnce();
		expect(logged).toHaveBeenCalledOnce();
		logged.mockRestore();
	});
});

describe('mailPause() — the paused-destination mail', () => {
	const ORIGIN = 'https://donate.example.org';

	beforeEach(async () => {
		await run(stmt('delete from auth_user'));
		await run(
			stmt(`insert into auth_user (id, name, email, email_verified, created_at, updated_at)
			 values ('01900000-0000-7000-8000-00000000a001', 'Hope Ops', 'ops@hope.example', 1, 0, 0)`)
		);
		await run(stmt('delete from org_profile'));
		await run(
			stmt(`insert into org_profile (id, legal_name, created_at, updated_at)
			 values ('default', 'Hope Foundation', 0, 0)`)
		);
	});

	/** an `EmailProvider` recording every message, answering each with `answer`. */
	function mailbox(answer: () => Promise<SendResult> = async () => ({ ok: true })) {
		const sent: EmailMessage[] = [];
		const email: EmailProvider = {
			async send(message) {
				sent.push(message);
				return answer();
			}
		};
		return { email, sent, onPaused: mailPause({ db, email, origin: ORIGIN }) };
	}

	it('mails joined members once for a pause, and no more on a fourth day', async () => {
		const target = await destination();
		await settle();
		const receiving = receivers(() => new Response('down', { status: 503 }));
		const { sent, onPaused } = mailbox();

		await runAt(START, receiving.fetch, onPaused);
		await runAt(later(DESTINATION_PAUSE_AFTER_MS), receiving.fetch, onPaused);
		const fourthDay = later(DESTINATION_PAUSE_AFTER_MS + 24 * HOUR);
		vi.setSystemTime(fourthDay);
		await settle();
		await runAt(fourthDay, receiving.fetch, onPaused);

		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({
			to: 'ops@hope.example',
			subject: 'A webhook destination was paused'
		});
		expect(sent[0]?.text).toContain(
			'Every delivery to the destination crm.example.org has failed for 3 days'
		);
		expect(sent[0]?.text).toContain(`${ORIGIN}/admin/integrations/webhooks/${target.id}`);
	});

	it('says a destination that answered 410 no longer exists', async () => {
		await destination();
		await settle();
		const { sent, onPaused } = mailbox();

		await runAt(START, receivers(() => new Response('', { status: 410 })).fetch, onPaused);

		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toContain('crm.example.org answered that it no longer exists');
	});

	it('logs a send that throws, keeps the pause, and mails no second time', async () => {
		const target = await destination();
		await settle();
		const receiving = receivers(() => new Response('', { status: 410 }));
		const { sent, onPaused } = mailbox(async () => {
			throw new Error('socket closed');
		});
		const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

		await runAt(START, receiving.fetch, onPaused);
		await runAt(later(DESTINATION_PAUSE_AFTER_MS), receiving.fetch, onPaused);

		expect(sent).toHaveLength(1);
		expect(logged.mock.calls).toEqual([
			[expect.stringContaining('an operator email failed: Error')],
			[expect.stringContaining(target.id), expect.any(Error)]
		]);
		const paused = await first<{ paused_at: number | null }>(
			stmt('select paused_at from webhook_destination where id = ?', target.id)
		);
		expect(paused?.paused_at).toBe(START.getTime());
		logged.mockRestore();
	});

	it('logs a send the host refused, naming the destination and why, and does not retry it', async () => {
		const target = await destination();
		await settle();
		const { sent, onPaused } = mailbox(async () => ({
			ok: false,
			reason: 'rejected',
			detail: 'Invalid RCPT TO: <ops@hope.example> 550 5.1.1 mailbox unavailable',
			indeterminate: false
		}));
		const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

		await runAt(START, receivers(() => new Response('', { status: 410 })).fetch, onPaused);

		expect(sent).toHaveLength(1);
		expect(logged.mock.calls).toEqual([
			['an operator email did not send: rejected: 550 5.1.1'],
			[expect.stringMatching(new RegExp(`${target.id}.* rejected: 550 5\\.1\\.1$`))]
		]);
		logged.mockRestore();
	});

	it('sends nothing where no members have joined, and logs that', async () => {
		const target = await destination();
		await settle();
		await run(stmt('delete from auth_user'));
		const { sent, onPaused } = mailbox();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

		await runAt(START, receivers(() => new Response('', { status: 410 })).fetch, onPaused);

		expect(sent).toEqual([]);
		expect(logged).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(target.id));
		logged.mockRestore();
	});
});

describe('resumeDestination() — the held window, re-sent', () => {
	/** a gift settled at `when`, and the id of the row it queued. */
	async function settleAt(when: Date): Promise<{ paymentId: string; rowId: string }> {
		vi.setSystemTime(when);
		const paymentId = await settle();
		const row = await first<{ id: string }>(
			stmt('select id from webhook_delivery where subject_id = ?', paymentId)
		);
		if (row === null) throw new Error('the gift queued no row');
		return { paymentId, rowId: row.id };
	}

	it('re-sends each held delivery once under its own webhook-id, and what follows flows', async () => {
		const target = await destination();
		let answering = 503;
		const receiving = receivers(() => new Response('', { status: answering }));

		// failing, broken by a post taken at 40 hours, so its last failure pauses nothing.
		const beforeWindow = await settleAt(START);
		await runThrough(later(40 * HOUR), receiving.fetch);
		answering = 200;
		await settleAt(later(40 * HOUR));
		await runAt(later(40 * HOUR), receiving.fetch);
		answering = 503;
		await runThrough(later(82 * HOUR), receiving.fetch);
		answering = 200;
		await settleAt(later(82 * HOUR));
		await runAt(later(82 * HOUR), receiving.fetch);

		answering = 503;
		// queued mid-minute: its first failure, a run later, is what starts the run of failures, and
		// its last, past three days of them, is what pauses the destination.
		const exhausted = await settleAt(later(83 * HOUR + 30_000));
		await runThrough(later(150 * HOUR), receiving.fetch);
		const unreadable = await settleAt(later(150 * HOUR));
		await run(stmt(`update payment set status = 'failed' where id = ?`, unreadable.paymentId));
		const retrying = await settleAt(later(150 * HOUR + 30_000));
		await runThrough(later(170 * HOUR), receiving.fetch);
		const whilePaused = await settleAt(later(171 * HOUR + 30_000));
		expect(
			(
				await first<{ paused_at: number | null }>(
					stmt('select paused_at from webhook_destination where id = ?', target.id)
				)
			)?.paused_at
		).not.toBeNull();

		const resumedAt = later(180 * HOUR);
		vi.setSystemTime(resumedAt);
		const resumed = await resumeDestination(db, target.id, resumedAt);
		expect(resumed).toEqual({ ok: true, requeued: 3 });

		answering = 200;
		const postedBefore = receiving.posts.length;
		await runAt(resumedAt, receiving.fetch);
		await runThrough(later(200 * HOUR), receiving.fetch);
		const resent = receiving.posts
			.slice(postedBefore)
			.map((post) => post.headers.get('webhook-id'));
		expect(resent.sort()).toEqual([exhausted.rowId, retrying.rowId, whilePaused.rowId].sort());

		const after = await settleAt(later(201 * HOUR));
		await runAt(later(201 * HOUR), receiving.fetch);
		expect(receiving.posts.at(-1)?.headers.get('webhook-id')).toBe(after.rowId);

		const statusOf = async (id: string) =>
			(
				await first<{ status: string }>(
					stmt('select status from webhook_delivery where id = ?', id)
				)
			)?.status;
		expect(await statusOf(beforeWindow.rowId)).toBe('failed');
		expect(await statusOf(unreadable.rowId)).toBe('dropped');
		for (const { rowId } of [exhausted, retrying, whilePaused, after]) {
			expect(await statusOf(rowId)).toBe('delivered');
		}
	});

	it('takes back a row a run is posting as its destination resumes, so that run lands nothing over it', async () => {
		const target = await destination();
		await settle();
		const pausedAndResumedMidPost = (async () => {
			await run(
				stmt(
					'update webhook_destination set paused_at = ?, failing_since = ? where id = ?',
					START.getTime(),
					START.getTime(),
					target.id
				)
			);
			await resumeDestination(db, target.id, START);
			return new Response('', { status: 503 });
		}) as typeof fetch;

		await runAt(START, pausedAndResumedMidPost);

		expect(await rows()).toEqual([
			expect.objectContaining({
				status: 'pending',
				attempts: 0,
				leased_until: null,
				last_status: null,
				next_attempt_at: START.getTime()
			})
		]);
	});

	it("lets a resumed backlog out at half the feed's pace a minute, in the order it was queued, and a destination beside it keeps flowing", async () => {
		const held = await destination();
		await settle();
		await runAt(START, receivers(() => new Response('', { status: 410 })).fetch);
		for (let gift = 0; gift < 44; gift++) await settle();

		const resumedAt = later(HOUR);
		vi.setSystemTime(resumedAt);
		expect(await resumeDestination(db, held.id, resumedAt)).toEqual({
			ok: true,
			requeued: 45
		});
		const results = await all<{ next_attempt_at: number }>(
			stmt('select next_attempt_at from webhook_delivery order by created_at, id')
		);
		// half the pace of forty a minute: one every three seconds.
		expect(results.map((row) => row.next_attempt_at - resumedAt.getTime())).toEqual(
			results.map((_, k) => k * 3_000)
		);

		const beside = await destination();
		vi.setSystemTime(new Date(resumedAt.getTime() + 1_000));
		await settle();
		const receiving = receivers();
		await runAt(new Date(resumedAt.getTime() + MINUTE), receiving.fetch);

		expect(receiving.posts.map((post) => post.url)).toContain(beside.url);
	});
});

describe("sendDueWebhooks() — a resumed backlog's run", () => {
	it('takes about half the claim of resumed rows a run, one more on the first, and posts the destination beside it its row', async () => {
		const held = await destination();
		await settle();
		await runAt(START, receivers(() => new Response('', { status: 410 })).fetch);
		for (let gift = 0; gift < 99; gift++) await settle();
		const resumedAt = later(HOUR);
		vi.setSystemTime(resumedAt);
		expect(await resumeDestination(db, held.id, resumedAt)).toEqual({ ok: true, requeued: 100 });
		const backlog = await all<{
			id: string;
		}>(stmt('select id from webhook_delivery'));
		const backlogIds = new Set(backlog.map((row) => row.id));
		// the gift settled for `beside` fans out to the resumed destination too, so the backlog is
		// told apart by its rows' ids and not by its address.
		const beside = await destination();
		vi.setSystemTime(new Date(resumedAt.getTime() + 1_000));
		await settle();
		const backlogPosts = (receiving: ReturnType<typeof receivers>) =>
			receiving.posts.filter((post) => backlogIds.has(post.headers.get('webhook-id') ?? '')).length;
		const postsTo = (receiving: ReturnType<typeof receivers>, url: string) =>
			receiving.posts.filter((post) => post.url === url).length;

		// rows 0..20 of the backlog are due a minute on, the first of them at the resume itself.
		const first = receivers();
		await runAt(new Date(resumedAt.getTime() + MINUTE), first.fetch);
		expect(backlogPosts(first)).toBe(21);
		expect(postsTo(first, beside.url)).toBe(1);

		// the next minute lets out rows 21..40: exactly half the feed's pace, with the claim not full.
		const second = receivers();
		await runAt(new Date(resumedAt.getTime() + 2 * MINUTE), second.fetch);
		expect(backlogPosts(second)).toBe(20);
	});
});

/** once `holds` answers true, polled. */
async function until(holds: () => Promise<boolean>): Promise<void> {
	while (!(await holds())) await new Promise((resolve) => setTimeout(resolve, 1));
}

/**
 * gifts 1, 2 and 4 owed to one destination and gift 3 to another, queued in that order, and a
 * `fetch` that answers the destination's first post `firstAnswer` at once, its second
 * `secondAnswer` once the first has landed, and any later one 200. the other destination's post is
 * answered once all three of the destination's rows have landed, so the lane that took gift 3 is
 * busy while the other lane lands the destination's second answer and then reaches gift 4. that
 * takes the lanes reaching the rows in the order they were queued; were it otherwise, gift 4 is
 * reached first and the specs using this fail rather than pass.
 */
async function twoAnswersThenMore(firstAnswer: () => Response, secondAnswer: () => Response) {
	const owing = await destination();
	const gifts = [await settle(), await settle(), await settle(), await settle()];
	const beside = await destination();
	await run(
		stmt(
			'update webhook_delivery set destination_id = ? where subject_id = ?',
			beside.id,
			gifts[2] ?? null
		)
	);
	const landed = async () =>
		(
			await first<{ n: number }>(
				stmt(
					'select count(*) as n from webhook_delivery where destination_id = ? and leased_until is null',
					owing.id
				)
			)
		)?.n ?? 0;
	const posts: string[] = [];
	const fetch = (async (input: RequestInfo | URL) => {
		const url = String(input);
		posts.push(url);
		if (url !== owing.url) {
			await until(async () => (await landed()) === 3);
			return new Response('ok');
		}
		const turn = posts.filter((post) => post === owing.url).length;
		if (turn === 1) return firstAnswer();
		if (turn === 2) {
			await until(async () => (await landed()) >= 1);
			return secondAnswer();
		}
		return new Response('ok');
	}) as typeof globalThis.fetch;
	return { owing, fetch, posts };
}

describe('sendDueWebhooks() — lanes', () => {
	it("posts to at most the feed's lanes at once, and to every destination it claimed", async () => {
		for (let made = 0; made < PACE.webhooks; made++) await destination();
		await settle();
		let inFlight = 0;
		let most = 0;
		const receiving = receivers(() => new Response('ok'));
		const slow = (async (input: RequestInfo | URL, init?: RequestInit) => {
			inFlight += 1;
			most = Math.max(most, inFlight);
			await new Promise((resolve) => setTimeout(resolve, 5));
			inFlight -= 1;
			return receiving.fetch(input, init);
		}) as typeof fetch;

		await runAt(START, slow);

		expect(most).toBe(MINUTE_RUN.webhooks.lanes);
		expect(new Set(receiving.posts.map((post) => post.url)).size).toBe(PACE.webhooks);
	});

	it('posts a destination nothing more in a run once a post to it fails, and the destination beside it all it is owed', async () => {
		const timingOut = await destination();
		for (let gift = 0; gift < 10; gift++) await settle();
		const beside = await destination();
		vi.setSystemTime(later(1_000));
		for (let gift = 0; gift < 5; gift++) await settle();
		// each post to it answers at the timeout, so without the hold its ten rows outlast the run.
		const receiving = receivers((post) => {
			if (post.url !== timingOut.url) return new Response('ok');
			vi.setSystemTime(Date.now() + WEBHOOK_POST_TIMEOUT_MS);
			return new DOMException('The operation was aborted due to timeout', 'TimeoutError');
		});
		const runsAt = later(MINUTE);

		await runAt(runsAt, receiving.fetch);

		const toTimingOut = receiving.posts.filter((post) => post.url === timingOut.url);
		expect(toTimingOut.length).toBeGreaterThan(0);
		expect(toTimingOut.length).toBeLessThanOrEqual(MINUTE_RUN.webhooks.lanes);
		expect(receiving.posts.filter((post) => post.url === beside.url)).toHaveLength(5);
		const results = await all<{
			status: string;
			attempts: number;
			next_attempt_at: number;
			leased_until: number | null;
			last_status: number | null;
		}>(
			stmt(
				`select status, attempts, next_attempt_at, leased_until, last_status
			 from webhook_delivery where destination_id = ? and attempts = 0`,
				timingOut.id
			)
		);
		expect(results).toHaveLength(15 - toTimingOut.length);
		for (const row of results) {
			expect(row).toMatchObject({
				status: 'pending',
				leased_until: null,
				last_status: null,
				next_attempt_at: runsAt.getTime() + MINUTE
			});
		}
	});

	it('holds the rest of a run’s rows for a destination to the earliest next attempt of its failed posts, though the later failure lands last', async () => {
		const throttled = (hours: number) => () =>
			new Response('', {
				status: 429,
				headers: { 'retry-after': later(hours * HOUR).toUTCString() }
			});
		const receiving = await twoAnswersThenMore(
			() => new Response('down', { status: 503 }),
			throttled(5)
		);

		await runAt(START, receiving.fetch);

		expect(receiving.posts.filter((post) => post === receiving.owing.url)).toHaveLength(2);
		const owed = await all<{ status: string; attempts: number; next_attempt_at: number }>(
			stmt(
				'select status, attempts, next_attempt_at from webhook_delivery where destination_id = ? order by attempts desc, next_attempt_at',
				receiving.owing.id
			)
		);
		expect(owed).toEqual([
			{ status: 'pending', attempts: 1, next_attempt_at: START.getTime() + MINUTE },
			{ status: 'pending', attempts: 1, next_attempt_at: START.getTime() + 5 * HOUR },
			{ status: 'pending', attempts: 0, next_attempt_at: START.getTime() + MINUTE }
		]);
	});
});

describe('sendDueWebhooks() — what is not sent', () => {
	it('sends a paused destination nothing, and leaves its rows owed', async () => {
		await destination();
		await settle();
		await runAt(START, receivers(() => new Response('', { status: 410 })).fetch);
		vi.setSystemTime(later(HOUR));
		await settle();
		const receiving = receivers();

		await runAt(later(HOUR), receiving.fetch);
		await runAt(later(2 * HOUR), receiving.fetch);

		expect(receiving.posts).toEqual([]);
		expect((await rows()).map((row) => [row.status, row.attempts]).sort()).toEqual([
			['pending', 0],
			['pending', 1]
		]);
	});

	it('drops a row whose gift cannot be read, unposted, and says why', async () => {
		await destination();
		const paymentId = await settle();
		await run(stmt(`update payment set status = 'failed' where id = ?`, paymentId));
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		expect(receiving.posts).toEqual([]);
		expect(await rows()).toEqual([
			expect.objectContaining({
				status: 'dropped',
				attempts: 0,
				last_error: `The settled gift ${paymentId} this event was queued for could not be read.`
			})
		]);
	});
});

describe('sendDueWebhooks() — a destination deleted while a run posts to it', () => {
	/** a `fetch` that deletes the destination `id` while its post is out, then answers `status`. */
	function deletedMidPost(id: string, status: number) {
		const posts: string[] = [];
		const fetch = (async (input: RequestInfo | URL) => {
			posts.push(String(input));
			await deleteDestination(db, id, START);
			return new Response('answered', { status });
		}) as typeof globalThis.fetch;
		return { fetch, posts };
	}

	it('lands the post already out with the answer it got', async () => {
		const target = await destination();
		await settle();
		const { fetch, posts } = deletedMidPost(target.id, 200);

		await runAt(START, fetch);

		expect(posts).toEqual([target.url]);
		expect(await rows()).toEqual([
			expect.objectContaining({ status: 'delivered', last_status: 200, leased_until: null })
		]);
	});

	it('neither marks nor pauses it when that post fails, and tells of no pause', async () => {
		const target = await destination();
		await settle();
		const paused: PausedDestination[] = [];
		const { fetch } = deletedMidPost(target.id, 410);

		await runAt(START, fetch, async (destination) => {
			paused.push(destination);
		});

		expect(paused).toEqual([]);
		expect(
			await first(
				stmt('select paused_at, failing_since from webhook_destination where id = ?', target.id)
			)
		).toEqual({ paused_at: null, failing_since: null });
	});

	it('drops every row it was owed, the ones a run held as it was deleted included, and posts none again', async () => {
		const target = await destination();
		for (let gift = 0; gift < 6; gift++) await settle();
		const { fetch } = deletedMidPost(target.id, 503);

		await runAt(START, fetch);
		expect((await rows()).map((row) => row.status)).toContain('pending');

		const receiving = receivers();
		await runAt(later(3 * MINUTE), receiving.fetch);

		expect(receiving.posts).toEqual([]);
		expect(await rows()).toEqual(
			Array.from({ length: 6 }, () =>
				expect.objectContaining({
					status: 'dropped',
					leased_until: null,
					last_error: 'Its destination was deleted.'
				})
			)
		);
	});
});

describe('sendDueWebhooks() — what a run reads', () => {
	/**
	 * sqlite's plan for every read and update one run makes, with a paused destination holding
	 * `backlog` rows and a deleted one with `backlog` delivered, beside one row due to a destination
	 * taking what it is sent.
	 */
	async function planOfRun(backlog: number): Promise<string[]> {
		for (const table of ['webhook_delivery', 'webhook_destination_event', 'webhook_destination']) {
			await run(stmt(`delete from ${table}`));
		}
		vi.setSystemTime(START);
		const paused = await destination();
		const deleted = await destination();
		for (let gift = 0; gift < backlog; gift++) await settle();
		await run(
			stmt(
				`update webhook_delivery set status = 'delivered', delivered_at = ?, attempts = 1
			 where destination_id = ?`,
				START.getTime(),
				deleted.id
			)
		);
		await deleteDestination(db, deleted.id, START);
		await runAt(
			START,
			receivers((post) => new Response('', { status: post.url === paused.url ? 410 : 200 })).fetch
		);

		await destination();
		vi.setSystemTime(later(HOUR));
		await settle();
		vi.setSystemTime(later(HOUR));
		const ran = await statementsOf((handle) =>
			sendDueWebhooks(
				{ db: handle, fetch: receivers().fetch, onPaused: async () => undefined },
				later(HOUR)
			)
		);
		return planStepsOf(ran);
	}

	it('reads the delivery table through an index however long a paused or deleted destination’s backlog', async () => {
		const plan = await planOfRun(120);

		expect(plan).toContainEqual(
			expect.stringMatching(/^SEARCH webhook_delivery USING INDEX webhook_delivery_due_idx\b/)
		);
		expect(plan).not.toContainEqual(expect.stringMatching(/^SCAN webhook_delivery\b/));
	});
});

describe('sendDueWebhooks() — a gift refunded and a dispute opened', () => {
	afterEach(async () => {
		await run(stmt('delete from dispute'));
	});

	async function listening(events: readonly WebhookEvent[]) {
		const created = await createDestination(db, {
			url: `https://crm.example.org/hooks/${uuidv7()}`,
			events
		});
		if (!created.ok) throw new Error(created.box);
		return created.destination;
	}

	const WITHDRAWN_AT = new Date('2026-09-15T08:00:00.000Z');
	const RESPOND_BY = new Date('2026-10-01T23:59:59.000Z');

	/**
	 * $20 of the settled gift `giftId` back, as a refund or as a dispute (`open` or `lost`), and what
	 * that owes each destination, in one batch the way ../books/writes.ts splices it.
	 */
	async function withdraw(
		giftId: string,
		as: { readonly dispute?: 'open' | 'lost' } = {}
	): Promise<string> {
		const [gift] = await db.select().from(payment).where(eq(payment.id, giftId));
		if (gift === undefined) throw new Error('no gift to withdraw from');
		const refundId = uuidv7();
		await db.batch([
			db.insert(payment).values({
				id: refundId,
				donationId: gift.donationId,
				amountMinor: 2_000,
				currency: 'USD',
				direction: 'refund',
				method: 'check',
				status: 'succeeded',
				provider: 'manual',
				occurredAt: WITHDRAWN_AT,
				parentPaymentId: giftId
			}),
			...(as.dispute === undefined
				? []
				: [
						db.insert(dispute).values({
							paymentId: refundId,
							respondBy: RESPOND_BY,
							reason: 'fraudulent',
							...(as.dispute === 'lost' ? { outcome: 'lost', closedAt: WITHDRAWN_AT } : {})
						})
					]),
			as.dispute === 'open'
				? disputeOpenedWebhookStatements(db, refundId)
				: giftRefundedWebhookStatements(db, refundId)
		]);
		return refundId;
	}

	it('posts a refund signed, as the refund and the gift as the read API answers it now', async () => {
		const target = await listening(['gift.refunded']);
		const giftId = await settle();
		const refundId = await withdraw(giftId);
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		const gift = (await readGifts(db, [giftId])).get(giftId);
		expect(gift).toMatchObject({ status: 'partially_refunded', amount_refunded_minor: 2_000 });
		const [post] = receiving.posts;
		expect(post?.url).toBe(target.url);
		if (post === undefined) return;
		expect(await verifies(target.signingSecret, post, START)).toBe(true);
		expect(JSON.parse(post.body)).toEqual({
			type: 'gift.refunded',
			timestamp: START.toISOString(),
			data: {
				id: refundId,
				occurred_at: WITHDRAWN_AT.toISOString(),
				amount: '20.00',
				amount_minor: 2_000,
				currency: 'USD',
				source: 'refund',
				gift
			}
		});
		expect(await rows()).toEqual([expect.objectContaining({ status: 'delivered' })]);
	});

	it('sends a refund as the bytes of the refund rendering every feed shares', async () => {
		await listening(['gift.refunded']);
		const giftId = await settle();
		const refundId = await withdraw(giftId);
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		const [refund] = await selectRefunds(db).where(eq(payment.id, refundId));
		const gift = (await readGifts(db, [giftId])).get(giftId);
		if (refund === undefined) throw new Error('the refund was not read back');
		expect(receiving.posts[0]?.body).toBe(
			JSON.stringify({
				type: 'gift.refunded',
				timestamp: START.toISOString(),
				data: renderRefund(refund, gift)
			})
		);
	});

	it('names a lost dispute’s withdrawal as a dispute', async () => {
		await listening(['gift.refunded']);
		await withdraw(await settle(), { dispute: 'lost' });
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		expect(JSON.parse(receiving.posts[0]?.body ?? '{}').data.source).toBe('dispute');
	});

	it('posts a dispute opened as its withdrawal, its respond-by, and the gift', async () => {
		const target = await listening(['gift.dispute_opened']);
		const giftId = await settle();
		const withdrawalId = await withdraw(giftId, { dispute: 'open' });
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		const gift = (await readGifts(db, [giftId])).get(giftId);
		expect(gift).toMatchObject({ dispute_open: true });
		expect(receiving.posts.map((post) => post.url)).toEqual([target.url]);
		expect(JSON.parse(receiving.posts[0]?.body ?? '{}')).toEqual({
			type: 'gift.dispute_opened',
			timestamp: START.toISOString(),
			data: {
				id: withdrawalId,
				opened_at: WITHDRAWN_AT.toISOString(),
				amount: '20.00',
				amount_minor: 2_000,
				currency: 'USD',
				respond_by: RESPOND_BY.toISOString(),
				gift
			}
		});
	});

	it('answers a respond-by the processor never named with null', async () => {
		await listening(['gift.dispute_opened']);
		const withdrawalId = await withdraw(await settle(), { dispute: 'open' });
		await db.update(dispute).set({ respondBy: null }).where(eq(dispute.paymentId, withdrawalId));
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		expect(JSON.parse(receiving.posts[0]?.body ?? '{}').data.respond_by).toBeNull();
	});

	it('drops a refund that stopped standing after it was queued, unposted, and says why', async () => {
		await listening(['gift.refunded']);
		const refundId = await withdraw(await settle());
		await db.update(payment).set({ status: 'cancelled' }).where(eq(payment.id, refundId));
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		expect(receiving.posts).toEqual([]);
		expect(await rows()).toEqual([
			expect.objectContaining({
				status: 'dropped',
				attempts: 0,
				last_status: null,
				last_error:
					'The refund this event was queued for no longer stands: it failed, or its dispute no longer reads as lost. It was not sent.'
			})
		]);
	});

	it('drops a row whose refund cannot be read, unposted, and says why', async () => {
		await listening(['gift.refunded']);
		const refundId = await withdraw(await settle());
		await db.delete(payment).where(eq(payment.id, refundId));
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		expect(receiving.posts).toEqual([]);
		expect(await rows()).toEqual([
			expect.objectContaining({
				status: 'dropped',
				last_error: `The refund ${refundId} this event was queued for could not be read.`
			})
		]);
	});
});

describe('sendDueWebhooks() — a donor added and a donor updated', () => {
	async function listening(events: readonly WebhookEvent[]) {
		const created = await createDestination(db, {
			url: `https://crm.example.org/hooks/${uuidv7()}`,
			events
		});
		if (!created.ok) throw new Error(created.box);
		return created.destination;
	}

	async function donorOf(paymentId: string): Promise<string> {
		const [row] = await db
			.select({ contactId: donation.contactId })
			.from(donation)
			.innerJoin(payment, eq(payment.donationId, donation.id))
			.where(eq(payment.id, paymentId));
		if (row === undefined) throw new Error('no donor for that gift');
		return row.contactId;
	}

	it('posts a donor added signed, as the read API’s donor and their first gift', async () => {
		const target = await listening(['donor.added']);
		const giftId = await settle();
		const donorId = await donorOf(giftId);
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		const [post] = receiving.posts;
		expect(receiving.posts.map((p) => p.url)).toEqual([target.url]);
		if (post === undefined) return;
		expect(await verifies(target.signingSecret, post, START)).toBe(true);
		expect(JSON.parse(post.body)).toEqual({
			type: 'donor.added',
			timestamp: START.toISOString(),
			data: {
				id: donorId,
				name: 'Ada Okafor',
				email: 'ada@example.org',
				consent: 'unasked',
				created_at: START.toISOString(),
				updated_at: START.toISOString(),
				first_gift: (await readGifts(db, [giftId])).get(giftId)
			}
		});
		expect(await rows()).toEqual([expect.objectContaining({ status: 'delivered' })]);
	});

	it('posts a donor updated signed, as the donor stands at send', async () => {
		const target = await listening(['donor.updated']);
		const donorId = await donorOf(await settle());
		const CHANGED = new Date(START.getTime() + MINUTE);
		vi.setSystemTime(CHANGED);
		const returning = parseContact({
			kind: 'individual',
			first_name: 'Ada',
			last_name: 'Okafor',
			primary_email: 'ada@example.org'
		});
		if (!returning.ok) throw new Error('the fixture donor does not parse');
		await commitDonor(db, returning.value, true);
		const receiving = receivers();

		await runAt(new Date(CHANGED.getTime() + MINUTE), receiving.fetch);

		const [post] = receiving.posts;
		expect(receiving.posts.map((p) => p.url)).toEqual([target.url]);
		if (post === undefined) return;
		expect(await verifies(target.signingSecret, post, new Date(CHANGED.getTime() + MINUTE))).toBe(
			true
		);
		expect(JSON.parse(post.body)).toEqual({
			type: 'donor.updated',
			timestamp: CHANGED.toISOString(),
			data: {
				id: donorId,
				name: 'Ada Okafor',
				email: 'ada@example.org',
				consent: 'agreed',
				created_at: START.toISOString(),
				updated_at: CHANGED.toISOString()
			}
		});
	});

	it('emits each gift’s typed donor_name on gift.made and donor.added.first_gift while keeping contact.display_name on donor.added and donor.updated', async () => {
		await listening(['gift.made', 'donor.added', 'donor.updated']);
		const contactId = uuidv7();
		const donationId = uuidv7();
		const paymentId = uuidv7();
		const at = new Date('2026-09-10T12:00:00.000Z');
		await db.batch([
			db.insert(contact).values({
				id: contactId,
				kind: 'individual',
				displayName: 'Alice Smith',
				primaryEmail: 'alice@example.org'
			}),
			db.insert(donation).values({
				id: donationId,
				contactId,
				donorName: 'Bob Smith',
				totalMinor: 5_000,
				currency: 'USD',
				receivedAt: at
			}),
			db.insert(payment).values({
				id: paymentId,
				donationId,
				amountMinor: 5_000,
				currency: 'USD',
				direction: 'inbound',
				method: 'check',
				status: 'succeeded',
				provider: 'manual',
				occurredAt: at
			}),
			...webhookStatements(db, { paymentId, contactId })
		]);
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		const CHANGED = new Date(START.getTime() + MINUTE);
		vi.setSystemTime(CHANGED);
		const returning = parseContact({
			kind: 'individual',
			first_name: 'Bob',
			last_name: 'Smith',
			primary_email: 'alice@example.org'
		});
		if (!returning.ok) throw new Error('the fixture donor does not parse');
		await commitDonor(db, returning.value, true);
		await runAt(new Date(CHANGED.getTime() + MINUTE), receiving.fetch);

		const byType = new Map(
			receiving.posts.map((p) => {
				const parsed = JSON.parse(p.body) as { type: string; data: Record<string, unknown> };
				return [parsed.type, parsed.data] as const;
			})
		);
		expect([...byType.keys()].sort()).toEqual(['donor.added', 'donor.updated', 'gift.made']);
		expect(byType.get('gift.made')).toMatchObject({
			id: paymentId,
			donor_name: 'Bob Smith'
		});
		expect(byType.get('donor.added')).toMatchObject({
			id: contactId,
			name: 'Alice Smith',
			first_gift: expect.objectContaining({
				id: paymentId,
				donor_name: 'Bob Smith'
			})
		});
		expect(byType.get('donor.updated')).toMatchObject({
			id: contactId,
			name: 'Alice Smith'
		});
	});

	it('drops a donor row whose donor cannot be read, unposted, and says why', async () => {
		await listening(['donor.added']);
		const giftId = await settle();
		const donorId = await donorOf(giftId);
		await run(stmt('update webhook_delivery set subject_id = ?', uuidv7()));
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		expect(receiving.posts).toEqual([]);
		const [row] = await rows();
		expect(row).toMatchObject({ status: 'dropped', attempts: 0 });
		expect(row?.last_error).toMatch(
			/^The donor [0-9a-f-]{36} this event was queued for could not be read\.$/
		);
		expect(row?.last_error).not.toContain(donorId);
	});
});

describe('sendDueWebhooks() — a recurring gift started, ended, and its charge failed', () => {
	const DONOR_ID = '019fb900-0000-7000-8000-000000000001';
	const PLAN_ID = '019fb900-0000-7000-8000-000000000002';

	async function listening(events: readonly WebhookEvent[]) {
		const created = await createDestination(db, {
			url: `https://crm.example.org/hooks/${uuidv7()}`,
			events
		});
		if (!created.ok) throw new Error(created.box);
		return created.destination;
	}

	/** a $25 monthly commitment from Ada Okafor, opened with the rows it owes. */
	async function open(): Promise<void> {
		const account = await first<{ id: string }>(
			stmt(`select id from account where is_postable = 1 and code = '4110'`)
		);
		await client.batch([
			stmt(
				`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
				                   suggested_amounts, allowed_origins, created_at, updated_at)
				 values ('frm_webhookplan1', 'General Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
				account?.id ?? null
			),
			stmt(
				`insert into contact (id, kind, display_name, created_at, updated_at)
				 values (?, 'individual', 'Ada Okafor', 0, 0)`,
				DONOR_ID
			)
		]);
		await run(
			stmt(
				`insert into recurring_plan (id, contact_id, form_id, amount_minor, currency, interval,
			                             status, provider, provider_subscription_id,
			                             provider_customer_id, started_at, next_charge_at, ended_at,
			                             created_at, updated_at)
			 values (?, ?, 'frm_webhookplan1', 2500, 'USD', 'monthly', 'active', 'stripe',
			         'sub_webhook1', 'cus_webhook1', ?, ?, null, ?, ?)`,
				PLAN_ID,
				DONOR_ID,
				Date.parse('2026-09-03T12:00:00.000Z'),
				Date.parse('2026-10-03T12:00:00.000Z'),
				START.getTime(),
				START.getTime()
			)
		);
		await db.batch(recurringGiftStartedWebhookStatements(db, { id: PLAN_ID, status: 'active' }));
	}

	it('posts a recurring gift started signed, as the read API’s recurring gift', async () => {
		const target = await listening(['recurring_gift.started']);
		await open();
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		const [post] = receiving.posts;
		expect(receiving.posts.map((p) => p.url)).toEqual([target.url]);
		if (post === undefined) return;
		expect(await verifies(target.signingSecret, post, START)).toBe(true);
		expect(JSON.parse(post.body)).toEqual({
			type: 'recurring_gift.started',
			timestamp: START.toISOString(),
			data: {
				id: PLAN_ID,
				donor_id: DONOR_ID,
				amount: '25.00',
				amount_minor: 2500,
				currency: 'USD',
				frequency: 'monthly',
				status: 'active',
				next_charge_at: '2026-10-03T12:00:00.000Z',
				started_at: '2026-09-03T12:00:00.000Z',
				updated_at: START.toISOString()
			}
		});
		expect(await rows()).toEqual([expect.objectContaining({ status: 'delivered' })]);
	});

	it('posts a recurring gift ended as the recurring gift stands at send', async () => {
		const target = await listening(['recurring_gift.ended']);
		await open();
		const STOPPED = new Date(START.getTime() + MINUTE);
		vi.setSystemTime(STOPPED);
		await stopRecurringPlan(db, PLAN_ID, STOPPED);
		const receiving = receivers();

		await runAt(new Date(STOPPED.getTime() + MINUTE), receiving.fetch);

		const [post] = receiving.posts;
		expect(receiving.posts.map((p) => p.url)).toEqual([target.url]);
		if (post === undefined) return;
		expect(JSON.parse(post.body)).toEqual({
			type: 'recurring_gift.ended',
			timestamp: STOPPED.toISOString(),
			data: expect.objectContaining({
				id: PLAN_ID,
				status: 'stopped',
				next_charge_at: null,
				updated_at: STOPPED.toISOString()
			})
		});
	});

	/** the processor's report of the second attempt at the October collection failing. */
	const failedAttempt = {
		attemptKey: 'evt_failed_2',
		attemptCount: 2,
		nextRetryAt: new Date('2026-10-08T12:00:00.000Z'),
		failedAt: new Date('2026-10-05T12:00:00.000Z'),
		amountMinor: 2500,
		currency: 'USD'
	};

	it('posts a recurring charge failed signed, as the attempt and the read API’s recurring gift', async () => {
		const target = await listening(['recurring_gift.charge_failed']);
		await open();
		await db.batch([recurringChargeFailedWebhookStatements(db, PLAN_ID, failedAttempt)]);
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		const [post] = receiving.posts;
		expect(receiving.posts.map((p) => p.url)).toEqual([target.url]);
		if (post === undefined) return;
		expect(await verifies(target.signingSecret, post, START)).toBe(true);
		expect(JSON.parse(post.body)).toEqual({
			type: 'recurring_gift.charge_failed',
			timestamp: START.toISOString(),
			data: {
				attempt_count: 2,
				next_retry_at: '2026-10-08T12:00:00.000Z',
				failed_at: '2026-10-05T12:00:00.000Z',
				amount: '25.00',
				amount_minor: 2500,
				currency: 'USD',
				recurring_gift: {
					id: PLAN_ID,
					donor_id: DONOR_ID,
					amount: '25.00',
					amount_minor: 2500,
					currency: 'USD',
					frequency: 'monthly',
					status: 'active',
					next_charge_at: '2026-10-03T12:00:00.000Z',
					started_at: '2026-09-03T12:00:00.000Z',
					updated_at: START.toISOString()
				}
			}
		});
		expect(await rows()).toEqual([expect.objectContaining({ status: 'delivered' })]);
	});

	it('drops a recurring charge failed whose recurring gift cannot be read, unposted, and says why', async () => {
		await listening(['recurring_gift.charge_failed']);
		await open();
		await db.batch([recurringChargeFailedWebhookStatements(db, uuidv7(), failedAttempt)]);
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		expect(receiving.posts).toEqual([]);
		const [row] = await rows();
		expect(row).toMatchObject({ status: 'dropped', attempts: 0 });
		expect(row?.last_error).toMatch(
			/^The recurring gift [0-9a-f-]{36} this event was queued for could not be read\.$/
		);
	});

	it('drops a recurring charge failed whose attempt was not kept, unposted, and says why', async () => {
		await listening(['recurring_gift.charge_failed']);
		await open();
		await db.batch([recurringChargeFailedWebhookStatements(db, PLAN_ID, failedAttempt)]);
		await run(stmt('update webhook_delivery set detail = null'));
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		expect(receiving.posts).toEqual([]);
		const [row] = await rows();
		expect(row).toMatchObject({ status: 'dropped', attempts: 0 });
		expect(row?.last_error).toBe(
			`The failed attempt ${PLAN_ID}:evt_failed_2 this event was queued for could not be read.`
		);
	});

	it('drops a row whose recurring gift cannot be read, unposted, and says why', async () => {
		await listening(['recurring_gift.started']);
		await open();
		await run(stmt('update webhook_delivery set subject_id = ?', uuidv7()));
		const receiving = receivers();

		await runAt(START, receiving.fetch);

		expect(receiving.posts).toEqual([]);
		const [row] = await rows();
		expect(row).toMatchObject({ status: 'dropped', attempts: 0 });
		expect(row?.last_error).toMatch(
			/^The recurring gift [0-9a-f-]{36} this event was queued for could not be read\.$/
		);
	});
});
