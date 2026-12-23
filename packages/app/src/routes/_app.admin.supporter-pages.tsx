import { href, redirect } from 'react-router';

// Supporter campaigns is a tab of the Campaigns screen and no screen of its own
// (./_app.admin.campaigns._index.tsx), so this address leads there. a supporter's page raises
// money the way a campaign does, and the rail has the one row, Campaigns ($lib/admin/destinations.ts).
// the staff preview of one supporter's page stays at its own address
// (./admin.supporter-pages.$id.preview.tsx).

export function loader() {
	throw redirect(href('/admin/campaigns') + '?tab=supporters');
}
