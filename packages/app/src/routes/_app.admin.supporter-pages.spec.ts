import { describe, expect, it } from 'vitest';
import { loader } from './_app.admin.supporter-pages._index';

// Supporter campaigns is a tab of the Campaigns screen, so its old address leads there.

describe('/admin/supporter-pages', () => {
	it('redirects to the Supporter campaigns tab of Campaigns', () => {
		let thrown: unknown;
		try {
			loader();
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		const redirected = thrown as Response;
		expect(redirected.status).toBe(302);
		expect(redirected.headers.get('location')).toBe('/admin/campaigns?tab=supporters');
	});
});
