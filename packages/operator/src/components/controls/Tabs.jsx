import { Tabs as ArkTabs } from '@ark-ui/react/tabs';

/**
 * @import { ReactNode } from 'react'
 */

/* the registry's tab row (`ds-tablist` and `ds-tab`, ../../registry/styles/tabs-css.css) with ark's
   tabs as the machine, as ./Menu.jsx does for menu-css. everything the WAI-ARIA tabs pattern asks
   for is ark's: the `tablist`, `tab` and `tabpanel` roles, `aria-selected` on the chosen tab (which
   is the hook the sheet draws the selected tab by), `aria-controls`, the chosen tab as the one tab
   stop, the arrows moving along the tabs, Home and End. what this adds is the class names. the
   row's look is the sheet's alone: no rule for it is written anywhere else.

   the tab is controlled: a screen that keeps it in its address passes `value` and
   `onValueChange`. a panel not chosen is not drawn (`lazyMount`, `unmountOnExit`), so a screen holds
   one tab's content at a time and a panel's own heading or form ids are never in the page twice.
   the registry's `show_tab` helper is for a row wider than its box and is not used: this row holds
   few tabs that hug their labels. the root is a stack, so the row and the panel stand one step
   apart as any two blocks of a screen do, and so is a panel, for the blocks inside it. */

/**
 * @typedef {object} TabsProps
 * @property {string} value the chosen tab's value.
 * @property {(value: string) => void} onValueChange
 * @property {ReactNode} [children] the `TabList` and a `TabPanel` for each tab.
 */

/** @param {TabsProps} props */
export function Tabs({ value, onValueChange, children }) {
	return (
		<ArkTabs.Root
			className="adm-stack"
			value={value}
			onValueChange={(details) => onValueChange(details.value)}
			lazyMount
			unmountOnExit
		>
			{children}
		</ArkTabs.Root>
	);
}

/**
 * @typedef {object} TabListProps
 * @property {string} label the row's accessible name: what the tabs choose between.
 * @property {ReactNode} [children] the `Tab`s.
 */

/** @param {TabListProps} props */
export function TabList({ label, children }) {
	return (
		<ArkTabs.List className="ds-tablist" aria-label={label}>
			{children}
		</ArkTabs.List>
	);
}

/**
 * @typedef {object} TabProps
 * @property {string} value
 * @property {ReactNode} [children] the tab's label.
 */

/** @param {TabProps} props */
export function Tab({ value, children }) {
	return (
		<ArkTabs.Trigger className="ds-tab" value={value}>
			{children}
		</ArkTabs.Trigger>
	);
}

/**
 * @typedef {object} TabPanelProps
 * @property {string} value the value of the tab this panel answers to.
 * @property {ReactNode} [children]
 */

/** @param {TabPanelProps} props */
export function TabPanel({ value, children }) {
	return (
		<ArkTabs.Content value={value} className="adm-stack">
			{children}
		</ArkTabs.Content>
	);
}
