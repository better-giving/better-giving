import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuth } from '../auth';
import { inviteMember, redeemInvitation } from '../auth/invitations';
import { removeMember, setRole } from '../auth/members';
import { resolveAuthSecret } from '../auth/signing-key';
import { UNRESTRICTED } from '../auth/roles';
import { createJobs } from '../background/jobs';
import { type DoorbellTransport, type JobGroup, ringingClient } from '../background/doorbell';
import { ringOwedGroups } from '../background/run';
import { createDb, type Db } from '../db/client';
import { applyMigrations } from '../db/migrate';
import {
	all,
	client as database,
	first,
	MIGRATIONS,
	openUnmigrated,
	run,
	stmt
} from '../db/database.testing';
import { provisionSite, type ProvisionRequest } from '../provision';
import { createDeferredWork } from '../runtime/deferred';
import { expiredInvitationsChanged } from './members-changed';
import { backoffMs, REFUSED_WAIT_MS, sendOwedMembers } from './members-send';

// the member list sent to the sponsor, over a real database file: each change's version and owed
// snapshot, the latest-wins row, what the send puts on the wire and how each answer lands.

// the wall clock, taken again for each test, because a lease's last start is read off it (`claim`
// in ../outbox/lease.ts).
let NOW = new Date();
const MINUTE = 60_000;
const API_KEY = 'sponsor-partner-key';
const ORIGIN = 'https://give.example';
const PASSWORD = 'a-long-enough-member-password';

let db: Db;
let auth: ReturnType<typeof createAuth>;

beforeAll(async () => {
	db = createDb(database);
	const signingKey = await resolveAuthSecret(db, {});
	if (!signingKey.ok) throw new Error(signingKey.cause);
	auth = createAuth(db, {}, { secret: signingKey.secret, requestOrigin: ORIGIN });
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

beforeEach(async () => {
	NOW = new Date(Math.floor(Date.now() / 1000) * 1000);
	for (const table of [
		'member_snapshot_outbox',
		'member_list',
		'auth_member_invitation',
		'auth_session',
		'auth_account',
		'auth_user'
	]) {
		await run(stmt(`delete from ${table}`));
	}
});

const version = async () =>
	((await first<{ version: number }>(stmt('select version from member_list'))) ?? { version: 0 })
		.version;
const owed = () => all(stmt('select * from member_snapshot_outbox'));

/** an invitation sent by the deployer, and the person who redeems it: a joined member. */
async function join(email: string, role: 'admin' | 'member', sponsored = true) {
	const invited = await inviteMember(db, {
		email,
		now: NOW,
		actor: UNRESTRICTED,
		role,
		sponsored
	});
	if (!invited.ok) throw new Error(invited.reason);
	const redeemed = await redeemInvitation(db, auth, {
		token: invited.token,
		name: 'Someone',
		password: PASSWORD,
		headers: new Headers({ origin: ORIGIN }),
		now: NOW,
		sponsored
	});
	if (!redeemed.ok) throw new Error(redeemed.reason);
	return redeemed.user.id;
}

/** a stand-in sponsor: each call answers the next of `answers` (a status, or a fault), then 200. */
function sponsor(...answers: (number | Error)[]) {
	const calls: { url: string; init: RequestInit }[] = [];
	const fetcher = vi.fn(async (url: string, init: RequestInit) => {
		calls.push({ url, init });
		const answer = answers.shift() ?? 200;
		if (answer instanceof Error) throw answer;
		const body =
			answer === 401 ? { code: 'key_invalid' } : answer === 422 ? { code: 'invalid_request' } : {};
		return new Response(JSON.stringify(body), { status: answer });
	}) as unknown as typeof fetch;
	const bodies = () => calls.map((call) => JSON.parse(call.init.body as string));
	return { calls, fetcher, bodies };
}

const send = (fetcher: typeof fetch, now = NOW) =>
	sendOwedMembers({ db, apiKey: API_KEY, fetch: fetcher }, now);

describe('the version', () => {
	it('rises on each change kind: invite, redeem, role change, removal and revoked invitation', async () => {
		const admin = await join('ada@example.org', 'admin'); // invite 1, redeem 2
		expect(await version()).toBe(2);

		const invited = await inviteMember(db, {
			email: 'ben@example.org',
			now: NOW,
			actor: admin,
			role: 'member',
			sponsored: true
		});
		expect(invited.ok).toBe(true);
		expect(await version()).toBe(3);

		const cy = await join('cy@example.org', 'member'); // invite 4, redeem 5
		expect(await version()).toBe(5);

		await setRole(db, { id: cy, actor: admin, role: 'admin', now: NOW, sponsored: true });
		expect(await version()).toBe(6);

		await removeMember(db, { id: cy, actor: admin, now: NOW, sponsored: true });
		expect(await version()).toBe(7);

		const [pending] = await all<{ id: string }>(
			stmt(`select id from auth_member_invitation where email = 'ben@example.org'`)
		);
		await removeMember(db, { id: pending?.id ?? '', actor: admin, now: NOW, sponsored: true });
		expect(await version()).toBe(8);
	});

	it('leaves the version where it was for a write that changed nothing', async () => {
		const admin = await join('ada@example.org', 'admin');
		const before = await version();
		const queued = await owed();

		await removeMember(db, { id: 'nobody', actor: admin, now: NOW, sponsored: true });
		await setRole(db, { id: 'nobody', actor: admin, role: 'member', now: NOW, sponsored: true });
		// the last admin cannot be demoted.
		await setRole(db, { id: admin, actor: admin, role: 'member', now: NOW, sponsored: true });
		// a role the member already holds is no change.
		await setRole(db, { id: admin, actor: admin, role: 'admin', now: NOW, sponsored: true });

		expect(await version()).toBe(before);
		expect(await owed()).toEqual(queued);
	});

	it('rises once for an invitation that ran out, and the list then drops it', async () => {
		await join('ada@example.org', 'admin');
		await inviteMember(db, {
			email: 'late@example.org',
			now: NOW,
			actor: UNRESTRICTED,
			role: 'admin',
			sponsored: true
		});
		const before = await version();
		const swept = new Date(NOW.getTime() + 8 * 24 * 60 * MINUTE);
		// the snapshot the invitation was sent in has gone out: nothing is owed until the sweep.
		const stand = sponsor();
		await send(stand.fetcher);
		expect(await owed()).toEqual([]);

		await expiredInvitationsChanged(db, new Date(NOW.getTime() + MINUTE));
		expect(await version()).toBe(before);
		expect(await owed()).toEqual([]);

		await expiredInvitationsChanged(db, swept);
		expect(await version()).toBe(before + 1);
		expect(await owed()).toEqual([
			expect.objectContaining({ version: before + 1, status: 'pending' })
		]);

		await send(stand.fetcher, swept);
		expect(stand.bodies()[1]).toEqual({
			version: before + 1,
			members: [{ email: 'ada@example.org', money: true }]
		});

		await expiredInvitationsChanged(db, new Date(swept.getTime() + MINUTE));
		expect(await version()).toBe(before + 1);
		expect(await owed()).toEqual([]);
	});

	it('rises on provisioning, which owes the first team', async () => {
		const fresh = await openUnmigrated();
		await applyMigrations(fresh, MIGRATIONS);
		const request: ProvisionRequest = {
			registeredName: 'Riverbank Trust',
			taxId: '12-3456789',
			address: '1 River Rd',
			city: 'Springfield',
			country: 'United States',
			notificationEmail: 'giving@riverbank.example',
			members: [
				{ email: 'nadia@riverbank.example', money: true },
				{ email: 'omar@riverbank.example', money: false }
			],
			website: 'https://give.riverbank.example',
			sponsored: true
		};

		const outcome = await provisionSite(createDb(fresh), request, ORIGIN, NOW);

		expect(outcome.kind).toBe('created');
		expect((await fresh.execute('select version from member_list')).rows[0]?.version).toBe(1);
		expect(
			(await fresh.execute('select version, status from member_snapshot_outbox')).rows
		).toEqual([expect.objectContaining({ version: 1, status: 'pending' })]);
	});
});

describe('the owed snapshot', () => {
	it('is written by a change when the site has a sponsor key, and never without one', async () => {
		await join('ada@example.org', 'admin', false);
		expect(await version()).toBe(2);
		expect(await owed()).toEqual([]);

		await inviteMember(db, {
			email: 'ben@example.org',
			now: NOW,
			actor: UNRESTRICTED,
			role: 'member',
			sponsored: true
		});
		expect(await owed()).toHaveLength(1);
	});

	it('is one row, replaced by the next change, and the send carries the newer list and version', async () => {
		await join('ada@example.org', 'admin');
		await inviteMember(db, {
			email: 'ben@example.org',
			now: NOW,
			actor: UNRESTRICTED,
			role: 'member',
			sponsored: true
		});

		const rows = await owed();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ version: 3, status: 'pending', attempts: 0 });

		const stand = sponsor();
		await send(stand.fetcher);

		expect(stand.bodies()).toEqual([
			{
				version: 3,
				members: [
					{ email: 'ada@example.org', money: true },
					{ email: 'ben@example.org', money: false }
				]
			}
		]);
		expect(await owed()).toEqual([]);
	});

	it('keeps a row a change replaced while the send was out, and sends it again', async () => {
		await join('ada@example.org', 'admin');
		let late: Promise<unknown> | undefined;
		const stand = sponsor();
		const slow = (async (url: string, init: RequestInit) => {
			const answer = await (
				stand.fetcher as unknown as (u: string, i: RequestInit) => Promise<Response>
			)(url, init);
			// a change lands after the list was read and before the answer.
			late ??= inviteMember(db, {
				email: 'ben@example.org',
				now: NOW,
				actor: UNRESTRICTED,
				role: 'member',
				sponsored: true
			});
			await late;
			return answer;
		}) as unknown as typeof fetch;

		await send(slow);
		expect(await owed()).toEqual([expect.objectContaining({ version: 3, status: 'pending' })]);

		await send(stand.fetcher);
		expect(stand.bodies().map((body) => body.version)).toEqual([2, 3]);
		expect(await owed()).toEqual([]);
	});
});

describe('the money access', () => {
	it('is a role change away: promoting a member flips their money', async () => {
		const admin = await join('ada@example.org', 'admin');
		const ben = await join('ben@example.org', 'member');
		const stand = sponsor();

		await send(stand.fetcher);
		await setRole(db, { id: ben, actor: admin, role: 'admin', now: NOW, sponsored: true });
		await send(stand.fetcher);

		const moneyOf = (index: number) =>
			Object.fromEntries(
				stand
					.bodies()
					[index].members.map((m: { email: string; money: boolean }) => [m.email, m.money])
			);
		expect(moneyOf(0)).toEqual({ 'ada@example.org': true, 'ben@example.org': false });
		expect(moneyOf(1)).toEqual({ 'ada@example.org': true, 'ben@example.org': true });
	});

	it('is true for an invitation sent as an admin', async () => {
		await join('ada@example.org', 'admin');
		await inviteMember(db, {
			email: 'new@example.org',
			now: NOW,
			actor: UNRESTRICTED,
			role: 'admin',
			sponsored: true
		});
		const stand = sponsor();

		await send(stand.fetcher);

		expect(stand.bodies()[0].members).toContainEqual({ email: 'new@example.org', money: true });
	});

	it('lists an address once where a member and an invitation share it', async () => {
		await join('ada@example.org', 'admin');
		await run(
			stmt(
				`insert into auth_member_invitation (id, email, token_hash, expires_at, created_at, role)
				 values ('019fb400-0000-7000-8000-0000000000aa', 'ada@example.org', ?, ?, 0, 'member')`,
				'a'.repeat(64),
				NOW.getTime() + 1000 * MINUTE
			)
		);
		const stand = sponsor();

		await send(stand.fetcher);

		expect(stand.bodies()[0].members).toEqual([{ email: 'ada@example.org', money: true }]);
	});
});

describe('the request', () => {
	it('is a PUT of exactly the version and each member’s email and money, under a bearer key', async () => {
		await join('ada@example.org', 'admin');
		const stand = sponsor();

		await send(stand.fetcher);

		const [call] = stand.calls;
		expect(call?.url).toBe('https://better.giving/api/partner/v1/members');
		expect(call?.init.method).toBe('PUT');
		const headers = call?.init.headers as Record<string, string>;
		expect(headers.authorization).toBe(`Bearer ${API_KEY}`);
		expect(headers['idempotency-key']).toBe('members-2');
		expect(Object.keys(stand.bodies()[0]).sort()).toEqual(['members', 'version']);
		expect(Object.keys(stand.bodies()[0].members[0]).sort()).toEqual(['email', 'money']);
	});
});

describe('a send that does not land', () => {
	it('stays owed after a 500 and goes out when the backoff is up', async () => {
		await join('ada@example.org', 'admin');
		const stand = sponsor(500);

		await send(stand.fetcher);
		const [failed] = await owed();
		expect(failed).toMatchObject({ attempts: 1, leased_until: null });
		expect(Number(failed?.next_attempt_at)).toBe(NOW.getTime() + backoffMs(1));

		await send(stand.fetcher, new Date(NOW.getTime() + MINUTE / 2));
		expect(stand.calls).toHaveLength(1);

		await send(stand.fetcher, new Date(NOW.getTime() + MINUTE));
		expect(stand.calls).toHaveLength(2);
		expect(await owed()).toEqual([]);
	});

	it('stays owed after a network error', async () => {
		await join('ada@example.org', 'admin');
		const stand = sponsor(new Error('connect ECONNREFUSED'));

		await send(stand.fetcher);
		expect(await owed()).toHaveLength(1);

		await send(stand.fetcher, new Date(NOW.getTime() + MINUTE));
		expect(await owed()).toEqual([]);
	});

	it.each([404, 429])(
		'backs off after a %i rather than parking the list for a day',
		async (status) => {
			await join('ada@example.org', 'admin');
			vi.spyOn(console, 'error').mockImplementation(() => {});

			await send(sponsor(status).fetcher);

			const [row] = await owed();
			expect(row).toMatchObject({ attempts: 1 });
			expect(Number(row?.next_attempt_at)).toBe(NOW.getTime() + backoffMs(1));
		}
	);

	it.each([
		[401, 'key_invalid'],
		[422, 'invalid_request']
	])('records a %i, logs it, and waits a day rather than looping', async (status, code) => {
		await join('ada@example.org', 'admin');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const stand = sponsor(status);

		await send(stand.fetcher);
		const [refused] = await owed();
		expect(refused?.last_error).toContain(`${status} \`${code}\``);
		expect(Number(refused?.next_attempt_at)).toBe(NOW.getTime() + REFUSED_WAIT_MS);
		expect(logged).toHaveBeenCalledTimes(1);
		expect(JSON.stringify(logged.mock.calls)).not.toContain(API_KEY);

		await send(stand.fetcher, new Date(NOW.getTime() + 60 * MINUTE));
		expect(stand.calls).toHaveLength(1);

		// the next change replaces the row and is due now.
		await inviteMember(db, {
			email: 'ben@example.org',
			now: new Date(NOW.getTime() + 61 * MINUTE),
			actor: UNRESTRICTED,
			role: 'member',
			sponsored: true
		});
		await send(stand.fetcher, new Date(NOW.getTime() + 61 * MINUTE));
		expect(stand.calls).toHaveLength(2);
		expect(await owed()).toEqual([]);
		logged.mockRestore();
	});
});

describe('the job group', () => {
	const env = { SPONSOR_API_KEY: API_KEY, SPONSOR_EVENTS_SECRET: `whsec_${'A'.repeat(43)}=` };
	const idle = { run: async () => {}, nextDue: async () => null };

	function rungBy(members: ReturnType<typeof createJobs>['members']) {
		const rung: JobGroup[] = [];
		const transport: DoorbellTransport = {
			ring: async (group) => {
				rung.push(group);
			}
		};
		const jobs = {
			quickbooks: idle,
			zapier: idle,
			webhooks: idle,
			match: idle,
			crypto: idle,
			refunds: idle,
			members,
			notifications: idle,
			sweep: async () => {}
		};
		return { rung, ring: () => ringOwedGroups(db, { jobs, transport }, () => NOW) };
	}

	it('is rung by the sweep when a snapshot is owed, and not when none is', async () => {
		const swept = rungBy(createJobs(env as unknown as Env).members);
		await swept.ring();
		expect(swept.rung).toEqual([]);

		await join('ada@example.org', 'admin');
		await run(stmt('delete from job_doorbell'));
		await swept.ring();

		expect(swept.rung).toEqual(['members']);
	});

	it('counts an expired invitation in the daily sweep with a key, and not without one', async () => {
		vi.stubGlobal(
			'fetch',
			async () => new Response(JSON.stringify({ events: [], has_more: false }), { status: 200 })
		);
		await join('ada@example.org', 'admin');
		const invited = await inviteMember(db, {
			email: 'late@example.org',
			now: NOW,
			actor: UNRESTRICTED,
			role: 'admin',
			sponsored: true
		});
		if (!invited.ok) throw new Error(invited.reason);
		await send(sponsor().fetcher);
		const before = await version();
		const swept = new Date(invited.expiresAt.getTime() + MINUTE);

		await createJobs({} as unknown as Env).sweep(db, swept);
		expect(await version()).toBe(before);
		expect(await owed()).toEqual([]);

		await createJobs(env as unknown as Env).sweep(db, swept);
		expect(await version()).toBe(before + 1);
		expect(await owed()).toHaveLength(1);
	});

	it('is rung by the change itself', async () => {
		const rung: JobGroup[] = [];
		const deferred = createDeferredWork();
		const ringing = createDb(
			ringingClient(database, {
				transport: {
					ring: async (group) => {
						rung.push(group);
					}
				},
				deferred
			})
		);

		await inviteMember(ringing, {
			email: 'ada@example.org',
			now: NOW,
			actor: UNRESTRICTED,
			role: 'admin',
			sponsored: true
		});
		await deferred.settled();

		expect(rung).toEqual(['members']);
	});

	it('sends nothing and owes nothing without a sponsor key', async () => {
		const fetcher = vi.fn();
		vi.stubGlobal('fetch', fetcher);
		const jobs = createJobs({} as unknown as Env);

		// a row left by a key since removed is not owed, and not sent.
		await join('ada@example.org', 'admin');
		await jobs.members.run(db, NOW);

		expect(await jobs.members.nextDue(db, NOW)).toBeNull();
		expect(await owed()).toHaveLength(1);
		expect(fetcher).not.toHaveBeenCalled();
	});

	it('sends through the job with a key', async () => {
		const stand = sponsor();
		vi.stubGlobal('fetch', stand.fetcher);
		await join('ada@example.org', 'admin');

		const jobs = createJobs(env as unknown as Env);
		expect(await jobs.members.nextDue(db, NOW)).toEqual(NOW);
		await jobs.members.run(db, NOW);

		expect(stand.calls).toHaveLength(1);
		expect(await jobs.members.nextDue(db, NOW)).toBeNull();
		vi.unstubAllGlobals();
	});
});
