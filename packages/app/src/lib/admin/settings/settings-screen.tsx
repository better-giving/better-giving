import { SettingsLayout } from '@better-giving/operator/components/shell/SettingsLayout';
import type { ReactNode } from 'react';
import { href } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import { RouteTabs } from '$lib/admin/route-tabs';

// what every tab of Settings draws alike. Mail (../../../routes/_app.admin.settings_.mail.tsx) is the
// one there is, and a strip of one tab chooses nothing, so none is drawn over it.

const TABS = [{ href: href('/admin/settings/mail'), label: 'Mail' }] as const;

/** the heading, the tabs where there are several, and the panel of the one the screen is `at`. */
export function SettingsScreen({
	at,
	children
}: {
	readonly at: (typeof TABS)[number]['href'];
	readonly children: ReactNode;
}) {
	const panel = <SettingsLayout>{children}</SettingsLayout>;
	return (
		<>
			<ScreenHeading title="Settings" />
			{TABS.length > 1 ? (
				<RouteTabs at={at} label="Which settings" tabs={TABS}>
					{panel}
				</RouteTabs>
			) : (
				panel
			)}
		</>
	);
}
