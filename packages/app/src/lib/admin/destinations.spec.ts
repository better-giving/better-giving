import { describe, expect, it } from 'vitest';
import {
	currentDestination,
	DESTINATION_GROUPS,
	DESTINATIONS,
	destinationGroupsFor
} from './destinations';

describe('the rail', () => {
	it('opens on the dashboard, then goes to a bare path under /admin, one per section', () => {
		expect(DESTINATIONS.map((d) => d.href)).toEqual([
			'/admin',
			'/admin/donation-page',
			'/admin/campaigns',
			'/admin/forms',
			'/admin/programs',
			'/admin/donors',
			'/admin/assets',
			'/admin/donations',
			'/admin/recurring',
			'/admin/members',
			'/admin/settings',
			'/admin/payments',
			'/admin/integrations',
			'/admin/books'
		]);
	});

	it('stands the dashboard alone, then the records of giving, then who can sign in, the settings and the payments, then the integrations, then the books', () => {
		expect(DESTINATION_GROUPS.map((group) => group.destinations.map((d) => d.label))).toEqual([
			['Dashboard'],
			[
				'Home page',
				'Campaigns',
				'Donation forms',
				'Programs',
				'Donors',
				'Assets',
				'Gifts',
				'Recurring gifts'
			],
			['Members', 'Settings', 'Payments'],
			['Integrations'],
			['Books']
		]);
	});
});

describe('who the rail is drawn for', () => {
	it('is every group for the deployer', () => {
		expect(destinationGroupsFor(true)).toEqual(DESTINATION_GROUPS);
	});

	it('leaves the integrations, the settings and the payments out for a member, and nothing else', () => {
		expect(
			destinationGroupsFor(false).map((group) => group.destinations.map((d) => d.label))
		).toEqual([
			['Dashboard'],
			[
				'Home page',
				'Campaigns',
				'Donation forms',
				'Programs',
				'Donors',
				'Assets',
				'Gifts',
				'Recurring gifts'
			],
			['Members'],
			['Books']
		]);
	});
});

describe('the Settings cell', () => {
	it('holds the organisation details and the mail, in that order, each at its own address', () => {
		const settings = DESTINATIONS.find((d) => d.href === '/admin/settings');

		expect(settings && 'children' in settings ? settings.children : undefined).toEqual([
			{
				href: '/admin/settings/organisation',
				label: 'Organisation details',
				mark: 'building-2'
			},
			{ href: '/admin/settings/mail', label: 'Mail', mark: 'mail' }
		]);
	});

	it('is the deployer’s, children and all', () => {
		const labels = destinationGroupsFor(false).flatMap((group) =>
			group.destinations.map((d) => d.label)
		);

		expect(labels).not.toContain('Settings');
	});
});

describe('the Home page cell', () => {
	it('stands directly above Campaigns at the editor, for every session, and is current there', () => {
		const homePage = {
			href: '/admin/donation-page',
			label: 'Home page',
			mark: 'house'
		};

		for (const deployer of [true, false]) {
			const drawn = destinationGroupsFor(deployer).flatMap((group) => group.destinations);
			const at = drawn.findIndex((d) => d.href === homePage.href);
			expect(drawn[at]).toEqual(homePage);
			expect(drawn[at + 1]?.href).toBe('/admin/campaigns');
		}
		expect(currentDestination('/admin/donation-page')).toEqual({
			label: 'Home page',
			kind: 'page'
		});
	});
});

describe('Supporter pages', () => {
	it('is a tab of Campaigns and has no cell of its own, so the Campaigns cell is the current one on it', () => {
		expect(DESTINATIONS.map((d) => d.label)).not.toContain('Supporter pages');
		expect(DESTINATIONS.map((d) => d.href)).not.toContain('/admin/supporter-pages');
		// the tab is the Campaigns address with `?tab=supporters`, and a path never carries the query.
		expect(currentDestination('/admin/campaigns')).toEqual({
			label: 'Campaigns',
			kind: 'page'
		});
	});
});

describe('what a destination is called', () => {
	it('takes the word a fundraiser says, which the path need not', () => {
		// the path takes the domain word and the label takes the word on the page — `/admin/donations`
		// is Gifts. CLAUDE.md → Product surface is the rule.
		expect(DESTINATIONS.find((d) => d.href === '/admin/donations')?.label).toBe('Gifts');
		expect(DESTINATIONS.map((d) => d.label)).not.toContain('Donations');
		// and the people who can sign in are members, never users or accounts.
		expect(DESTINATIONS.find((d) => d.href === '/admin/members')?.label).toBe('Members');
		expect(DESTINATIONS.map((d) => d.label)).not.toContain('Users');
		// and the journal entries are the books, never the ledger.
		expect(DESTINATIONS.find((d) => d.href === '/admin/books')?.label).toBe('Books');
		expect(DESTINATIONS.map((d) => d.label)).not.toContain('Ledger');
	});
});

describe('the destination a page belongs to', () => {
	it('is the one whose address the page is at, and is that page', () => {
		expect(currentDestination('/admin/donors')).toEqual({ label: 'Donors', kind: 'page' });
	});

	it('is the section a page one level down sits in, and only contains that page', () => {
		// a rail that goes blank at /admin/forms/new leaves the reader nothing on screen saying
		// where they are, and a cell claiming to be the page there tells them the section is the
		// screen. the kind is what separates the two, on every address one level below a section.
		expect(currentDestination('/admin/forms/new')).toEqual({
			label: 'Donation forms',
			kind: 'section'
		});
		expect(currentDestination('/admin/recurring/0195-a')).toEqual({
			label: 'Recurring gifts',
			kind: 'section'
		});
		expect(currentDestination('/admin/integrations/api')).toEqual({
			label: 'Integrations',
			kind: 'section'
		});
	});

	it('is still the section several levels down, not only one', () => {
		expect(currentDestination('/admin/forms/0195-a/embed')).toEqual({
			label: 'Donation forms',
			kind: 'section'
		});
	});

	it('is the dashboard at /admin exactly, and the dashboard is nowhere else', () => {
		// the dashboard's address is a prefix of every other destination's, so a prefix rule would
		// make it the section every screen on this surface sits in — two cells marked on every
		// load, and the rail no longer saying where the reader is.
		expect(currentDestination('/admin')).toEqual({ label: 'Dashboard', kind: 'page' });
		expect(currentDestination('/admin/forms')).toEqual({
			label: 'Donation forms',
			kind: 'page'
		});
		expect(currentDestination('/admin/forms/new')).toEqual({
			label: 'Donation forms',
			kind: 'section'
		});
		expect(currentDestination('/admin/elsewhere')).toBeUndefined();
	});

	it('names the Settings section the page is, beside Settings itself', () => {
		expect(currentDestination('/admin/settings/mail')).toEqual({
			label: 'Settings',
			kind: 'section',
			child: '/admin/settings/mail'
		});
		expect(currentDestination('/admin/settings/organisation')).toEqual({
			label: 'Settings',
			kind: 'section',
			child: '/admin/settings/organisation'
		});
	});

	it('names no section for an address under Settings that is none of them', () => {
		expect(currentDestination('/admin/settings/logo')).toEqual({
			label: 'Settings',
			kind: 'section'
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
