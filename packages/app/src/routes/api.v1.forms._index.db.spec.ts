import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { defaultCampaign } from '$lib/page/defaults';
import { countingClient } from '$lib/server/db/counting-client.testing';
import { first, run, stmt } from '$lib/server/db/database.testing';
import { CLIENT_IP_HEADER } from '$lib/server/runtime/client-ip';
import { mountRoutes } from '../route-request.testing';
import * as forms from './api.v1.forms._index';
import * as surface from './api.v1';

// db spec because every answer this route gives is decided from `form`, `page` and
// `supporter_page`, including CORS from the live standalone forms' `allowed_origins`.
// mounted under ./api.v1.ts so every request passes through the surface's meter.

const surfaceRoutes = mountRoutes([
	{ path: 'api/v1', module: surface },
	{ path: 'forms', module: forms }
]);

const OWN = 'https://give.example.workers.dev';
const ALLOWED_A = 'https://alpha.example';
const ALLOWED_B = 'https://beta.example';
const EXCLUDED_ORIGIN = 'https://excluded.example';
const SUPPORTER_ID = '019fb600-0000-7000-8000-0000000000f2';
const CAP = 50;

let revenueAccountId: string;

beforeAll(async () => {
	const row = await first<{ id: string }>(
		stmt(`select id from account where is_postable = 1 and code = '4110'`)
	);
	if (!row) {
		throw new Error(
			'no 4110 account — has the chart of accounts in migrations/0000_initial_schema.sql moved?'
		);
	}
	revenueAccountId = row.id;
});

beforeEach(async () => {
	await run(stmt('delete from supporter_page'));
	await run(stmt('delete from supporter'));
	await run(stmt('delete from page'));
	await run(stmt('delete from form'));
});

let addresses = 0;
function nextAddress(): string {
	addresses += 1;
	return `203.0.113.${addresses % 250}`;
}

async function insertForm({
	id,
	name,
	status = 'live',
	allowedOrigins = [],
	archivedAt = null
}: {
	id: string;
	name: string;
	status?: 'live' | 'draft' | 'archived';
	allowedOrigins?: readonly string[];
	archivedAt?: number | null;
}): Promise<void> {
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
			                   suggested_amounts, allowed_origins, archived_at, created_at, updated_at)
			 values (?, ?, ?, ?, 'USD', 500, 1000000, '[2500,5000]', ?, ?, 0, 0)`,
			id,
			name,
			status,
			revenueAccountId,
			JSON.stringify(allowedOrigins),
			archivedAt
		)
	);
}

function get(origin: string | null = null): Promise<Response> {
	const headers = new Headers({
		accept: 'application/json',
		[CLIENT_IP_HEADER]: nextAddress()
	});
	if (origin !== null) headers.set('origin', origin);
	return surfaceRoutes(new Request(`${OWN}/api/v1/forms`, { headers }));
}

function preflight(origin: string | null = null): Promise<Response> {
	const headers = new Headers({
		'access-control-request-method': 'GET',
		[CLIENT_IP_HEADER]: nextAddress()
	});
	if (origin !== null) headers.set('origin', origin);
	return surfaceRoutes(new Request(`${OWN}/api/v1/forms`, { method: 'OPTIONS', headers }));
}

const FORM_A1 = 'frm_publishedform01';
const FORM_A2 = 'frm_publishedform02';
const FORM_B = 'frm_publishedform03';
const DRAFT_ID = 'frm_draftform000001';
const ARCHIVED_ID = 'frm_archivedform001';
const ARCHIVED_LIVE_ID = 'frm_archivedlive001';
const UNPUB_CAMPAIGN_FORM_ID = 'frm_unpubcampaign01';
const HIDDEN_FUNDRAISER_FORM_ID = 'frm_hiddenfundr0001';
const DONATION_PAGE_FORM_ID = 'frm_donationpage001';
const CAMPAIGN_FORM_ID = 'frm_campaignpage001';
const FUNDRAISER_FORM_ID = 'frm_fundraiserpg001';

async function seedExcludedForms(): Promise<void> {
	await insertForm({
		id: DRAFT_ID,
		name: 'Draft Form',
		status: 'draft',
		allowedOrigins: [EXCLUDED_ORIGIN]
	});
	await insertForm({
		id: ARCHIVED_ID,
		name: 'Archived Form',
		status: 'archived',
		archivedAt: 1,
		allowedOrigins: [EXCLUDED_ORIGIN]
	});
	await insertForm({
		id: ARCHIVED_LIVE_ID,
		name: 'Live But Archived',
		status: 'live',
		archivedAt: 1,
		allowedOrigins: [EXCLUDED_ORIGIN]
	});
	await insertForm({
		id: DONATION_PAGE_FORM_ID,
		name: 'Donation Page Settings',
		allowedOrigins: [EXCLUDED_ORIGIN]
	});
	await run(
		stmt(
			`insert into page (id, type, name, slug, form_id, content, published, first_published_at, created_at, updated_at)
			 values (?, 'donation_page', null, null, ?, '{}', 1, 0, 0, 0)`,
			crypto.randomUUID(),
			DONATION_PAGE_FORM_ID
		)
	);
	await insertForm({
		id: CAMPAIGN_FORM_ID,
		name: 'Campaign Page Settings',
		allowedOrigins: [EXCLUDED_ORIGIN]
	});
	await run(
		stmt(
			`insert into page (id, type, name, slug, form_id, content, published, first_published_at, created_at, updated_at)
			 values (?, 'campaign', 'Winter Coats', 'winter-coats', ?, ?, 1, 0, 0, 0)`,
			crypto.randomUUID(),
			CAMPAIGN_FORM_ID,
			JSON.stringify(defaultCampaign())
		)
	);
	await insertForm({
		id: UNPUB_CAMPAIGN_FORM_ID,
		name: 'Unpublished Campaign Settings',
		allowedOrigins: [EXCLUDED_ORIGIN]
	});
	await run(
		stmt(
			`insert into page (id, type, name, slug, form_id, content, published, first_published_at, created_at, updated_at)
			 values (?, 'campaign', 'Spring Drive', 'spring-drive', ?, ?, 0, null, 0, 0)`,
			crypto.randomUUID(),
			UNPUB_CAMPAIGN_FORM_ID,
			JSON.stringify(defaultCampaign())
		)
	);
	await insertForm({
		id: FUNDRAISER_FORM_ID,
		name: 'Supporter Fundraiser Settings',
		allowedOrigins: [EXCLUDED_ORIGIN]
	});
	await run(
		stmt(
			`insert into supporter (id, email, name, created_at)
			 values (?, 'ada@example.org', 'Ada Rivera', 0)`,
			SUPPORTER_ID
		)
	);
	await run(
		stmt(
			`insert into supporter_page (id, supporter_id, slug, title, story, goal_minor, currency,
			                            form_id, status, published_at, created_at, updated_at)
			 values (?, ?, 'run-for-water', 'Run for water', 'Running.', 50000,
			         'USD', ?, 'live', 0, 0, 0)`,
			crypto.randomUUID(),
			SUPPORTER_ID,
			FUNDRAISER_FORM_ID
		)
	);
	await insertForm({
		id: HIDDEN_FUNDRAISER_FORM_ID,
		name: 'Hidden Fundraiser Settings',
		allowedOrigins: [EXCLUDED_ORIGIN]
	});
	await run(
		stmt(
			`insert into supporter_page (id, supporter_id, slug, title, story, goal_minor, currency,
			                            form_id, status, hidden_at, created_at, updated_at)
			 values (?, ?, 'quiet-walk', 'Quiet walk', 'Walking.', 50000,
			         'USD', ?, 'pending', 1, 0, 0)`,
			crypto.randomUUID(),
			SUPPORTER_ID,
			HIDDEN_FUNDRAISER_FORM_ID
		)
	);
}

describe('GET /api/v1/forms', () => {
	it('returns live standalone forms ordered case-insensitively by name then id, with id and name alone', async () => {
		await insertForm({ id: FORM_B, name: 'Winter Appeal', allowedOrigins: [ALLOWED_B] });
		await insertForm({ id: FORM_A2, name: 'general fund', allowedOrigins: [ALLOWED_A] });
		await insertForm({ id: FORM_A1, name: 'General Fund', allowedOrigins: [ALLOWED_A] });

		const response = await get();
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('application/json');
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(response.headers.get('vary')).toBe('Origin');
		expect(await response.json()).toStrictEqual({
			forms: [
				{ id: FORM_A1, name: 'General Fund' },
				{ id: FORM_A2, name: 'general fund' },
				{ id: FORM_B, name: 'Winter Appeal' }
			]
		});
	});

	it('excludes draft, archived and page-owned forms and ignores their origins', async () => {
		await insertForm({ id: FORM_A1, name: 'General Fund', allowedOrigins: [ALLOWED_A] });
		await seedExcludedForms();

		const response = await get(EXCLUDED_ORIGIN);
		expect(response.status).toBe(200);
		expect(response.headers.has('access-control-allow-origin')).toBe(false);
		expect(await response.json()).toStrictEqual({
			forms: [{ id: FORM_A1, name: 'General Fund' }]
		});

		const preflighted = await preflight(EXCLUDED_ORIGIN);
		expect(preflighted.status).toBe(204);
		expect(preflighted.headers.has('access-control-allow-origin')).toBe(false);
	});

	it('returns an empty list when no live standalone forms exist', async () => {
		await seedExcludedForms();

		const response = await get();
		expect(response.status).toBe(200);
		expect(await response.json()).toStrictEqual({ forms: [] });
	});

	it('echoes a listed form origin and the deployment origin, and omits others', async () => {
		await insertForm({ id: FORM_A1, name: 'General Fund', allowedOrigins: [ALLOWED_A] });
		await insertForm({ id: FORM_B, name: 'Winter Appeal', allowedOrigins: [ALLOWED_B] });

		for (const origin of [ALLOWED_A, ALLOWED_B, OWN]) {
			const response = await get(origin);
			expect(response.status).toBe(200);
			expect(response.headers.get('access-control-allow-origin')).toBe(origin);
		}

		for (const origin of [
			'https://stranger.example',
			'http://alpha.example',
			`${ALLOWED_A}/`,
			'null',
			null
		]) {
			const response = await get(origin);
			expect(response.status).toBe(200);
			expect(response.headers.has('access-control-allow-origin')).toBe(false);
		}
	});

	it('is metered by the api.v1 layout before reading the database', async () => {
		const answers: { status: number; reads: number }[] = [];
		for (let i = 0; i < CAP; i++) {
			const counted = countingClient();
			const response = await surfaceRoutes(
				new Request(`${OWN}/api/v1/forms`, {
					headers: { [CLIENT_IP_HEADER]: '198.51.100.10' }
				}),
				{ client: counted.client }
			);
			answers.push({ status: response.status, reads: counted.statements() });
			if (response.status === 429) break;
		}
		expect(answers[0]?.status).toBe(200);
		expect(answers[0]?.reads).toBeGreaterThan(0);
		expect(answers.at(-1)).toStrictEqual({ status: 429, reads: 0 });
	});
});

describe('OPTIONS /api/v1/forms', () => {
	it('answers 204 with the GET, OPTIONS grant and echoes only allowed origins', async () => {
		await insertForm({ id: FORM_A1, name: 'General Fund', allowedOrigins: [ALLOWED_A] });
		await insertForm({ id: FORM_B, name: 'Winter Appeal', allowedOrigins: [ALLOWED_B] });

		const allowed = await preflight(ALLOWED_B);
		expect(allowed.status).toBe(204);
		expect(allowed.headers.get('access-control-allow-origin')).toBe(ALLOWED_B);
		expect(allowed.headers.get('access-control-allow-methods')).toBe('GET, OPTIONS');
		expect(allowed.headers.get('access-control-max-age')).toBe('600');
		expect(allowed.headers.has('access-control-allow-headers')).toBe(false);
		expect(allowed.headers.has('access-control-allow-credentials')).toBe(false);
		expect(allowed.headers.get('cache-control')).toBe('no-store');
		expect(allowed.headers.get('vary')).toBe('Origin');

		const own = await preflight(OWN);
		expect(own.status).toBe(204);
		expect(own.headers.get('access-control-allow-origin')).toBe(OWN);

		const unlisted = await preflight('https://stranger.example');
		expect(unlisted.status).toBe(204);
		expect(unlisted.headers.has('access-control-allow-origin')).toBe(false);
		expect(unlisted.headers.get('vary')).toBe('Origin');
	});
});
