import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sweepProviderLeftovers } from '../auth/provider-sweep';
import { sweepConnectorLeftovers } from '../connector/keys';
import type { Db } from '../db/client';
import { nextCryptoReadDue } from '../donations/pending-crypto-read';
import { nextPackDue, sendUnsentPacks } from '../matching/pack';
import { nextReminderDue, sendDueReminders } from '../matching/reminders';
import { carryingSponsorTransport } from '../payments/sponsor-transport';
import { pullSponsorEvents } from '../payouts/pull';
import { expiredInvitationsChanged } from '../sponsor/members-changed';
import { sweepSupporterLeftovers } from '../supporters/sweep';
import { sendDueWebhooks } from '../webhooks/deliver';
import { mailPause } from '../webhooks/paused-mail';
import { allRun, createJobs } from './jobs';

// the wiring of `createJobs`: which work each group runs, over what, and how a group reads when it
// is next owed. each job's own behaviour is held beside it against a real database; what is under
// test here is the join, so the jobs are doubles that record what they were handed.

vi.mock('../auth/provider-sweep', () => ({ sweepProviderLeftovers: vi.fn(async () => {}) }));
vi.mock('../connector/keys', () => ({ sweepConnectorLeftovers: vi.fn(async () => {}) }));
vi.mock('../supporters/sweep', () => ({ sweepSupporterLeftovers: vi.fn(async () => {}) }));
vi.mock('../payouts/pull', () => ({ pullSponsorEvents: vi.fn(async () => {}) }));
vi.mock('../sponsor/members-changed', () => ({
	expiredInvitationsChanged: vi.fn(async () => {})
}));
vi.mock('../matching/reminders', () => ({
	sendDueReminders: vi.fn(async () => {}),
	nextReminderDue: vi.fn(async () => null)
}));
vi.mock('../matching/pack', () => ({
	sendUnsentPacks: vi.fn(async () => {}),
	nextPackDue: vi.fn(async () => null)
}));
vi.mock('../donations/pending-crypto-read', () => ({
	readPendingCryptoGifts: vi.fn(async () => {}),
	nextCryptoReadDue: vi.fn(async () => null)
}));
vi.mock('../webhooks/deliver', () => ({
	sendDueWebhooks: vi.fn(async () => {}),
	nextWebhookDue: vi.fn(async () => null)
}));
vi.mock('../webhooks/paused-mail', () => ({ mailPause: vi.fn(() => async () => {}) }));

const NOW = new Date('2026-12-07T12:30:00.000Z');
const db = {} as Db;

const SPEC_MOCKS = [
	sweepProviderLeftovers,
	sweepConnectorLeftovers,
	sweepSupporterLeftovers,
	pullSponsorEvents,
	expiredInvitationsChanged,
	sendDueReminders,
	nextReminderDue,
	sendUnsentPacks,
	nextPackDue,
	nextCryptoReadDue,
	sendDueWebhooks,
	mailPause
] as const;

// `restoreMocks` (../../../../vitest.config.ts) leaves a module mock's history and a rejection a case
// set on it alone, so each case starts from a reset one.
beforeEach(() => {
	for (const mock of SPEC_MOCKS) vi.mocked(mock).mockReset();
	for (const mock of [
		sweepProviderLeftovers,
		sweepConnectorLeftovers,
		sweepSupporterLeftovers,
		pullSponsorEvents,
		expiredInvitationsChanged,
		sendDueReminders,
		sendUnsentPacks,
		sendDueWebhooks
	]) {
		vi.mocked(mock).mockResolvedValue(undefined);
	}
	vi.mocked(nextReminderDue).mockResolvedValue(null);
	vi.mocked(nextPackDue).mockResolvedValue(null);
	vi.mocked(nextCryptoReadDue).mockResolvedValue(null);
	vi.mocked(mailPause).mockReturnValue(async () => {});
});

describe('the daily sweep', () => {
	it('reaches the connector, supporter and OpenID provider leftovers, each at the run’s time', async () => {
		await createJobs({} as Env).sweep(db, NOW);

		expect(sweepConnectorLeftovers).toHaveBeenCalledExactlyOnceWith(db, NOW);
		expect(sweepSupporterLeftovers).toHaveBeenCalledExactlyOnceWith(db, NOW);
		expect(sweepProviderLeftovers).toHaveBeenCalledExactlyOnceWith(db, NOW);
	});

	it('runs the rest and rethrows the one that threw, as itself', async () => {
		const fault = new Error('the database went away');
		vi.mocked(sweepSupporterLeftovers).mockRejectedValue(fault);

		await expect(createJobs({} as Env).sweep(db, NOW)).rejects.toBe(fault);

		expect(sweepConnectorLeftovers).toHaveBeenCalledOnce();
		expect(sweepProviderLeftovers).toHaveBeenCalledOnce();
	});

	describe('the sponsor pull', () => {
		const env = { SPONSOR_API_KEY: 'spk_test' } as Env;

		/** the feed reader the sweep handed the pull. */
		async function feedOf() {
			await createJobs(env).sweep(db, NOW);
			const deps = vi.mocked(pullSponsorEvents).mock.calls[0]?.[0];
			if (deps === undefined) throw new Error('the sweep pulled nothing');
			return deps.sponsorFeed;
		}

		it('pulls through the sponsor provider, at the run’s time', async () => {
			await createJobs(env).sweep(db, NOW);

			expect(pullSponsorEvents).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({
					db,
					provider: expect.objectContaining({ processor: 'sponsor' }),
					giftOrigin: null
				}),
				NOW
			);
		});

		it('reads the feed after the cursor it is handed, with SPONSOR_API_KEY as the bearer', async () => {
			const read = vi
				.spyOn(globalThis, 'fetch')
				.mockResolvedValue(Response.json({ events: [], has_more: false }));
			const sponsorFeed = await feedOf();

			const result = await sponsorFeed?.(7);

			expect(result).toEqual({ ok: true, value: { events: [], next: 7, more: false } });
			const [url, init] = read.mock.calls[0] ?? [];
			expect(String(url)).toMatch(/\/events\?after=7$/);
			expect(new Headers(init?.headers).get('authorization')).toBe('Bearer spk_test');
		});

		it('pulls nothing where SPONSOR_API_KEY is unset, and still runs the other sweeps', async () => {
			await createJobs({} as Env).sweep(db, NOW);

			expect(pullSponsorEvents).not.toHaveBeenCalled();
			expect(sweepProviderLeftovers).toHaveBeenCalledOnce();
		});

		it('pulls through the host-supplied sponsor transport with no SPONSOR_API_KEY and no Authorization header', async () => {
			const calls: { url: string; headers: Headers }[] = [];
			const transportFetch: typeof globalThis.fetch = async (input, init) => {
				calls.push({ url: String(input), headers: new Headers(init?.headers) });
				return Response.json({ events: [], has_more: false });
			};
			const hostedEnv = carryingSponsorTransport({} as Env, { fetch: transportFetch });

			await createJobs(hostedEnv).sweep(db, NOW);
			const deps = vi.mocked(pullSponsorEvents).mock.calls[0]?.[0];
			expect(deps).toBeDefined();
			const result = await deps?.sponsorFeed?.(9);

			expect(result).toEqual({ ok: true, value: { events: [], next: 9, more: false } });
			expect(calls).toHaveLength(1);
			expect(calls[0]?.url).toBe('https://better.giving/api/partner/v1/events?after=9');
			expect(calls[0]?.headers.has('authorization')).toBe(false);
			expect(expiredInvitationsChanged).toHaveBeenCalledExactlyOnceWith(db, NOW);
		});
	});
});

describe('the webhooks group', () => {
	/** the `onPaused` the run handed the destinations' delivery. */
	async function onPausedOf(env: Env) {
		await createJobs(env).webhooks.run(db, NOW);
		const deps = vi.mocked(sendDueWebhooks).mock.calls[0]?.[0];
		if (deps?.onPaused === undefined) throw new Error('the run handed no onPaused');
		return deps.onPaused;
	}

	const destination = { id: 'd1', url: 'https://crm.example.org/hooks', reason: 'gone' } as const;

	it('mails a pause linking the deployment’s pinned origin, not the pin as typed', async () => {
		const mail = vi.fn(async () => {});
		vi.mocked(mailPause).mockReturnValue(mail);
		const onPaused = await onPausedOf({
			BETTER_AUTH_URL: 'https://donate.example.org/path'
		} as Env);

		await onPaused(destination);

		expect(mailPause).toHaveBeenCalledExactlyOnceWith({
			db,
			email: expect.anything(),
			origin: 'https://donate.example.org'
		});
		expect(mail).toHaveBeenCalledExactlyOnceWith(destination);
	});

	it('mails a pause with no link where nothing is pinned', async () => {
		const onPaused = await onPausedOf({} as Env);

		await onPaused(destination);

		expect(mailPause).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ origin: null }));
	});

	it('still runs where the pin does not parse, and costs only the pause mail', async () => {
		const onPaused = await onPausedOf({ BETTER_AUTH_URL: 'donate.example.org' } as Env);

		expect(sendDueWebhooks).toHaveBeenCalledOnce();
		await expect((async () => onPaused(destination))()).rejects.toThrow(/BETTER_AUTH_URL/);
		expect(mailPause).not.toHaveBeenCalled();
	});
});

describe('the match group', () => {
	const REMINDER = new Date('2026-12-08T09:00:00.000Z');
	const PACK = new Date('2026-12-08T18:00:00.000Z');

	it('runs the reminders and the packs, over the pinned address where one is set', async () => {
		await createJobs({ BETTER_AUTH_URL: 'https://donate.example.org/' } as Env).match.run(db, NOW);

		const deps = {
			db,
			email: expect.anything(),
			giftOrigin: { origin: 'https://donate.example.org', pinned: true }
		};
		expect(sendDueReminders).toHaveBeenCalledExactlyOnceWith(deps, NOW);
		expect(sendUnsentPacks).toHaveBeenCalledExactlyOnceWith(deps, NOW);
	});

	it.each([
		['the reminders', sendDueReminders, sendUnsentPacks],
		['the packs', sendUnsentPacks, sendDueReminders]
	] as const)(
		'still runs the other where %s threw, and reports the throw',
		async (_, failing, other) => {
			const fault = new Error('the mail provider went away');
			vi.mocked(failing).mockRejectedValue(fault);

			await expect(createJobs({} as Env).match.run(db, NOW)).rejects.toBe(fault);

			expect(other).toHaveBeenCalledOnce();
		}
	);

	it.each([
		['nothing owed', null, null, null],
		['a reminder only', REMINDER, null, REMINDER],
		['a pack only', null, PACK, PACK],
		['a pack before the reminder', PACK, REMINDER, REMINDER],
		['a reminder before the pack', REMINDER, PACK, REMINDER]
	] as const)('is next due at the earlier of the two: %s', async (_, reminder, pack, expected) => {
		vi.mocked(nextReminderDue).mockResolvedValue(reminder);
		vi.mocked(nextPackDue).mockResolvedValue(pack);

		await expect(createJobs({} as Env).match.nextDue(db, NOW)).resolves.toEqual(expected);
	});
});

describe('the crypto group', () => {
	const DUE = new Date('2026-12-07T13:00:00.000Z');
	const nowpayments = {
		NOWPAYMENTS_API_KEY: 'np_key',
		NOWPAYMENTS_OUTCOME_CURRENCY: 'usdcmatic'
	} as Env;

	it('is owed nothing on a deployment without NOWPayments, though a pending row waits', async () => {
		vi.mocked(nextCryptoReadDue).mockResolvedValue(DUE);

		await expect(createJobs({} as Env).crypto.nextDue(db, NOW)).resolves.toBeNull();
		expect(nextCryptoReadDue).not.toHaveBeenCalled();
	});

	it('reads the pending rows’ due time where NOWPayments is configured', async () => {
		vi.mocked(nextCryptoReadDue).mockResolvedValue(DUE);

		await expect(createJobs(nowpayments).crypto.nextDue(db, NOW)).resolves.toEqual(DUE);
		expect(nextCryptoReadDue).toHaveBeenCalledExactlyOnceWith(db, NOW);
	});
});

describe('allRun', () => {
	it('resolves where every job does', async () => {
		await expect(allRun([Promise.resolve(), Promise.resolve()])).resolves.toBeUndefined();
	});

	it('rethrows one throw as itself, after the others have ended', async () => {
		const fault = new Error('one');
		let slowEnded = false;
		const slow = new Promise<void>((resolve) => setTimeout(resolve, 5)).then(() => {
			slowEnded = true;
		});

		await expect(allRun([Promise.reject(fault), slow])).rejects.toBe(fault);
		expect(slowEnded).toBe(true);
	});

	it('rethrows several as an AggregateError, in the order the jobs were given', async () => {
		const first = new Error('first');
		const second = new Error('second');

		const thrown = await allRun([
			Promise.reject(first),
			Promise.resolve(),
			Promise.reject(second)
		]).catch((error: unknown) => error);

		expect(thrown).toBeInstanceOf(AggregateError);
		expect((thrown as AggregateError).errors).toEqual([first, second]);
	});
});
