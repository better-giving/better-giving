import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { slugFromTitle } from '../../page/slug';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { form, page, supporter, supporterPage } from '$lib/server/db/schema';
import { listForms } from '$lib/server/forms/queries';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { setSupporterFundraisersEnabled } from '$lib/server/org/queries';
import { insertPage } from '$lib/server/pages/page-row.testing';
import type { EmailMessage, SendResult } from '$lib/server/email/provider';
import { createRateLimiter } from '$lib/server/runtime/rate-limiter';
import {
	approveLink,
	emptySupporterTables,
	fromCaller,
	pendingPage,
	STARTED_AT,
	startDeps,
	startInput
} from './fundraiser.testing';
import { linkMailer } from './area';
import { resendConfirmLink, signInWithLink } from './links';
import { startFundraiser } from './start';

// Create campaign, against the real tables: the supporter, the pending page and the settings row
// it owns, the confirm link, and every refusal ahead of them.

// the mail port's boundary: `linkMailer` builds its provider from the deployment's env, so the
// tests that mail through it take the messages and the refusal here instead of a socket.
const delivered: EmailMessage[] = [];
const transport = vi.hoisted(() => ({ refusal: null as SendResult | null }));
vi.mock('$lib/server/email/factory', () => ({
	createEmailProvider: () => ({
		async send(message: EmailMessage) {
			delivered.push(message);
			return transport.refusal ?? { ok: true };
		}
	})
}));

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await emptySupporterTables();
	await writeOrgRow(client, { tax_id: '12-3456789' });
});

const pageRow = async (id: string) => {
	const [row] = await db.select().from(supporterPage).where(eq(supporterPage.id, id));
	if (!row) throw new Error(`page ${id} was not written`);
	return row;
};

describe('starting a fundraiser', () => {
	it('makes a pending page owning a settings row of its own, in the nonprofit currency', async () => {
		const { deps, mailed, settled } = startDeps(db);
		const started = await startFundraiser(deps, startInput());
		if (!started.ok) throw new Error(started.reason);
		await settled();

		const row = await pageRow(started.pageId);
		expect(row).toMatchObject({
			title: 'Run for the shelter',
			story: 'I am running 10k.',
			goalMinor: 50_000,
			goalSmart: false,
			currency: 'USD',
			status: 'pending',
			publishedAt: null,
			slug: 'run-for-the-shelter'
		});
		const [owned] = await db.select().from(form).where(eq(form.id, row.formId));
		expect(owned?.status).toBe('live');
		expect(mailed).toEqual([
			{
				to: 'maya@example.org',
				token: expect.any(String),
				arm: { kind: 'first' }
			}
		]);
	});

	it('stores no goal or a smart goal with goalMinor left null', async () => {
		const { deps, settled } = startDeps(db);
		const noGoal = await startFundraiser(
			deps,
			startInput({ goal_mode: 'none', goal: '', title: 'No goal run' })
		);
		if (!noGoal.ok) throw new Error(noGoal.reason);
		const smart = await startFundraiser(
			deps,
			startInput({
				email: 'sam@example.org',
				goal_mode: 'smart',
				goal: '',
				title: 'Smart goal run'
			})
		);
		if (!smart.ok) throw new Error(smart.reason);
		await settled();

		expect(await pageRow(noGoal.pageId)).toMatchObject({ goalMinor: null, goalSmart: false });
		expect(await pageRow(smart.pageId)).toMatchObject({ goalMinor: null, goalSmart: true });
	});

	it('submits once without publishing when the supporter confirms', async () => {
		const { pageId, token } = await pendingPage(db);
		const opened = await signInWithLink(
			db,
			new Request('https://give.example/f/link'),
			token,
			new Date(STARTED_AT.getTime() + 60_000)
		);
		expect(opened).toMatchObject({
			ok: true,
			purpose: 'confirm',
			page: { id: pageId },
			review: { status: 'waiting', version: 1, notification: 'first' }
		});
		expect(await pageRow(pageId)).toMatchObject({
			status: 'pending',
			publishedAt: null
		});
	});

	it('does not submit where the page ended before its confirm link was opened', async () => {
		const { pageId, token } = await pendingPage(db);
		await db
			.update(supporterPage)
			.set({ status: 'ended', endedAt: STARTED_AT })
			.where(eq(supporterPage.id, pageId));
		const opened = await signInWithLink(
			db,
			new Request('https://give.example/f/link'),
			token,
			new Date(STARTED_AT.getTime() + 60_000)
		);
		expect(opened).toMatchObject({ ok: true, page: { id: pageId }, review: null });
		expect(await pageRow(pageId)).toMatchObject({ status: 'ended', publishedAt: null });
	});

	it('does not submit where staff hid the page before its confirm link was opened', async () => {
		const { pageId, token } = await pendingPage(db);
		await db
			.update(supporterPage)
			.set({ hiddenAt: STARTED_AT })
			.where(eq(supporterPage.id, pageId));
		const opened = await signInWithLink(
			db,
			new Request('https://give.example/f/link'),
			token,
			new Date(STARTED_AT.getTime() + 60_000)
		);
		expect(opened).toMatchObject({ ok: true, page: { id: pageId }, review: null });
	});

	it('keeps one supporter per address and does not rename them', async () => {
		const { token } = await pendingPage(db);
		await approveLink(db, token, STARTED_AT);
		await pendingPage(db, { name: 'Somebody Else', title: 'A second run' });
		expect(await db.select({ name: supporter.name }).from(supporter)).toEqual([
			{ name: 'Maya Rivera' }
		]);
		expect(await db.select().from(supporterPage)).toHaveLength(2);
	});

	it('admits only one draft per address even with simultaneous starts and holds the next until review', async () => {
		const { deps, mailed, settled } = startDeps(db);
		await Promise.all([
			startFundraiser(deps, startInput()),
			startFundraiser(deps, startInput({ title: 'Another campaign' }))
		]);
		await settled();
		expect(mailed).toHaveLength(1);
		expect(await db.select().from(supporterPage)).toHaveLength(1);
		const opened = await signInWithLink(db, fromCaller(), mailed[0]?.token ?? '', STARTED_AT);
		expect(opened).toMatchObject({ ok: true, review: { status: 'waiting' } });
		expect(await startFundraiser(deps, startInput())).toEqual({ ok: false, reason: 'ineligible' });
		expect(await db.select().from(form)).toHaveLength(2);
	});

	it('leaves its settings row off the Forms list', async () => {
		const { pageId } = await pendingPage(db);
		const owned = (await pageRow(pageId)).formId;
		expect((await listForms(db)).forms.map((row) => row.id)).not.toContain(owned);
	});

	it('takes an address no campaign, route or other fundraiser holds', async () => {
		const taken = slugFromTitle('Run for the shelter');
		const campaign = await insertPage(db, 'campaign');
		await db.update(page).set({ slug: taken }).where(eq(page.id, campaign));

		const first = await pendingPage(db);
		const second = await pendingPage(db, { email: 'another@example.org' });
		expect([first.slug, second.slug]).toEqual([`${taken}-2`, `${taken}-3`]);
	});

	it('never takes an address a route answers', async () => {
		expect((await pendingPage(db, { title: 'Admin' })).slug).toBe('admin-2');
	});
});

describe('a start refused', () => {
	it('when the organisation has switched supporter campaigns off', async () => {
		expect(await setSupporterFundraisersEnabled(db, false)).toBe('saved');
		const { deps, mailed, settled } = startDeps(db);
		expect(await startFundraiser(deps, startInput())).toEqual({
			ok: false,
			reason: 'closed'
		});
		await settled();
		expect(mailed).toEqual([]);
		expect(await db.select().from(supporterPage)).toEqual([]);
	});

	it('where no link can be mailed, before the spam check runs and writing nothing', async () => {
		let checks = 0;
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { deps, mailed, settled } = startDeps(db, {
			linkOrigin: { ok: false, why: '`BETTER_AUTH_URL` is unset' },
			checkChallenge: async () => {
				checks += 1;
				return { ok: true };
			}
		});
		expect(await startFundraiser(deps, startInput())).toEqual({
			ok: false,
			reason: 'unmailable'
		});
		await settled();
		expect(checks).toBe(0);
		expect(logged.mock.calls.flat().join(' ')).toContain('BETTER_AUTH_URL');
		logged.mockRestore();
		expect(mailed).toEqual([]);
		expect(await db.select().from(supporter)).toEqual([]);
		expect(await db.select().from(supporterPage)).toEqual([]);
	});

	it('when the spam check does not clear', async () => {
		const { deps } = startDeps(db, {
			checkChallenge: async () => ({
				ok: false,
				reason: 'rejected',
				detail: 'the token was used',
				operatorFix: null
			})
		});
		expect(await startFundraiser(deps, startInput())).toEqual({
			ok: false,
			reason: 'challenge_failed'
		});
		expect(await db.select().from(supporterPage)).toEqual([]);
	});

	it('when the spam check cannot be made', async () => {
		const { deps } = startDeps(db, {
			checkChallenge: async () => ({
				ok: false,
				reason: 'unavailable',
				detail: 'no answer',
				operatorFix: null
			})
		});
		expect(await startFundraiser(deps, startInput())).toEqual({
			ok: false,
			reason: 'challenge_unavailable'
		});
	});
});

describe('the setting', () => {
	it('stops and restarts new supporter campaigns before the organization is set up', async () => {
		await run(stmt('delete from org_profile'));
		const { deps, mailed, settled } = startDeps(db);
		expect(await setSupporterFundraisersEnabled(db, false)).toBe('saved');
		expect(await startFundraiser(deps, startInput())).toEqual({ ok: false, reason: 'closed' });
		await settled();
		expect(mailed).toEqual([]);

		expect(await setSupporterFundraisersEnabled(db, true)).toBe('saved');
		expect((await startFundraiser(deps, startInput())).ok).toBe(true);
		await settled();
		expect(mailed).toHaveLength(1);
	});
});

describe('the mail a start sends through the real mailer', () => {
	// the title is the supporter's own typing, and anyone can start a fundraiser at any address.
	it('carries no part of the title in the subject, the HTML or the text', async () => {
		delivered.length = 0;
		const { deps, settled } = startDeps(db, {
			sendLink: linkMailer(db, { BETTER_AUTH_URL: 'https://give.example' } as Env)
		});
		const started = await startFundraiser(deps, startInput({ title: 'ZZ-TYPED-TITLE run' }));
		expect(started.ok).toBe(true);
		await settled();

		expect(delivered).toHaveLength(1);
		const [message] = delivered;
		expect(message?.to).toBe('maya@example.org');
		expect(message?.text).toContain('https://give.example/fundraise/open?token=');
		for (const part of [message?.subject, message?.html, message?.text]) {
			expect(part).not.toContain('ZZ-TYPED-TITLE');
		}
	});

	it('logs why the host refused it, and never the address', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		onTestFinished(() => {
			transport.refusal = null;
			logged.mockRestore();
		});
		const detail = 'Invalid RCPT TO: <maya@example.org> 550 5.1.1 no such user';
		transport.refusal = { ok: false, reason: 'rejected', detail, indeterminate: false };
		const { deps, settled } = startDeps(db, {
			sendLink: linkMailer(db, { BETTER_AUTH_URL: 'https://give.example' } as Env)
		});

		await startFundraiser(deps, startInput());
		await settled();

		expect(logged.mock.calls).toEqual([
			['a supporter’s link could not be sent:', 'rejected: 550 5.1.1']
		]);
	});
});

describe('Send it again after a start', () => {
	const LATER = new Date(STARTED_AT.getTime() + 5 * 60_000);

	/** a resend for `page` at `email`, and every mail it sent once its work ran. */
	async function resend(
		page: { pageId: string },
		email = 'maya@example.org',
		over: { byPage?: ReturnType<typeof createRateLimiter> } = {}
	) {
		const { deps, mailed, settled } = startDeps(db, { now: LATER });
		const roomy = () => createRateLimiter({ limit: 100, period: 60 });
		const limiters = {
			signInByCaller: roomy(),
			signInByAddress: roomy(),
			resendByCaller: roomy(),
			resendByPage: over.byPage ?? roomy()
		};
		const answer = await resendConfirmLink({ ...deps, limiters }, fromCaller(), {
			email,
			pageId: page.pageId
		});
		await settled();
		return { answer, mailed };
	}

	const open = (token: string) =>
		signInWithLink(
			db,
			new Request('https://give.example/f/link'),
			token,
			new Date(LATER.getTime() + 60_000)
		);

	it('mails a fresh confirm link that submits the page, beside the first', async () => {
		const first = await pendingPage(db);
		const { answer, mailed } = await resend(first);
		expect(answer).toBe('sent');
		expect(mailed).toEqual([
			{
				to: 'maya@example.org',
				token: expect.any(String),
				arm: { kind: 'first' }
			}
		]);
		expect(await open(mailed[0]?.token ?? '')).toMatchObject({
			ok: true,
			purpose: 'confirm',
			page: { id: first.pageId },
			review: { status: 'waiting' }
		});
		expect(await pageRow(first.pageId)).toMatchObject({ status: 'pending' });
	});

	it('leaves the first confirm link working, once, after a resend', async () => {
		const first = await pendingPage(db);
		await resend(first);
		expect(await open(first.token)).toMatchObject({ ok: true, page: { id: first.pageId } });
		expect(await open(first.token)).toEqual({ ok: false, reason: 'expired' });
	});

	it('leaves another supporter’s confirm link working', async () => {
		const other = await pendingPage(db, { email: 'other@example.org', title: 'A second run' });
		const resent = await pendingPage(db);
		await resend(resent);
		expect(await open(other.token)).toMatchObject({ ok: true, page: { id: other.pageId } });
	});

	it('mails nothing for a page at another supporter’s address', async () => {
		const mine = await pendingPage(db);
		await pendingPage(db, { email: 'sam@example.org', name: 'Sam Ortiz', title: 'Sam’s swim' });
		expect(await resend(mine, 'sam@example.org')).toEqual({ answer: 'sent', mailed: [] });
		expect((await open(mine.token)).ok).toBe(true);
	});

	it('submits once when a confirm link is pressed twice at the same moment', async () => {
		const first = await pendingPage(db);
		const [a, b] = await Promise.all([open(first.token), open(first.token)]);
		expect([a.ok, b.ok].sort()).toEqual([false, true]);
		const opened = a.ok ? a : b;
		expect(opened).toMatchObject({ ok: true, review: { status: 'waiting' } });
		expect(await pageRow(first.pageId)).toMatchObject({ status: 'pending' });
	});

	it('answers an unknown address the same way and mails nobody', async () => {
		const first = await pendingPage(db);
		expect(await resend(first, 'nobody@example.org')).toEqual({ answer: 'sent', mailed: [] });
		expect((await open(first.token)).ok).toBe(true);
	});

	it('mails nothing for a page already submitted', async () => {
		const first = await pendingPage(db);
		expect((await open(first.token)).ok).toBe(true);
		expect(await resend(first)).toEqual({ answer: 'sent', mailed: [] });
	});

	it('answers too many tries past the page’s bucket, from any caller, mailing nothing more', async () => {
		const first = await pendingPage(db);
		const byPage = createRateLimiter({ limit: 2, period: 3600 });
		const answers: unknown[] = [];
		let sent = 0;
		for (let n = 0; n < 3; n += 1) {
			const { answer, mailed } = await resend(first, 'maya@example.org', { byPage });
			answers.push(answer);
			sent += mailed.length;
		}
		expect(answers).toEqual(['sent', 'sent', { retryAfterSeconds: 3600 }]);
		expect(sent).toBe(2);
	});

	it('counts each page on its own', async () => {
		const other = await pendingPage(db, { email: 'other@example.org', title: 'A second run' });
		const first = await pendingPage(db);
		const byPage = createRateLimiter({ limit: 1, period: 3600 });
		expect((await resend(first, 'maya@example.org', { byPage })).answer).toBe('sent');
		expect((await resend(first, 'maya@example.org', { byPage })).answer).toEqual({
			retryAfterSeconds: 3600
		});
		const { answer, mailed } = await resend(other, 'other@example.org', { byPage });
		expect(answer).toBe('sent');
		expect(mailed).toEqual([
			{ to: 'other@example.org', token: expect.any(String), arm: { kind: 'first' } }
		]);
	});
});
