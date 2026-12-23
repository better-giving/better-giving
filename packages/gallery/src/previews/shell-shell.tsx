import { PageHeading } from '@better-giving/operator/components/shell/PageHeading';
import { Shell, type ShellProps } from '@better-giving/operator/components/shell/Shell';

/*
 * the operator shell on app-shell-css: the sidebar with the organization's name at its head, the
 * destinations in two groups, the account at the foot, the phone's bar and the line under the page.
 *
 * the first specimen stands on Donors, whose page header is a hidden h1 alone; the second on a gift
 * under Donations, so the Donations row is marked and the header's trail names the gift. the
 * phone's bar names the section on both. both run with a navigation in flight, which draws the
 * route-progress line across the top of the page. the toggle at the end of each sidebar's head makes
 * the rail, and a press keeps the choice in this browser, which each specimen reads only as it
 * mounts: the other specimen takes it up on a reload. on the rail, the head holds the toggle alone,
 * and the toggle and every row show their tooltip. below 48rem the sidebar leaves and the menu
 * button opens the same rows in the drawer.
 *
 * neither specimen has a logo, so the head is the name alone.
 */
const groups: ShellProps['groups'] = [
	{
		destinations: [
			{ href: '/admin', label: 'Dashboard', mark: 'layout-dashboard' },
			{ href: '/admin/donations', label: 'Donations', mark: 'circle-dollar-sign' },
			{ href: '/admin/campaigns', label: 'Campaigns', mark: 'megaphone' },
			{ href: '/admin/forms', label: 'Donation forms', mark: 'blocks' },
			{ href: '/admin/donors', label: 'Donors', mark: 'heart' }
		]
	},
	{
		heading: 'Manage',
		destinations: [
			{ href: '/admin/settings/organisation', label: 'Organization', mark: 'building-2' },
			{ href: '/admin/programs', label: 'Programs', mark: 'list-check' },
			{ href: '/admin/settings', label: 'Settings', mark: 'settings' },
			{ href: '/admin/members', label: 'Members', mark: 'users-round' },
			{ href: '/admin/books', label: 'Books', mark: 'book-open' }
		]
	}
];

const common = {
	orgName: 'Greenfield Food Bank',
	groups,
	staff: { name: 'Amara Lindqvist', email: 'amara@greenfieldfoodbank.org' },
	onSignOut: () => {},
	navigating: true,
	footer: (
		<>
			<span>© 2026 Greenfield Food Bank</span>
			<a href="#privacy">Privacy policy</a>
			<a href="#terms">Terms</a>
		</>
	)
} satisfies Partial<ShellProps>;

export default function ShellShellPreview() {
	return (
		<div className="adm-stack">
			<Shell {...common} current={{ label: 'Donors' }}>
				<PageHeading title="Donors" />
			</Shell>
			<Shell {...common} current={{ label: 'Donations' }}>
				<PageHeading
					title="Maya Reyes, $250.00"
					status={<span className="ds-badge ds-badge-success">Completed</span>}
					description="2026-11-14"
					crumbs={[
						{ href: '/admin/donations', label: 'Donations' },
						{ href: '/admin/donations/1', label: 'Maya Reyes' }
					]}
				/>
			</Shell>
		</div>
	);
}
