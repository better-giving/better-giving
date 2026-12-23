import { SettingsLayout } from '@better-giving/operator/components/shell/SettingsLayout';
import type { ReactNode } from 'react';
import { href } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import { RouteTabs } from '$lib/admin/route-tabs';

// what the tabs of Settings draw alike, each the route at its address
// (../../../routes/_app.admin.settings_.*.tsx).

const TABS = [
	{ href: href('/admin/settings/supporter-campaigns'), label: 'Supporter campaigns' },
	{ href: href('/admin/settings/mail'), label: 'Mail' }
] as const;

/** the heading, the tabs and the panel of the one the screen is `at`. */
export function SettingsScreen({
	at,
	children
}: {
	readonly at: (typeof TABS)[number]['href'];
	readonly children: ReactNode;
}) {
	return (
		<>
			<ScreenHeading title="Settings" />
			<RouteTabs at={at} label="Which settings" tabs={TABS} className="adm-settings">
				<SettingsLayout>{children}</SettingsLayout>
			</RouteTabs>
		</>
	);
}
