import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POSTING_ACCOUNTS } from '$lib/server/db/accounts';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { keysetCursorText } from '$lib/server/db/keyset-cursor';
import { contact, donation, payment } from '$lib/server/db/schema';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { createRateLimiter } from '$lib/server/runtime/rate-limiter';
import { mountRoutes } from '../route-request.testing';
import {
	call,
	cookieJar,
	form,
	freshSupporterDeployment,
	lastWork,
	liveFundraiser,
	openLink,
	request,
	supporterEnv,
	tokenIn,
	visitFundraiser
} from '../supporter-routes.testing';
import { signInAsMember } from '../webhook-routes.testing';
import * as giftsIndex from './_supporter.fundraise.gifts._index';
import * as giftsExport from './_supporter.fundraise.gifts.export';
import * as giftsMore from './_supporter.fundraise.gifts.more';
import * as giftReceipt from './_supporter.fundraise.gifts.$id.receipt';
import * as preview from './admin.supporter-pages.$id.preview';
import * as fundraiserPage from './f.$slug';
import * as signIn from './fundraise.sign-in';
import type { SendResult } from '$lib/server/email/provider';

type Message = { to: string; subject: string; html: string; text: string };

const mailed = vi.hoisted(() => [] as Message[]);
const emailResult = vi.hoisted(() => ({
	value: { ok: true } as SendResult
}));

vi.mock('$lib/server/email/factory', () => ({
	createEmailProvider: () => ({
		async send(message: Message) {
			mailed.push(message);
			return emailResult.value;
		}
	})
}));

let db: Db;
let seq = 0;
const nextId = () => `019fc600-0000-7000-8000-${String(++seq).padStart(12, '0')}`;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	mailed.length = 0;
	emailResult.value = { ok: true };
	for (const table of ['auth_session', 'auth_user']) await run(stmt(`delete from ${table}`));
	await freshSupporterDeployment();
	await run(stmt('delete from org_profile'));
	await writeOrgRow(client, {
		tax_id: '12-3456789',
		address_line1: '400 Mill Street',
		city: 'Portland',
		region: 'OR',
		postal_code: '97205',
		country: 'US'
	});
});

async function seedDonorGift(
	email: string,
	name: string,
	amountMinor = 5000,
	options: { readonly receivedAt?: Date; readonly status?: 'succeeded' | 'pending' } = {}
) {
	const now = options.receivedAt ?? new Date('2026-12-10T12:00:00.000Z');
	const contactId = nextId();
	await db.insert(contact).values({
		id: contactId,
		kind: 'individual',
		displayName: name,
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
	const donationId = nextId();
	await db.insert(donation).values({
		id: donationId,
		contactId,
		formId,
		totalMinor: amountMinor,
		feeMinor: 0,
		nonDeductibleMinor: 0,
		currency: 'USD',
		receivedAt: now,
		createdAt: now
	});
	await db.insert(payment).values({
		id: nextId(),
		donationId,
		direction: 'inbound',
		method: 'card',
		provider: 'stripe',
		providerTxnId: `txn_${nextId()}`,
		amountMinor,
		currency: 'USD',
		status: options.status ?? 'succeeded',
		occurredAt: now,
		createdAt: now
	});
	return { contactId, donationId, receivedAt: now };
}

async function signInDonor(email: string) {
	const posted = await call(
		signIn.action,
		request('/fundraise/sign-in', { body: form({ email }) })
	);
	expect(posted.status).toBe(303);
	expect(posted.location).toBe('/fundraise/sent');
	await lastWork.settled();
	const linkMail = mailed.at(-1);
	if (!linkMail) throw new Error(`no sign-in mail sent to ${email}`);
	const token = tokenIn(linkMail.text);
	const jar = cookieJar();
	const opened = await openLink(token);
	jar.take(opened);
	return { opened, jar, linkMail };
}

describe('donor sign-in and landing redirect', () => {
	it('sends a donor with no campaign to /fundraise/gifts, and a supporter with a campaign to /fundraise/pages', async () => {
		await seedDonorGift('jordan@example.org', 'Jordan Ellis', 7500);
		const donor = await signInDonor('jordan@example.org');
		expect(donor.opened.status).toBe(303);
		expect(donor.opened.location).toBe('/fundraise/gifts');

		const visitSignIn = await call(
			signIn.loader,
			request('/fundraise/sign-in', { cookie: donor.jar.header() })
		);
		expect(visitSignIn.status).toBe(303);
		expect(visitSignIn.location).toBe('/fundraise/gifts');

		const fundraiser = await liveFundraiser(db, mailed);
		const visitCampaignSignIn = await call(
			signIn.loader,
			request('/fundraise/sign-in', { cookie: fundraiser.browser.header() })
		);
		expect(visitCampaignSignIn.status).toBe(303);
		expect(visitCampaignSignIn.location).toBe('/fundraise/pages');
	});
});

describe('My gifts routes and guards', () => {
	it('refuses signed-out visitors and staff sessions on all four /fundraise/gifts endpoints', async () => {
		const { donationId } = await seedDonorGift('jordan@example.org', 'Jordan Ellis', 5000);
		const staffCookie = await signInAsMember(db);

		for (const cookie of ['', staffCookie]) {
			const hdr = cookie ? { cookie } : {};
			expect((await call(giftsIndex.loader, request('/fundraise/gifts', hdr))).location).toBe(
				'/fundraise/sign-in'
			);
			expect(
				(await call(giftsMore.loader, request('/fundraise/gifts/more?after=abc', hdr))).location
			).toBe('/fundraise/sign-in');
			expect(
				(await call(giftsExport.loader, request('/fundraise/gifts/export', hdr))).location
			).toBe('/fundraise/sign-in');
			expect(
				(
					await call(
						giftReceipt.action,
						request(`/fundraise/gifts/${donationId}/receipt`, {
							...hdr,
							body: new FormData()
						}),
						{ id: donationId }
					)
				).location
			).toBe('/fundraise/sign-in');
		}
	});

	it('serves own gifts, CSV export with no-store, and resends only the signed-in donor’s receipt', async () => {
		const jordan = await seedDonorGift('jordan@example.org', 'Jordan Ellis', 7500);
		const other = await seedDonorGift('other@example.org', 'Other Donor', 3000);
		const { jar } = await signInDonor('jordan@example.org');
		mailed.length = 0;

		const loaded = await call(
			giftsIndex.loader,
			request('/fundraise/gifts', { cookie: jar.header() })
		);
		expect(loaded.status).toBe(200);
		expect(loaded.data).toMatchObject({
			email: 'jordan@example.org',
			hasAnyGifts: true,
			gifts: [{ id: jordan.donationId, amount: '$75.00' }]
		});

		const exported = await call(
			giftsExport.loader,
			request('/fundraise/gifts/export', { cookie: jar.header() })
		);
		expect(exported.status).toBe(200);
		expect(exported.headers.get('content-type')).toBe('text/csv; charset=utf-8');
		expect(exported.headers.get('cache-control')).toBe('no-store');
		const csv = String(exported.data);
		expect(csv).toContain('Date,Status,Supports,Amount,Refunded,Currency,How often,Method');
		expect(csv).toContain('75.00');
		expect(csv).not.toContain('30.00');

		const sent = await call(
			giftReceipt.action,
			request(`/fundraise/gifts/${jordan.donationId}/receipt`, {
				cookie: jar.header(),
				body: new FormData()
			}),
			{ id: jordan.donationId }
		);
		expect(sent.status).toBe(200);
		expect(sent.data).toEqual({ status: 'sent' });
		expect(mailed.map((m) => m.to)).toEqual(['jordan@example.org']);

		mailed.length = 0;
		const forbidden = await call(
			giftReceipt.action,
			request(`/fundraise/gifts/${other.donationId}/receipt`, {
				cookie: jar.header(),
				body: new FormData()
			}),
			{ id: other.donationId }
		);
		expect(forbidden.status).toBe(404);
		expect(mailed).toEqual([]);

		const getReceipt = await call(
			giftReceipt.loader,
			request(`/fundraise/gifts/${jordan.donationId}/receipt`)
		);
		expect(getReceipt.status).toBe(405);
		expect(getReceipt.headers.get('allow')).toBe('POST');

		const tightEnv = {
			...supporterEnv(),
			SUPPORTER_RECEIPT_RATE_LIMITER: createRateLimiter({ limit: 1, period: 3600 })
		};
		expect(
			(
				await call(
					giftReceipt.action,
					request(`/fundraise/gifts/${jordan.donationId}/receipt`, {
						cookie: jar.header(),
						body: new FormData()
					}),
					{ id: jordan.donationId },
					tightEnv
				)
			).status
		).toBe(200);
		const limited = await call(
			giftReceipt.action,
			request(`/fundraise/gifts/${jordan.donationId}/receipt`, {
				cookie: jar.header(),
				body: new FormData()
			}),
			{ id: jordan.donationId },
			tightEnv
		);
		expect(limited.status).toBe(429);
		expect(limited.data).toEqual({ status: 'too_many' });

		const detail = 'Invalid RCPT TO: <jordan@example.org> 550 5.1.1 no such user';
		emailResult.value = { ok: false, reason: 'rejected', detail, indeterminate: false };
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const failed = await call(
			giftReceipt.action,
			request(`/fundraise/gifts/${jordan.donationId}/receipt`, {
				cookie: jar.header(),
				body: new FormData()
			}),
			{ id: jordan.donationId }
		);
		expect(failed.status).toBe(500);
		expect(failed.data).toEqual({ status: 'failed' });
		expect(logged.mock.calls).toEqual([
			[`sending receipt copy for gift ${jordan.donationId} failed: rejected: 550 5.1.1`]
		]);
		logged.mockRestore();
	});

	it('paginates /fundraise/gifts/more with no-store and respects ?status= on export', async () => {
		const newer = await seedDonorGift('jordan@example.org', 'Jordan Ellis', 7500, {
			receivedAt: new Date('2026-12-12T12:00:00.000Z'),
			status: 'succeeded'
		});
		const older = await seedDonorGift('jordan@example.org', 'Jordan Ellis', 1500, {
			receivedAt: new Date('2026-12-08T12:00:00.000Z'),
			status: 'pending'
		});
		const { jar } = await signInDonor('jordan@example.org');

		const badCursor = await call(
			giftsMore.loader,
			request('/fundraise/gifts/more?after=not-a-cursor', { cookie: jar.header() })
		);
		expect(badCursor.status).toBe(400);
		expect(badCursor.headers.get('cache-control')).toBe('no-store');

		const cursor = keysetCursorText({ at: newer.receivedAt.getTime(), id: newer.donationId });
		const page = await call(
			giftsMore.loader,
			request(`/fundraise/gifts/more?after=${encodeURIComponent(cursor)}`, {
				cookie: jar.header()
			})
		);
		expect(page.status).toBe(200);
		expect(page.headers.get('cache-control')).toBe('no-store');
		expect(page.data).toMatchObject({
			kind: 'rows',
			rows: [{ id: older.donationId, amount: '$15.00' }],
			next: null
		});

		const filteredExport = await call(
			giftsExport.loader,
			request('/fundraise/gifts/export?status=pending', { cookie: jar.header() })
		);
		expect(filteredExport.status).toBe(200);
		expect(String(filteredExport.data)).toContain('15.00');
		expect(String(filteredExport.data)).not.toContain('75.00');
	});

	it('shows the signed-in account slot on public pages, never name or email, and never on previews', async () => {
		const { browser, pageId, slug } = await liveFundraiser(db, mailed);
		const signedOut = await visitFundraiser(slug);
		expect(signedOut.data).toMatchObject({ account: null });

		const publicScreen = mountRoutes([{ path: 'f/:slug', module: fundraiserPage }]);
		const signedInRes = await publicScreen(request(`/f/${slug}`, { cookie: browser.header() }), {
			env: supporterEnv()
		});
		expect(signedInRes.status).toBe(200);
		const signedInData = (await signedInRes.json()) as { account: unknown };
		expect(signedInData).toMatchObject({
			account: { initials: 'MR', photoId: null, href: '/fundraise/pages' }
		});
		const serialized = JSON.stringify(signedInData.account);
		expect(serialized).not.toContain('Maya');
		expect(serialized).not.toContain('maya@example.org');

		const previewScreen = mountRoutes([
			{ path: 'admin/supporter-pages/:id/preview', module: preview }
		]);
		const staffCookie = await signInAsMember(db);
		const staffAndSupporter = `${staffCookie}; ${browser.header()}`;
		const previewed = await previewScreen(
			request(`/admin/supporter-pages/${pageId}/preview`, { cookie: staffAndSupporter }),
			{ env: supporterEnv() }
		);
		expect(previewed.status).toBe(200);
		const body = await previewed.json();
		expect(body.account).toBeUndefined();
	});
});
