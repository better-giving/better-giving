import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import seedSql from '../../../../scripts/seed-local.sql?raw';
import { createDb, type Db } from '../db/client';
import { identityMissing } from '../org/identity';
import { writeOrgRow } from '../org/org-row.testing';
import { readFormSites } from '../forms/queries';
import { readOrgProfile } from '../org/queries';
import { ensureDonationPage } from '../pages/donation-page';
import { parsePage } from '../../page/catalog';
import { campaignShape } from '../../page/shape';
import { readSetupState } from './setup-state';
import { client, run, stmt } from '$lib/server/db/database.testing';

// the committed seed file, run against a real database over the committed migrations: the checks its
// statements have to satisfy are `org_profile`'s own (../db/schema.ts), and what passes here is
// the one command a contributor runs to fill the organisation's row on a checkout.
//
// the file's own text, imported with `?raw`, and sent the way the command sends it, so the assertion
// is about what a contributor runs.

/**
 * the seed as `pnpm db:seed` applies it (../../../../scripts/seed.ts): the whole file in one
 * `executeMultiple`, comments and all.
 */
const applySeed = () => client.executeMultiple(seedSql);

/**
 * every job's state, as ./setup-state.ts reads it.
 *
 * the deployment env is empty, which is a checkout holding no `.env` — so what a line says
 * here is what the seed alone settled.
 */
async function jobStates(db: Db): Promise<Record<string, string>> {
	const state = await readSetupState(db, {});
	return Object.fromEntries((state?.lines ?? []).map((line) => [line.id, line.state]));
}

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

// storage is isolated per test file rather than per test, so the profile is emptied between
// them — the seed writes `org_profile`, and a rerun has to meet the state the seed starts from.
beforeEach(async () => {
	await client.batch([stmt('delete from org_profile')]);
});

describe('the local seed', () => {
	it('fills the identity a donation form is refused without', async () => {
		await applySeed();

		expect(identityMissing(await readOrgProfile(db))).toEqual([]);
	});

	it('finishes the organisation and leaves payments to `.env`', async () => {
		await applySeed();

		await expect(jobStates(db)).resolves.toMatchObject({
			organisation: 'ready',
			payments: 'todo'
		});
	});

	it('runs twice and keeps an EIN typed between the runs', async () => {
		await applySeed();
		await run(stmt("update org_profile set tax_id = '98-7654321'"));

		await applySeed();

		const profile = await readOrgProfile(db);
		expect(profile?.taxId).toBe('98-7654321');
	});

	// a row written before the seed: the legal name it requires and a brand colour, every other box empty.
	it('fills only what a row already there is missing', async () => {
		await writeOrgRow(client, {});
		await run(stmt("update org_profile set brand_colour = '#1f6feb'"));

		await applySeed();

		const profile = await readOrgProfile(db);
		expect(profile?.legalName).toBe('Hope Foundation');
		expect(profile?.taxId).toBe('12-3456789');
		expect(profile?.brandColour).toBe('#1f6feb');
	});

	// a checkout gives on its own donation page at `/` (../../../routes/_index.tsx), which no
	// form has to name, so the seed puts no form on a site and a gift needs none to be given.
	it('puts no form on a site', async () => {
		await applySeed();

		await expect(readFormSites(db)).resolves.toEqual([]);
	});

	it('puts a live campaign in each layout, each one the page rule reads', async () => {
		await applySeed();
		await applySeed();

		const pages = await client.execute(
			"select slug, state, published from page where type = 'campaign' order by slug"
		);
		const layouts = pages.rows.map((row) => {
			const read = parsePage('campaign', JSON.parse(String(row.published)));
			if (!read.ok) throw new Error(`${String(row.slug)}: ${read.message}`);
			return [row.slug, row.state, campaignShape(read.page, { logoImageId: null }).layout];
		});
		expect(layouts).toEqual([
			['coat-drive', 'live', 'card'],
			['saturday-market', 'live', 'feature'],
			['winter-pantry', 'live', 'letter']
		]);
	});

	it('puts up a Donation page with a mission and a vision', async () => {
		await applySeed();
		await applySeed();

		const { published } = await ensureDonationPage(db);
		const read = parsePage('donation_page', JSON.parse(published ?? '{}'));
		if (!read.ok) throw new Error(read.message);
		expect(read.page.mission).toContain('good food to every family');
		expect(read.page.vision).toContain('next meal');
	});

	it('leaves the Donation page a checkout already has', async () => {
		await run(stmt("delete from page where type = 'donation_page'"));
		const made = await ensureDonationPage(db);

		await applySeed();

		expect(await ensureDonationPage(db)).toMatchObject({ id: made.id, draft: made.draft });
	});

	it('stores every photo the campaigns place', async () => {
		await applySeed();

		const placed = await client.execute(
			`select json_extract(value, '$.imageId') from page, json_each(page.published, '$.photos') union
			 select json_extract(page.published, '$.hero.imageId') from page where json_extract(page.published, '$.hero.imageId') is not null`
		);
		expect(placed.rows.length).toBeGreaterThan(0);

		const missing = await client.execute(
			`select json_extract(value, '$.imageId') from page, json_each(page.published, '$.photos') union
			 select json_extract(page.published, '$.hero.imageId') from page where json_extract(page.published, '$.hero.imageId') is not null
			 except select image_id from image_bytes`
		);
		expect(missing.rows).toEqual([]);
	});
});
