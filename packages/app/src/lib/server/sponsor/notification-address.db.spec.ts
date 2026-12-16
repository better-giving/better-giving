import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type JobGroup, ringingClient } from '../background/doorbell';
import { createJobs } from '../background/jobs';
import { ringOwedGroups } from '../background/run';
import { createDb } from '../db/client';
import { client, run, stmt } from '../db/database.testing';
import { notificationAddressOutbox } from '../db/schema';
import { readOrgProfile, updateOrgNotificationEmail } from '../org/queries';
import { nextSendDue } from '../outbox/next-due';
import { createDeferredWork } from '../runtime/deferred';
import { backoffMs, REFUSED_WAIT_MS } from './members-send';
import { sendNotificationAddress } from './notification-address';

const db = createDb(client);
const apiKey = 'sponsor-partner-key';
const env = {
	SPONSOR_API_KEY: apiKey,
	SPONSOR_EVENTS_SECRET: `whsec_${'A'.repeat(43)}=`
} as unknown as Env;
const address = 'ops@example.org';
const owed = () => db.select().from(notificationAddressOutbox);
const send = (fetch: typeof globalThis.fetch, now = new Date()) =>
	sendNotificationAddress({ db, apiKey, fetch }, now);

async function save(email: string | null, on = db) {
	const profile = await readOrgProfile(on);
	if (!profile) throw new Error('missing test profile');
	expect(await updateOrgNotificationEmail(on, profile.updatedAt, email, true)).toBe('saved');
}

function recordingSponsor() {
	const requests: Request[] = [];
	const capture: typeof fetch = async (url, init) => {
		requests.push(new Request(url, init));
		return new Response(null, { status: 200 });
	};
	async function expectDelivery(values: (string | null)[]) {
		expect(requests).toHaveLength(values.length);
		for (const [index, request] of requests.entries()) {
			expect(request.url).toBe('https://better.giving/api/partner/v1/notification-address');
			expect(request.method).toBe('PUT');
			expect(request.headers.get('authorization')).toBe(`Bearer ${apiKey}`);
			expect(request.headers.get('idempotency-key')).toBe(`notification-address-${index + 1}`);
			expect(await request.json()).toEqual({ version: index + 1, email: values[index] });
		}
	}
	return { capture, expectDelivery };
}

beforeEach(async () => {
	for (const table of [
		'notification_address_outbox',
		'notification_address_version',
		'org_profile',
		'job_doorbell'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await run(
		stmt(
			"insert into org_profile (id, legal_name, created_at, updated_at) values ('default', 'Org', 0, 0)"
		)
	);
	const unexpected = vi.fn(() => {
		throw new Error('unhandled request');
	});
	vi.stubGlobal('fetch', unexpected);
	return () => {
		expect(unexpected).not.toHaveBeenCalled();
	};
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('delivery of the saved address', () => {
	it('sends the exact version and value after each acknowledgement, including a clear and restore', async () => {
		const { capture, expectDelivery } = recordingSponsor();
		for (const email of [address, 'new@example.org', null, address]) {
			await save(email);
			await send(capture);
			expect(await owed()).toEqual([]);
		}
		await expectDelivery([address, 'new@example.org', null, address]);
	});

	it('keeps the claimed address with its version when a clear commits before the request', async () => {
		const { capture, expectDelivery } = recordingSponsor();
		await save(address);
		const batch = client.batch.bind(client);
		vi.spyOn(client, 'batch').mockImplementationOnce(async (...args) => {
			const result = await batch(...args);
			expect(await owed()).toMatchObject([{ version: 1, leasedUntil: expect.any(Date) }]);
			await save(null);
			return result;
		});
		await send(capture);
		expect(await owed()).toMatchObject([{ version: 2, email: null, leasedUntil: null }]);
		await send(capture);
		await expectDelivery([address, null]);
		expect(await owed()).toEqual([]);
	});

	it.each([200, 503])(
		'keeps a restored address when the earlier clear returns %i during a new lease',
		async (status) => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			await save(address);
			await save(null);
			const now = new Date();
			vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
			const release = Promise.withResolvers<Response>();
			const started = Promise.withResolvers<void>();
			const sent: unknown[] = [];
			const older = send(async (_, init) => {
				sent.push(JSON.parse(String(init?.body)));
				started.resolve();
				return release.promise;
			}, now);
			await started.promise;
			await save(address);
			const claimed = Promise.withResolvers<void>();
			const finish = Promise.withResolvers<Response>();
			const newer = send(async (_, init) => {
				sent.push(JSON.parse(String(init?.body)));
				claimed.resolve();
				return finish.promise;
			}, now);
			await claimed.promise;
			release.resolve(new Response(null, { status }));
			await older;
			const held = await owed();
			finish.resolve(new Response(null, { status: 200 }));
			await newer;
			expect(held).toMatchObject([
				{ version: 3, email: address, attempts: 0, leasedUntil: expect.any(Date) }
			]);
			expect(sent).toEqual([
				{ version: 2, email: null },
				{ version: 3, email: address }
			]);
			expect(await owed()).toEqual([]);
		}
	);

	it('replays the same clear after a timeout and a 503, doubling the retry delay', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		await save(address);
		await save(null);
		const calls: { key: string | null; body: unknown }[] = [];
		const capture: typeof fetch = async (_, init) => {
			calls.push({
				key: new Headers(init?.headers).get('idempotency-key'),
				body: JSON.parse(String(init?.body))
			});
			if (calls.length === 1) throw new DOMException(address, 'TimeoutError');
			return new Response(null, { status: calls.length === 2 ? 503 : 200 });
		};
		const now = new Date();
		const firstRetry = new Date(now.getTime() + 60_000);
		const secondRetry = new Date(firstRetry.getTime() + 120_000);
		const clear = { key: 'notification-address-2', body: { version: 2, email: null } };
		await send(capture, now);
		expect(logged.mock.calls).toEqual([['notification address delivery failed', 2, 'unreachable']]);
		expect(await owed()).toMatchObject([
			{ attempts: 1, nextAttemptAt: firstRetry, lastError: 'unreachable' }
		]);
		await send(capture, new Date(firstRetry.getTime() - 1));
		expect(calls).toEqual([clear]);

		await send(capture, firstRetry);
		expect(await owed()).toMatchObject([
			{ attempts: 2, nextAttemptAt: secondRetry, lastError: '503 provider_error' }
		]);
		await send(capture, new Date(secondRetry.getTime() - 1));
		expect(calls).toEqual([clear, clear]);

		await send(capture, secondRetry);
		expect(await owed()).toEqual([]);
		await send(capture, new Date(secondRetry.getTime() + 240_000));
		expect(calls).toEqual([clear, clear, clear]);
	});

	it('replaces a refused send immediately instead of waiting out the refusal', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await save(null);
		await send(async () => new Response(null, { status: 422 }));
		await save(address);
		expect(await owed()).toMatchObject([
			{ version: 2, email: address, attempts: 0, leasedUntil: null, lastError: null }
		]);
		const captured = vi.fn(async () => new Response(null, { status: 200 }));
		await send(captured);
		expect(captured).toHaveBeenCalledOnce();
		expect(await owed()).toEqual([]);
	});

	it.each([
		[202, '202 provider_error'],
		[401, '401 not_configured'],
		[404, '404 not_found'],
		[409, '409 invalid_request'],
		[422, '422 invalid_request'],
		[429, '429 rate_limited'],
		[503, '503 provider_error'],
		[0, 'unreachable']
	] as const)('retries safely after %i without logging an address', async (status, detail) => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		await save(address);
		const now = new Date();
		const keys: string[] = [];
		const capture: typeof fetch = async (_, init) => {
			keys.push(new Headers(init?.headers).get('idempotency-key') ?? '');
			if (keys.length > 1) return new Response(null, { status: 200 });
			if (!status) throw new Error(address);
			return Response.json({ title: address, code: address }, { status });
		};
		await send(capture, now);
		const delay = [401, 409, 422].includes(status) ? REFUSED_WAIT_MS : backoffMs(1);
		const due = new Date(now.getTime() + delay);
		const [row] = await owed();
		expect(row).toMatchObject({ attempts: 1, nextAttemptAt: due, leasedUntil: null });
		expect(row?.lastError).toBe(detail);
		expect(errors.mock.calls).toEqual([['notification address delivery failed', 1, detail]]);
		await send(capture, now);
		expect(keys).toHaveLength(1);
		await send(capture, due);
		expect(keys).toEqual(['notification-address-1', 'notification-address-1']);
		expect(await owed()).toEqual([]);
	});

	it('rings on commit, recovers a lost ring and only sends with a sponsor', async () => {
		const rung: JobGroup[] = [];
		const transport = {
			ring: async (group: JobGroup) => {
				rung.push(group);
			}
		};
		const deferred = createDeferredWork();
		await save(address, createDb(ringingClient(client, { transport, deferred })));
		await deferred.settled();
		expect(rung).toContain('notifications');
		rung.length = 0;
		const now = new Date();
		const jobs = createJobs(env);
		await ringOwedGroups(db, { jobs, transport }, () => now);
		expect(rung).toContain('notifications');
		expect(await nextSendDue({ db, env }, now)).toEqual((await owed())[0]?.nextAttemptAt);
		const off = createJobs({} as Env).notifications;
		await off.run(db, now);
		expect(await off.nextDue(db, now)).toBeNull();
		expect(fetch).not.toHaveBeenCalled();
		const { capture, expectDelivery } = recordingSponsor();
		vi.stubGlobal('fetch', capture);
		await Promise.all([jobs.notifications.run(db, now), jobs.notifications.run(db, now)]);
		await expectDelivery([address]);
		expect(await owed()).toEqual([]);
	});
});
