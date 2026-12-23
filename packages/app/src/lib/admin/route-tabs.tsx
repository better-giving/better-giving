import { Tab, TabList, TabPanel, Tabs } from '@better-giving/operator/components/controls/Tabs';
import { type ReactNode, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';

/** the state a press on a tab navigates with. */
const FROM_TAB = 'tab';

/** one tab: the address of the route that draws its panel, and its words. */
export interface RouteTab {
	readonly href: string;
	readonly label: string;
}

/** one screen's tabs, each a route of its own, over the panel of the one the reader is `at`. */
export function RouteTabs({
	at,
	label,
	tabs,
	className,
	children
}: {
	readonly at: string;
	/** what the strip is read as. */
	readonly label: string;
	readonly tabs: readonly RouteTab[];
	readonly className?: string;
	readonly children: ReactNode;
}) {
	const navigate = useNavigate();
	const pressed = useLocation().state === FROM_TAB;
	const screen = useRef<HTMLDivElement>(null);
	// the tab that was pressed leaves the page with its focus, the next route drawing a strip anew.
	useEffect(() => {
		if (!pressed) return;
		screen.current
			?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
			?.focus({ preventScroll: true });
	}, [pressed]);

	return (
		<div ref={screen} className={['adm-stack', className].filter(Boolean).join(' ')}>
			<Tabs
				value={at}
				onValueChange={(to) => navigate(to, { preventScrollReset: true, state: FROM_TAB })}
			>
				<TabList label={label} scroll>
					{tabs.map((tab) => (
						<Tab key={tab.href} value={tab.href} href={tab.href}>
							{tab.label}
						</Tab>
					))}
				</TabList>
				<TabPanel value={at}>{children}</TabPanel>
			</Tabs>
		</div>
	);
}
