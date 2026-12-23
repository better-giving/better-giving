import { beforeEach, describe, expect, it, vi } from 'vitest';
import { finishedDeployment } from '../../../page-routes.testing';
import { ORIGIN } from '../../../program-routes.testing';
import { createDb } from '../db/client';
import { client } from '../db/database.testing';
import { saveProfile } from '../org/profile.testing';
import { ensureDonationPage } from './donation-page';
import { loadFundraiserFrame, loadPageView } from './view';

// whose EIN a donor page states where its form has a fiscal sponsor. no deployment of this app names
// one, so the served config is given one here: the sponsor's EIN is the config's own, as the rule in
// packages/form/src/v1.ts has it.

const SPONSOR = {
	legalName: 'Better Giving, Inc.',
	ein: '87-3758939',
	termsUrl: 'https://sponsor.example/terms-of-use/',
	privacyUrl: 'https://sponsor.example/privacy-policy/'
};

vi.mock('../forms/published-config', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../forms/published-config')>();
	return {
		...actual,
		readPublishedConfig: async (...args: Parameters<typeof actual.readPublishedConfig>) => {
			const served = await actual.readPublishedConfig(...args);
			return served.ok
				? { ...served, config: { ...served.config, ein: SPONSOR.ein, sponsor: SPONSOR } }
				: served;
		}
	};
});

const db = createDb(client);
const now = Date.now();
const request = new Request(ORIGIN);
let env: Env;

beforeEach(async () => {
	// a served config takes no gift without the webhook's secret.
	env = { ...(await finishedDeployment()), STRIPE_WEBHOOK_SECRET: 'whsec_abc' } as Env;
	await saveProfile(db, { tax_id: '12-3456789' });
});

describe('a page whose form has a fiscal sponsor', () => {
	it('states the organisation’s own EIN in its footer', async () => {
		const { id, formId, published } = await ensureDonationPage(db);
		const loaded = await loadPageView(
			db,
			env,
			{ id, type: 'donation_page', formId, name: null, document: published, address: '/' },
			request,
			{ now }
		);
		if (loaded.kind !== 'page') throw new Error(`the page was drawn as ${loaded.kind}`);
		expect(loaded.view.config.sponsor).toEqual(SPONSOR);
		expect(loaded.view.org.info.ein).toBe('12-3456789');
	});

	it('states the organisation’s own EIN on a supporter’s fundraiser', async () => {
		const { formId } = await ensureDonationPage(db);
		const frame = await loadFundraiserFrame(db, env, formId, request, { now });
		expect(frame?.config.sponsor).toEqual(SPONSOR);
		expect(frame?.org.taxId).toBe('12-3456789');
	});
});
