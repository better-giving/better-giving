import { Tab, TabList, TabPanel, Tabs } from '@better-giving/operator/components/controls/Tabs';
import { useState } from 'react';

/*
 * the tab row: packages/operator/src/components/controls/Tabs.jsx drawn from the registry's tabs-css
 * (packages/operator/src/registry/styles/tabs-css.css). the first specimen is a row of button tabs
 * the way a screen that keeps its tab in state draws it, and the second is the same row of link
 * tabs, each given an `href` so it opens in a new browser tab and copies as an address. the third
 * takes `scroll` in a box too narrow for its tabs: it scrolls sideways, faded on the side with more,
 * and brings a chosen tab into view.
 *
 * the keys are ark's: the arrows, Home and End move the focus along the row, and Enter or Space
 * chooses the focused tab. the panel of a tab not chosen is not drawn.
 */
const TABS = [
	{ value: 'campaigns', label: 'Campaigns' },
	{ value: 'supporters', label: 'Supporter campaigns' }
];

const LONG = [
	{ value: 'supporters', label: 'Supporter campaigns' },
	{ value: 'form', label: 'Donation form' },
	{ value: 'notifications', label: 'Notifications' },
	{ value: 'mail', label: 'Mail' }
];

function ScrollingRow() {
	const [value, setValue] = useState('notifications');
	return (
		<Tabs value={value} onValueChange={setValue}>
			<TabList label="Settings" scroll>
				{LONG.map((tab) => (
					<Tab key={tab.value} value={tab.value}>
						{tab.label}
					</Tab>
				))}
			</TabList>
			{LONG.map((tab) => (
				<TabPanel key={tab.value} value={tab.value}>
					<p>{tab.label} panel</p>
				</TabPanel>
			))}
		</Tabs>
	);
}

function Row({ links }: { links: boolean }) {
	const [value, setValue] = useState('campaigns');
	return (
		<Tabs value={value} onValueChange={setValue}>
			<TabList label={links ? 'Campaign views, as links' : 'Campaign views'}>
				{TABS.map((tab) => (
					<Tab key={tab.value} value={tab.value} href={links ? `#${tab.value}` : undefined}>
						{tab.label}
					</Tab>
				))}
			</TabList>
			{TABS.map((tab) => (
				<TabPanel key={tab.value} value={tab.value}>
					<p>{tab.label} panel</p>
				</TabPanel>
			))}
		</Tabs>
	);
}

export default function ControlsTabsPreview() {
	return (
		<div className="adm-stack">
			<Row links={false} />
			<Row links />
			<div style={{ inlineSize: 'var(--admin-measure-rail)' }}>
				<ScrollingRow />
			</div>
		</div>
	);
}
