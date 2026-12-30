import quickbooksImage from '@better-giving/operator/brand/quickbooks.png';
import zapierImage from '@better-giving/operator/brand/zapier.png';

/**
 * every destination the staff surface has, in the three groups the rail draws them in and in that
 * order: the dashboard and the records of giving, then `Manage`, what the organization is and runs,
 * then `Integrations`, the systems outside that it connects. the groups are the shape `Shell` takes as `groups`; `DESTINATIONS` is the same rows
 * flat, which is what a match against an address walks.
 *
 * a `label` is the word a fundraiser says and a path is the word the domain uses, and the two need
 * not be one: `/admin/donation-page` is Home page. a screen's own title is its row's label, so a
 * page never names its section differently from the rail.
 *
 * bare paths, as every address in this app is: nothing configures a base path.
 *
 * `deployer: true` marks a row drawn for the deployer's session alone: every page behind it
 * answers a member with not-found, and a row leading there would be a way to a refusal.
 *
 * `mark` is the glyph drawn before a label, a name from
 * packages/operator/src/components/status/glyphs.js, or, for a row named after another company's
 * product, that company's image as packages/operator publishes it, `{ src }`.
 */
export const DESTINATION_GROUPS = [
	{
		destinations: [
			// the surface's own address, and the one destination with nothing under it:
			// `currentDestination` below matches it exactly for that reason.
			{ href: '/admin', label: 'Dashboard', mark: 'layout-dashboard' },
			{ href: '/admin/donations', label: 'Donations', mark: 'circle-dollar-sign' },
			// the campaigns supporters start are a tab of this screen
			// (../../routes/_app.admin.campaigns._index.tsx).
			{ href: '/admin/campaigns', label: 'Campaigns', mark: 'megaphone' },
			{ href: '/admin/forms', label: 'Donation forms', mark: 'blocks' },
			// the donors with a recurring gift are a tab of this screen
			// (../../routes/_app.admin.donors.subscribers._index.tsx).
			{ href: '/admin/donors', label: 'Donors', mark: 'heart' },
			{ href: '/admin/assets', label: 'Assets', mark: 'box' },
			// the editor of the deployment's public home page; the page itself is at `/`, outside this
			// surface (../../routes/_app.admin.donation-page.tsx).
			{ href: '/admin/donation-page', label: 'Home page', mark: 'house' }
		]
	},
	{
		heading: 'Manage',
		destinations: [
			{
				href: '/admin/settings/organisation',
				label: 'Organization',
				mark: 'building-2',
				deployer: true
			},
			{ href: '/admin/programs', label: 'Programs', mark: 'list-check' },
			{ href: '/admin/settings', label: 'Settings', mark: 'settings', deployer: true },
			{ href: '/admin/members', label: 'Members', mark: 'users-round' },
			{ href: '/admin/payments', label: 'Payments', mark: 'credit-card', deployer: true },
			{ href: '/admin/books', label: 'Books', mark: 'book-open' }
		]
	},
	{
		heading: 'Integrations',
		destinations: [
			{ href: '/admin/integrations/api', label: 'API', mark: 'key-round', deployer: true },
			{ href: '/admin/integrations/webhooks', label: 'Webhooks', mark: 'webhook', deployer: true },
			{
				href: '/admin/integrations/quickbooks',
				label: 'QuickBooks',
				mark: { src: quickbooksImage },
				deployer: true
			},
			{
				href: '/admin/integrations/zapier',
				label: 'Zapier',
				mark: { src: zapierImage },
				deployer: true
			},
			{
				href: '/admin/integrations/connector',
				label: 'AI',
				mark: 'sparkles',
				deployer: true
			}
		]
	}
] as const;

type Destination = (typeof DESTINATION_GROUPS)[number]['destinations'][number];

export const DESTINATIONS: readonly Destination[] = DESTINATION_GROUPS.flatMap(
	(group): readonly Destination[] => group.destinations
);

/** a group as the rail draws it for one session: the rows that session may open. */
interface DrawnGroup {
	readonly heading?: string;
	readonly destinations: readonly Destination[];
}

/**
 * the rail drawn for a session: every row for the deployer, and none marked `deployer` for a member,
 * nor the heading of a group that leaves empty.
 */
export function destinationGroupsFor(deployer: boolean): readonly DrawnGroup[] {
	if (deployer) return DESTINATION_GROUPS;
	return DESTINATION_GROUPS.map((group) => ({
		...group,
		destinations: group.destinations.filter((destination) => !('deployer' in destination))
	})).filter((group) => group.destinations.length > 0);
}

/** the staff surface's own address, which is the dashboard's and is under no other destination. */
const SURFACE = '/admin';

/** a recurring gift's own page (../../routes/_app.admin.recurring.$id.tsx), opened from its donor. */
const PLAN_PAGES = '/admin/recurring/';

/**
 * the destination a path belongs to, at its own address or a screen under it. `undefined` for a
 * path under none of them.
 *
 * longest matching prefix ending at a segment boundary, so `/admin/forms/$id` marks Donation forms
 * and `/admin/settings/organisation` marks Organization rather than Settings. the dashboard's
 * address is a prefix of every other one, so `SURFACE` is matched exactly.
 */
export function currentDestination(pathname: string): { label: string } | undefined {
	if (pathname.startsWith('/admin/supporter-pages/')) return { label: 'Campaigns' };
	if (pathname.startsWith(PLAN_PAGES)) return { label: 'Donors' };
	let best: Destination | undefined;
	for (const destination of DESTINATIONS) {
		if (!within(pathname, destination.href)) continue;
		if (!best || destination.href.length > best.href.length) best = destination;
	}
	return best && { label: best.label };
}

/** whether `pathname` is `href` or a screen under it, a segment boundary apart. */
function within(pathname: string, href: string): boolean {
	return pathname === href || (href !== SURFACE && pathname.startsWith(`${href}/`));
}
