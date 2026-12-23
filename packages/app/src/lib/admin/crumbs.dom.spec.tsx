import { type ReactNode, act } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { createRoutesStub } from 'react-router';
import { describe, expect, it, onTestFinished } from 'vitest';
import * as dashboardModule from '../../routes/_app.admin._index';
import * as assetsModule from '../../routes/_app.admin.assets';
import * as booksModule from '../../routes/_app.admin.books';
import { handle as campaignHandle } from '../../routes/_app.admin.campaigns.$pageId';
import * as campaignsModule from '../../routes/_app.admin.campaigns._index';
import * as donationPageModule from '../../routes/_app.admin.donation-page';
import { handle as giftHandle } from '../../routes/_app.admin.donations.$id';
import * as giftsModule from '../../routes/_app.admin.donations._index';
import { handle as exportHandle } from '../../routes/_app.admin.donations.export';
import { handle as messagesHandle } from '../../routes/_app.admin.donations.messages';
import { handle as newGiftHandle } from '../../routes/_app.admin.donations.new';
import { handle as donorHandle } from '../../routes/_app.admin.donors.$id';
import * as donorsModule from '../../routes/_app.admin.donors._index';
import * as subscribersModule from '../../routes/_app.admin.donors.subscribers._index';
import { handle as formHandle } from '../../routes/_app.admin.forms.$id';
import * as formsModule from '../../routes/_app.admin.forms._index';
import { handle as newFormHandle } from '../../routes/_app.admin.forms.new';
import * as integrationsModule from '../../routes/_app.admin.integrations._index';
import { handle as apiHandle } from '../../routes/_app.admin.integrations.api';
import { handle as destinationHandle } from '../../routes/_app.admin.integrations.webhooks.$id';
import { handle as webhooksHandle } from '../../routes/_app.admin.integrations.webhooks._index';
import { handle as newDestinationHandle } from '../../routes/_app.admin.integrations.webhooks.new';
import * as membersModule from '../../routes/_app.admin.members';
import { handle as passwordHandle } from '../../routes/_app.admin.members_.password';
import * as paymentsModule from '../../routes/_app.admin.payments';
import { handle as programHandle } from '../../routes/_app.admin.programs.$id';
import * as programsModule from '../../routes/_app.admin.programs._index';
import { handle as recurringHandle } from '../../routes/_app.admin.recurring.$id';
import * as mailModule from '../../routes/_app.admin.settings_.mail';
import * as organisationModule from '../../routes/_app.admin.settings_.organisation';
import * as supporterCampaignsModule from '../../routes/_app.admin.settings_.supporter-campaigns';
import { ScreenHeading } from './crumbs';
import { currentDestination, DESTINATIONS } from './destinations';
import { FROM_SUBSCRIBERS } from './donors/opened-from';

// the heading each screen's route makes of its `handle`, in page-header-css's two shapes (its usage
// note, packages/operator/src/registry/styles/page-header-css.usage.md), and what a press on the
// way back does.
//
// the trail is read off the matched route's `handle` (./crumbs.tsx), so a case mounts each screen's
// real `handle` under its real address with the loader data that screen reads, and asserts what a
// reader meets. a screen under a section draws the section first and linked, and its own title last
// as the h1. a page with a sidebar entry draws its h1 hidden and no trail.
//
// the press is the same argument as ./rail-navigates.dom.spec.tsx, one part along. `PageHeading` is
// packages/operator's and takes what it is drawn as as a prop; mounted without one it draws a plain
// anchor carrying the same address, and every press back then throws away the running application
// and fetches the section off the network again. nothing in the markup tells the two apart, so the
// press is the only thing a case can hold.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * mounts `tree` into a document that lives as long as the case, and hands back its root element.
 *
 * `appendChild` rather than `append`: worker-configuration.d.ts declares HTMLRewriter's `Element`,
 * which merges into the DOM's and brings an `append(content, options)` that wins here.
 */
async function mount(tree: ReactNode): Promise<HTMLElement> {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	// async, because the stub runs the loader before it renders the screen.
	await act(async () => mounted.render(tree));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

type Screen = {
	path: string;
	at: string;
	handle: unknown;
	loaderData?: unknown;
	section?: string;
	/** the page between the section and this one, where the trail names one. */
	between?: { label: string; href: string };
};

/** one screen under its address, with the section it names standing beside it to be arrived at. */
function screen({ path, at, handle, loaderData, section }: Screen): Promise<HTMLElement> {
	const Stub = createRoutesStub([
		{
			path,
			handle,
			loader: () => loaderData ?? null,
			Component: () => <ScreenHeading title="the screen" />
		},
		...(section === undefined ? [] : [{ path: section, Component: () => <p>arrived</p> }])
	]);
	return mount(<Stub initialEntries={[at]} />);
}

/**
 * the trail as a reader meets it: each crumb's words, its address, and whether it is this page —
 * the page's one h1, carrying `aria-current`.
 */
function trail(root: HTMLElement) {
	const nav = root.querySelector('nav[aria-label="Breadcrumb"]');
	if (!nav) throw new Error('the screen drew no breadcrumb trail');
	return [...nav.querySelectorAll('li')].map((item) => {
		const link = item.querySelector('a');
		return {
			label: item.textContent,
			href: link?.getAttribute('href') ?? null,
			current: item.querySelector('h1[aria-current="page"]') !== null
		};
	});
}

/** every h1 the screen drew, by its words and its class. */
const headings = (root: HTMLElement) =>
	[...root.querySelectorAll('h1')].map((h1) => [h1.textContent, h1.className]);

const FORM = {
	path: '/admin/forms/:id',
	at: '/admin/forms/1',
	handle: formHandle,
	loaderData: { name: 'Spring appeal' },
	section: '/admin/forms'
};

/** each screen under a section, by what it is, with the section its trail starts at and names. */
const NESTED: readonly (readonly [string, Screen & { section: string }, string])[] = [
	['a donation form', FORM, 'Donation forms'],
	[
		'a new donation form',
		{
			path: '/admin/forms/new',
			at: '/admin/forms/new',
			handle: newFormHandle,
			section: '/admin/forms'
		},
		'Donation forms'
	],
	[
		'a program',
		{
			path: '/admin/programs/:id',
			at: '/admin/programs/1',
			handle: programHandle,
			loaderData: { name: 'Clean water' },
			section: '/admin/programs'
		},
		'Programs'
	],
	[
		'a gift',
		{
			path: '/admin/donations/:id',
			at: '/admin/donations/1',
			handle: giftHandle,
			loaderData: { gift: { donorName: 'Ada Okafor' } },
			section: '/admin/donations'
		},
		'Donations'
	],
	[
		'a gift added by hand',
		{
			path: '/admin/donations/new',
			at: '/admin/donations/new',
			handle: newGiftHandle,
			section: '/admin/donations'
		},
		'Donations'
	],
	[
		'the accountant’s export',
		{
			path: '/admin/donations/export',
			at: '/admin/donations/export',
			handle: exportHandle,
			section: '/admin/donations'
		},
		'Donations'
	],
	[
		'the public messages',
		{
			path: '/admin/donations/messages',
			at: '/admin/donations/messages',
			handle: messagesHandle,
			section: '/admin/donations'
		},
		'Donations'
	],
	[
		'a donor',
		{
			path: '/admin/donors/:id',
			at: '/admin/donors/1',
			handle: donorHandle,
			loaderData: { donorName: 'Ada Okafor' },
			section: '/admin/donors'
		},
		'Donors'
	],
	[
		'a recurring gift',
		{
			path: '/admin/recurring/:id',
			at: '/admin/recurring/1',
			handle: recurringHandle,
			loaderData: { donorName: 'Ada Okafor' },
			section: '/admin/donors',
			between: { label: 'Subscribers', href: '/admin/donors/subscribers' }
		},
		'Donors'
	],
	[
		'a campaign',
		{
			path: '/admin/campaigns/:pageId',
			at: '/admin/campaigns/1',
			handle: campaignHandle,
			loaderData: { name: 'Winter coats' },
			section: '/admin/campaigns'
		},
		'Campaigns'
	],
	[
		'the API keys',
		{
			path: '/admin/integrations/api',
			at: '/admin/integrations/api',
			handle: apiHandle,
			section: '/admin/integrations'
		},
		'Integrations'
	],
	[
		'the webhooks',
		{
			path: '/admin/integrations/webhooks',
			at: '/admin/integrations/webhooks',
			handle: webhooksHandle,
			section: '/admin/integrations'
		},
		'Integrations'
	],
	[
		'a webhook destination',
		{
			path: '/admin/integrations/webhooks/:id',
			at: '/admin/integrations/webhooks/1',
			handle: destinationHandle,
			loaderData: { title: 'crm.example.net/webhooks/better-giving' },
			section: '/admin/integrations',
			between: { label: 'Webhooks', href: '/admin/integrations/webhooks' }
		},
		'Integrations'
	],
	[
		'a new webhook destination',
		{
			path: '/admin/integrations/webhooks/new',
			at: '/admin/integrations/webhooks/new',
			handle: newDestinationHandle,
			section: '/admin/integrations',
			between: { label: 'Webhooks', href: '/admin/integrations/webhooks' }
		},
		'Integrations'
	],
	[
		'your password',
		{
			path: '/admin/members/password',
			at: '/admin/members/password',
			handle: passwordHandle,
			section: '/admin/members'
		},
		'Members'
	]
];

describe('a screen under a section', () => {
	it.each(NESTED)(
		'%s: the section linked, then any page between, then the title as the current crumb',
		async (_, at, label) => {
			expect(currentDestination(at.at)).toEqual({ label });
			const root = await screen(at);

			expect(trail(root)).toEqual([
				{ label, href: at.section, current: false },
				...(at.between === undefined ? [] : [{ ...at.between, current: false }]),
				{ label: 'the screen', href: null, current: true }
			]);
			expect(headings(root)).toEqual([['the screen', 'ds-page-title']]);
		}
	);
});

/** a route module's `handle`, or nothing where the module states none. */
const handleOf = (module: object): unknown => ('handle' in module ? module.handle : undefined);

/** each destination's own page by its address, with the route module that draws it. */
const PAGES = [
	['/admin', dashboardModule],
	['/admin/donation-page', donationPageModule],
	['/admin/campaigns', campaignsModule],
	['/admin/forms', formsModule],
	['/admin/programs', programsModule],
	['/admin/donors', donorsModule],
	['/admin/assets', assetsModule],
	['/admin/donations', giftsModule],
	['/admin/settings/organisation', organisationModule],
	['/admin/members', membersModule],
	['/admin/payments', paymentsModule],
	['/admin/integrations', integrationsModule],
	['/admin/books', booksModule]
] as const;

/** each tab of Settings by its address, with the route module that draws it. */
const SETTINGS = [
	['/admin/settings/supporter-campaigns', supporterCampaignsModule],
	['/admin/settings/mail', mailModule]
] as const;

/** the heading a page with a sidebar entry draws: its h1 hidden, and no trail. */
async function expectSidebarShape(at: string, module: object) {
	const root = await screen({ path: at, at, handle: handleOf(module) });

	expect(headings(root)).toEqual([['the screen', 'ds-sr-only']]);
	expect(root.querySelector('nav[aria-label="Breadcrumb"]')).toBeNull();
}

describe('a page with a sidebar entry', () => {
	it.each(PAGES)('%s draws its h1 hidden and no trail', async (at, module) => {
		expect(DESTINATIONS.find((d) => d.label === currentDestination(at)?.label)?.href).toBe(at);
		await expectSidebarShape(at, module);
	});

	it.each(SETTINGS)(
		'%s, a tab of Settings, draws its h1 hidden and no trail',
		async (at, module) => {
			expect(currentDestination(at)).toEqual({ label: 'Settings' });
			await expectSidebarShape(at, module);
		}
	);

	it('/admin/donors/subscribers, a tab of Donors, draws its h1 hidden and no trail', async () => {
		await expectSidebarShape('/admin/donors/subscribers', subscribersModule);
	});
});

/** the press a browser sends on the section's crumb, and the flush react router does for it. */
async function press(root: HTMLElement): Promise<boolean> {
	const back = root.querySelector('nav[aria-label="Breadcrumb"] a');
	if (!back) throw new Error('the screen drew no crumb to press');
	let claimed = false;
	await act(async () => {
		claimed = !back.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
	});
	return claimed;
}

it('takes the press itself rather than letting the document navigate', async () => {
	// `dispatchEvent` answers false when a listener called `preventDefault`, which is the router
	// claiming the press. a plain anchor leaves it alone and the browser reloads the whole surface.
	expect(await press(await screen(FORM))).toBe(true);
});

it('arrives at the section the crumb names', async () => {
	const root = await screen(FORM);
	await press(root);

	expect(root.textContent).toBe('arrived');
});

it('hydrates a donor page reloaded after it was opened from Subscribers, then names that list', async () => {
	const Stub = createRoutesStub([
		{
			id: 'donor',
			path: '/admin/donors/:id',
			handle: donorHandle,
			loader: () => null,
			Component: () => <ScreenHeading title="Ada Okafor" />
		}
	]);
	const page = (state: unknown) => (
		<Stub
			initialEntries={[{ pathname: '/admin/donors/1', state }]}
			hydrationData={{ loaderData: { donor: { donorName: 'Ada Okafor' } } }}
		/>
	);
	const root = document.createElement('div');
	// the browser keeps a history entry's state over a reload; the server is never sent it.
	root.innerHTML = renderToString(page(null));
	document.body.appendChild(root);
	expect(trail(root).map(({ label }) => label)).toEqual(['Donors', 'Ada Okafor']);

	const recovered: unknown[] = [];
	const hydrated = await act(async () =>
		hydrateRoot(root, page(FROM_SUBSCRIBERS), {
			onRecoverableError: (error) => recovered.push(error)
		})
	);
	onTestFinished(() => {
		act(() => hydrated.unmount());
		root.remove();
	});

	expect(recovered).toEqual([]);
	expect(trail(root).map(({ label }) => label)).toEqual(['Donors', 'Subscribers', 'Ada Okafor']);
});
