import { Tabs as ArkTabs, useTabsContext } from '@ark-ui/react/tabs';
import { useEffect, useRef } from 'react';

/**
 * @import { KeyboardEvent, MouseEvent, ReactNode } from 'react'
 */

/* the registry's tab row (`ds-tablist` and `ds-tab`, ../../registry/styles/tabs-css.css) with ark's
   tabs as the machine, as ./Menu.jsx does for menu-css. everything the WAI-ARIA tabs pattern asks
   for is ark's: the `tablist`, `tab` and `tabpanel` roles, `aria-selected` on the chosen tab (which
   is the hook the sheet draws the selected tab by), `aria-controls`, the chosen tab as the one tab
   stop, the arrows moving along the tabs, Home and End. what this adds is the class names and a
   link tab's follow, below. the row's look is the sheet's alone: no rule for it is written anywhere else.

   activation is manual: the arrows, Home and End move the focus only, and Enter, Space or a press
   chooses the focused tab. a screen that keeps its tab in its address reads the server on every
   choice, so a choice per arrow press would run a read per key while the row still showed the old
   tab as selected.

   a tab given `href` is a link (the sheet takes `a` or `button`), so it opens in a new browser tab,
   copies as an address and works before hydration. once hydrated, a plain press on it chooses it
   through `onValueChange` and the browser's own follow is cancelled, so it is one navigation; the
   new-tab press, which ark leaves unchosen, is the browser's. ark's `navigate`, which clicks the
   chosen link whenever `value` changes, is off: a controlled `value` changes after the screen
   has already navigated, back and forward included, and that click would navigate again.

   the tab is controlled: a screen that keeps it in its address passes `value` and
   `onValueChange`. a panel not chosen is not drawn (`lazyMount`, `unmountOnExit`), so a screen holds
   one tab's content at a time and a panel's own heading or form ids are never in the page twice.
   the root is a stack, so the row and the panel stand one step apart as any two blocks of a screen
   do, and so is a panel, for the blocks inside it.

   a row whose tabs may not fit a phone takes `scroll`: the sheet's `ds-tabs-scroll` holds it, and
   `showTab` below is the usage note's `show_tab`. */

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
			activationMode="manual"
			navigate={null}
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
 * @property {boolean} [scroll] the row scrolls sideways in its own box where its tabs don't fit.
 * @property {ReactNode} [children] the `Tab`s.
 */

/** @param {TabListProps} props */
export function TabList({ label, scroll = false, children }) {
	const list = (
		<ArkTabs.List className="ds-tablist" aria-label={label} onClick={keepLinkInPlace}>
			{children}
		</ArkTabs.List>
	);
	return scroll ? <ScrollingRow>{list}</ScrollingRow> : list;
}

/** @param {{ children: ReactNode }} props */
function ScrollingRow({ children }) {
	const row = useRef(/** @type {HTMLDivElement | null} */ (null));
	const { value } = useTabsContext();
	const shown = useRef(value);

	useEffect(() => {
		let live = true;
		const center = () => {
			if (live && row.current) showTab(row.current, 'center');
		};
		center();
		// the tabs widen when their face lands.
		document.fonts?.ready.then(center);
		return () => {
			live = false;
		};
	}, []);

	useEffect(() => {
		if (shown.current === value) return;
		shown.current = value;
		if (row.current) showTab(row.current, 'nearest');
	}, [value]);

	return (
		<div ref={row} className="ds-tabs-scroll">
			{children}
		</div>
	);
}

/* scrolls the row and nothing else, where `scrollIntoView` would scroll the page as well. */
/**
 * @param {HTMLElement} row
 * @param {'center' | 'nearest'} how
 */
function showTab(row, how) {
	const tab = row.querySelector('[role="tab"][aria-selected="true"]');
	if (tab === null || row.scrollWidth <= row.clientWidth) return;
	const at = tab.getBoundingClientRect();
	const start = row.getBoundingClientRect().left + row.clientLeft;
	const end = start + row.clientWidth;
	let delta = 0;
	if (how === 'center') {
		delta = (at.left + at.right) / 2 - (start + end) / 2;
	} else {
		// the row's scroll padding is the fade's width.
		const { scrollPaddingLeft, scrollPaddingRight } = getComputedStyle(row);
		const clearStart = start + (Number.parseFloat(scrollPaddingLeft) || 0);
		const clearEnd = end - (Number.parseFloat(scrollPaddingRight) || 0);
		if (at.left < clearStart) delta = at.left - clearStart;
		else if (at.right > clearEnd) delta = at.right - clearEnd;
	}
	if (delta === 0) return;
	row.scrollTo({
		left: row.scrollLeft + delta,
		behavior: how === 'center' ? 'instant' : 'auto'
	});
}

/* bubbles here after the tab's own click handler, which is ark's and returns early on a cancelled
   event, so cancelling the follow on the tab itself would also cancel the choice. the press left to
   the browser is the one zag's `isOpeningInNewTab` (@zag-js/dom-query) leaves unchosen: meta on a
   mac, ctrl elsewhere. */
/** @param {MouseEvent<HTMLDivElement>} event */
function keepLinkInPlace(event) {
	const opensElsewhere = /^Mac/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
	if (event.defaultPrevented || event.button !== 0 || opensElsewhere) return;
	if (event.target instanceof Element && event.target.closest('a[role="tab"]'))
		event.preventDefault();
}

/* a browser activates a link on Enter only; the tabs pattern activates a tab on Space as well */
/** @param {KeyboardEvent<HTMLAnchorElement>} event */
function clickOnSpace(event) {
	if (event.key !== ' ') return;
	event.preventDefault();
	event.currentTarget.click();
}

/**
 * @typedef {object} TabProps
 * @property {string} value
 * @property {string | undefined} [href] the address that shows this tab. given, the tab is a
 *   link to it; absent, a button.
 * @property {ReactNode} [children] the tab's label.
 */

/** @param {TabProps} props */
export function Tab({ value, href, children }) {
	if (href === undefined) {
		return (
			<ArkTabs.Trigger className="ds-tab" value={value}>
				{children}
			</ArkTabs.Trigger>
		);
	}
	return (
		<ArkTabs.Trigger value={value} asChild>
			<a className="ds-tab" href={href} onKeyDown={clickOnSpace}>
				{children}
			</a>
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
