import { Button } from '@better-giving/operator/components/controls/Button';
import { PageHeading } from '@better-giving/operator/components/shell/PageHeading';
import '@better-giving/operator/registry/styles/tooltip-css.js';

/*
 * Donations has a sidebar entry, so its h1 is hidden. Add donation and More share one row at
 * every width. on a gift, Send receipt again moves into More below 40rem.
 * Dashboard has a sidebar entry and nothing to act on, so it draws only its hidden h1 (nothing
 * shows). the two gifts are nested pages: the trail ends in the h1, with the status on its first
 * line and the line under the trail, and the long one shows that line holding when the name
 * wraps at 375.
 */
export default function ShellPageHeadingPreview() {
	return (
		<div className="adm-stack">
			<PageHeading
				title="Donations"
				primary={
					<Button as="a" href="/admin/donations/new" variant="primary" mark="plus">
						Add donation
					</Button>
				}
				more={[
					{ label: 'Export CSV', href: '/admin/donations/export/gifts' },
					{
						label: 'Export for QuickBooks Online or Xero',
						href: '/admin/donations/export',
						internal: true
					},
					{ label: 'Public messages', href: '/admin/donations/messages', internal: true }
				]}
			/>
			<PageHeading title="Dashboard" />
			<PageHeading
				title="Maya Reyes, $250.00"
				status={<span className="ds-badge ds-badge-success">Completed</span>}
				description="2026-11-14 · Card"
				crumbs={[
					{ href: '/admin/donations', label: 'Donations' },
					{ href: '/admin/donations/1', label: 'Maya Reyes' }
				]}
				secondary={[{ label: 'Send receipt again', onSelect: () => {} }]}
			/>
			<PageHeading
				title="Margarethe Van Der Aalst-Whitmore, $1,250.00 for the winter coat drive"
				status={<span className="ds-badge ds-badge-warning">Pending</span>}
				description="2026-11-13 · DAF grant"
				crumbs={[
					{ href: '/admin/donations', label: 'Donations' },
					{ href: '/admin/donations/2', label: 'Margarethe Van Der Aalst-Whitmore' }
				]}
			/>
		</div>
	);
}
