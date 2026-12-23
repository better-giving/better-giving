import { describe, expect, it } from 'vitest';
import {
	currentDestination,
	DESTINATION_GROUPS,
	DESTINATIONS,
	destinationGroupsFor
} from './destinations';

describe('the rail', () => {
	it('opens on the dashboard and the records of giving, then what the organization manages', () => {
		expect(
			DESTINATION_GROUPS.map((group) => [
				'heading' in group ? group.heading : undefined,
				group.destinations.map((d) => [d.label, d.href])
			])
		).toEqual([
			[
				undefined,
				[
					['Dashboard', '/admin'],
					['Donations', '/admin/donations'],
					['Campaigns', '/admin/campaigns'],
					['Donation forms', '/admin/forms'],
					['Donors', '/admin/donors'],
					['Assets', '/admin/assets'],
					['Home page', '/admin/donation-page']
				]
			],
			[
				'Manage',
				[
					['Organization', '/admin/settings/organisation'],
					['Programs', '/admin/programs'],
					['Settings', '/admin/settings'],
					['Members', '/admin/members'],
					['Integrations', '/admin/integrations'],
					['Payments', '/admin/payments'],
					['Books', '/admin/books']
				]
			]
		]);
	});
});

describe('who the rail is drawn for', () => {
	it('is every row for the deployer', () => {
		expect(destinationGroupsFor(true)).toEqual(DESTINATION_GROUPS);
	});

	it('leaves the rows a member may not open out, and nothing else', () => {
		expect(
			destinationGroupsFor(false).map((group) => [
				group.heading,
				group.destinations.map((d) => d.label)
			])
		).toEqual([
			[
				undefined,
				['Dashboard', 'Donations', 'Campaigns', 'Donation forms', 'Donors', 'Assets', 'Home page']
			],
			['Manage', ['Programs', 'Members', 'Books']]
		]);
	});
});

describe('Supporter campaigns', () => {
	it('is a tab of Campaigns and has no row of its own, so the Campaigns row is the current one on it', () => {
		expect(DESTINATIONS.map((d) => d.label)).not.toContain('Supporter campaigns');
		// the tab is the Campaigns address with `?tab=supporters`, and a path never carries the query.
		expect(currentDestination('/admin/campaigns')).toEqual({
			label: 'Campaigns'
		});
	});
});

describe('the destination a page belongs to', () => {
	it('is the one whose address the page is at', () => {
		expect(currentDestination('/admin/donors')).toEqual({ label: 'Donors' });
	});

	it('is the section a page one level down sits in', () => {
		// a rail that goes blank at /admin/forms/frm_1 leaves the reader nothing on screen saying
		// where they are.
		expect(currentDestination('/admin/forms/frm_1')).toEqual({
			label: 'Donation forms'
		});
		expect(currentDestination('/admin/integrations/api')).toEqual({
			label: 'Integrations'
		});
	});

	it('is still the section several levels down, not only one', () => {
		expect(currentDestination('/admin/forms/0195-a/embed')).toEqual({
			label: 'Donation forms'
		});
	});

	it('is the dashboard at /admin exactly, and the dashboard is nowhere else', () => {
		// the dashboard's address is a prefix of every other destination's, so a prefix rule would
		// make it the section every screen on this surface sits in — two cells marked on every
		// load, and the rail no longer saying where the reader is.
		expect(currentDestination('/admin')).toEqual({ label: 'Dashboard' });
		expect(currentDestination('/admin/forms')).toEqual({
			label: 'Donation forms'
		});
		expect(currentDestination('/admin/forms/frm_1')).toEqual({
			label: 'Donation forms'
		});
		expect(currentDestination('/admin/elsewhere')).toBeUndefined();
	});

	it('is Donors for a donor, for the Subscribers tab and for a recurring gift', () => {
		for (const at of [
			'/admin/donors/0195-a',
			'/admin/donors/subscribers',
			'/admin/recurring/0195-a'
		])
			expect(currentDestination(at)).toEqual({ label: 'Donors' });
	});

	it('is Organization at its own address, and Settings for the mail beside it', () => {
		expect(currentDestination('/admin/settings/organisation')).toEqual({
			label: 'Organization'
		});
		expect(currentDestination('/admin/settings/mail')).toEqual({
			label: 'Settings'
		});
	});

	it('is nothing for a path under no section', () => {
		expect(currentDestination('/login')).toBeUndefined();
		expect(currentDestination('/join')).toBeUndefined();
		expect(currentDestination('/')).toBeUndefined();
	});

	it('is nothing for a path that merely starts with a destination’s letters', () => {
		// a bare `startsWith` marks Donors here, and the reader is not in that section.
		expect(currentDestination('/admin/donorships')).toBeUndefined();
	});
});
