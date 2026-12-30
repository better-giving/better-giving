import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { RAIL_COOKIE, railCookie } from '../../rail-preference';
import { ActionMenu } from '../controls/ActionMenu.jsx';
import { Mark } from '../status/Mark.jsx';
import { RouteProgress } from './RouteProgress.jsx';

/**
 * @import { ComponentType, FocusEvent, PointerEvent, ReactNode } from 'react'
 * @import { ActionMenuRun, ShellLinkProps } from '../controls/ActionMenu.jsx'
 * @import { MarkName } from '../status/Mark.jsx'
 */

/**
 * a row's glyph: a name from ../status/glyphs.js, or a company's own image for a destination named
 * after its product, drawn as an `<img>` in the image slot nav-list-css gives a colour mark.
 *
 * @typedef {MarkName | { src: string }} NavMark
 *
 * @typedef {object} NavDestination
 * @property {string} href
 * @property {string} label
 * @property {NavMark | undefined} [mark]
 * @property {{ count: number; label: string } | undefined} [badge] what waits behind the row, drawn
 *   above 0: the count after its label, and on the collapsed rail a dot. `label` is the count in words.
 *
 * a run of rows; a `heading` names it as a `role="group"`. the shape of the app's
 * `DESTINATION_GROUPS`, already filtered to what the session may open.
 *
 * @typedef {object} NavGroup
 * @property {string | undefined} [heading]
 * @property {readonly NavDestination[]} destinations
 *
 * where the reader is: the `label` of the destination whose page, or a page under it, is shown.
 * absent, no row is marked.
 *
 * @typedef {object} ShellCurrent
 * @property {string} label
 * @property {boolean | undefined} [nested] the page shown is one under the destination's own: its
 *   row is marked `aria-current="true"`, and the phone's bar reads `orgName`, since the page's own
 *   crumbs name the destination.
 *
 * the account of a surface whose signed-in person is a visitor rather than staff: their photo, and
 * the menu's rows in place of the staff ones. the organization is no line of theirs, so the row
 * reads their name alone, and the menu's header adds the email alone where that name is in view.
 *
 * @typedef {object} ShellVisitor
 * @property {string | undefined} [photo] the address of their photo; absent, their initials.
 * @property {readonly ActionMenuRun[]} runs
 *
 * @typedef {object} ShellProps
 * @property {string} orgName the head's mark, under the staff name in the account, and the phone
 *   bar's title where `current` is absent.
 * @property {string | undefined} [orgLogo] the organization's logo image, drawn before its name.
 * @property {readonly NavGroup[]} groups
 * @property {ShellCurrent | undefined} [current]
 * @property {{ name: string; email: string }} staff who is signed in.
 * @property {string | undefined} [homeHref] where the head's logo and name lead; absent, they are text.
 * @property {string | undefined} [passwordHref] where this account can change its password, if eligible.
 * @property {(() => void) | undefined} [onSignOut] the staff menu's Log out.
 * @property {ShellVisitor | undefined} [visitor] draws the account as a visitor's.
 * @property {boolean | undefined} [navigating] a navigation is running; draws the route-progress
 *   line across the top of the page.
 * @property {ComponentType<ShellLinkProps> | undefined} [link] what every internal link is drawn
 *   as. this package declares no router, so the surface that has one hands it in; unstated, plain
 *   anchors, which load the whole document.
 * @property {ReactNode} [footer] the line under the page, one element an item: a `<span>` or an
 *   `<a>`. app-shell-css's `ds-shell-footer` lays them out.
 * @property {ReactNode} [children] the page.
 * @property {boolean | undefined} [initialCollapsed] the rail collapsed on the first render, as
 *   `parseRail` read it off the request's cookie (../../rail-preference.ts). unstated, open.
 */

/* the rail preference in this browser's storage: `collapsed` or `expanded`. each toggle writes it
   beside the cookie, and it is read only to seed the cookie where the cookie is absent. */
const RAIL_STORAGE_KEY = 'bg-operator-rail';

/** @param {boolean} collapsed */
function keepRail(collapsed) {
	// biome-ignore lint/suspicious/noDocumentCookie: the cookie store api is async and missing from browsers the dashboard serves; this is one synchronous write.
	document.cookie = railCookie(collapsed);
}

/* app-shell-css's breakpoint, where the menu button and the drawer give way to the sidebar. */
const WIDE = '(width >= 48rem)';

/**
 * @typedef {object} RailTip
 * @property {(at: HTMLElement, label: string) => void} show names `at` in the tip, while the
 *   sidebar is the rail.
 * @property {() => void} hide
 */

/* the rail's tooltip (app-shell-css → `ds-shell-tip`): the hovered or focused control's name, a
   row's or the toggle's, 8px past the rail's edge and centred on the control. one tip serves the
   whole sidebar; the sidebar opened out of the rail drops a tip it was showing. */
/** @param {boolean} rail */
function useRailTip(rail) {
	const box = useRef(/** @type {HTMLDivElement | null} */ (null));
	const [pointed, setPointed] = useState(
		/** @type {{ at: HTMLElement; label: string } | null} */ (null)
	);
	const shown = rail ? pointed : null;

	useLayoutEffect(() => {
		const tip = box.current;
		if (shown === null || tip === null) return;
		const row = shown.at.getBoundingClientRect();
		const edge = shown.at.closest('.ds-shell-sidebar')?.getBoundingClientRect() ?? row;
		const rtl = getComputedStyle(shown.at).direction === 'rtl';
		tip.style.insetBlockStart = `${row.top + row.height / 2 - tip.offsetHeight / 2}px`;
		tip.style.insetInlineStart = `${rtl ? innerWidth - edge.left + 8 : edge.right + 8}px`;
	}, [shown]);

	useEffect(() => {
		if (shown === null) return;
		/** @param {KeyboardEvent} event */
		const hideOnEscape = (event) => {
			if (event.key === 'Escape') setPointed(null);
		};
		document.addEventListener('keydown', hideOnEscape);
		return () => document.removeEventListener('keydown', hideOnEscape);
	}, [shown]);

	/** @type {RailTip} */
	const tip = {
		show(at, label) {
			if (rail) setPointed({ at, label });
		},
		hide: () => setPointed(null)
	};
	return { box, shown, tip };
}

/* the operator shell, drawn with app-shell-css and the sheets it reads: the sidebar (mark,
   rail toggle, destinations, account), the page, and on a phone a bar over it (the menu button and
   the section the reader is in) whose button opens the same destinations in a modal `<dialog>` drawer.
   from 48rem the sheet hides the bar and nothing stands over the page. no script
   ships with the registry item; what its note asks the page to wire is here: the toggle and its
   storage, the drawer, the account menu, the rail's tooltip and the footer's height.

   the first render, on the server and in the browser alike, draws the rail as `initialCollapsed`
   says, which the surface reads from the request's cookie with ../../rail-preference.ts: a first
   client render that differed from the server's would not hydrate, and one changed after mount
   is a visible jump. */
/** @param {ShellProps} props */
export function Shell({
	initialCollapsed = false,
	orgName,
	orgLogo,
	groups,
	current,
	staff,
	homeHref,
	passwordHref,
	onSignOut,
	visitor,
	navigating,
	link,
	footer,
	children
}) {
	const sidebarId = useId();
	const drawerId = useId();
	const mainId = useId();

	const [collapsed, setCollapsed] = useState(initialCollapsed);
	/* a choice in storage with no cookie beside it becomes the cookie for the next page's server
	   render; this page keeps what the server drew, since flipping it now is the jump. */
	useEffect(() => {
		const hasCookie = document.cookie
			.split(';')
			.some((pair) => pair.trim().startsWith(`${RAIL_COOKIE}=`));
		if (hasCookie) return;
		try {
			const stored = localStorage.getItem(RAIL_STORAGE_KEY);
			if (stored !== null) keepRail(stored === 'collapsed');
		} catch {
			// storage refused (a blocked or private window): there is nothing to carry over.
		}
	}, []);
	function toggle() {
		const next = !collapsed;
		keepRail(next);
		try {
			localStorage.setItem(RAIL_STORAGE_KEY, next ? 'collapsed' : 'expanded');
		} catch {
			// storage refused: the cookie still carries the choice.
		}
		setCollapsed(next);
	}
	const toggleLabel = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
	const railTip = useRailTip(collapsed);

	const main = useRef(/** @type {HTMLElement | null} */ (null));
	const drawer = useRef(/** @type {HTMLDialogElement | null} */ (null));
	const menuButton = useRef(/** @type {HTMLButtonElement | null} */ (null));
	const closeButton = useRef(/** @type {HTMLButtonElement | null} */ (null));
	const [drawerOpen, setDrawerOpen] = useState(false);

	function openDrawer() {
		drawer.current?.showModal();
		setDrawerOpen(true);
		// the close button is where focus lands as the drawer opens (app-shell-css's `autofocus`,
		// which react does not render as the attribute).
		closeButton.current?.focus();
	}
	function closeDrawer() {
		drawer.current?.close();
	}
	/* every way the drawer shuts — Escape, which the browser turns into `close`, the close button,
	   the scrim, a link chosen, the window widening — arrives here as the dialog's `close`. */
	function drawerClosed() {
		setDrawerOpen(false);
		menuButton.current?.focus();
	}

	/* a drawer left open as the window widens past the breakpoint would hold the keyboard in
	   something the sidebar now stands in for. */
	useEffect(() => {
		if (!drawerOpen) return;
		const wide = matchMedia(WIDE);
		const widened = () => {
			if (wide.matches) drawer.current?.close();
		};
		wide.addEventListener('change', widened);
		return () => wide.removeEventListener('change', widened);
	}, [drawerOpen]);

	const shell = useRef(/** @type {HTMLDivElement | null} */ (null));
	const foot = useRef(/** @type {HTMLElement | null} */ (null));
	const footed = footer !== undefined && footer !== null;
	/* the footer wraps on a narrow page, and app-shell-css's `--ds-view-h` counts what it measures. */
	useEffect(() => {
		const line = foot.current;
		if (!footed || line === null) return;
		const measured = new ResizeObserver(() =>
			shell.current?.style.setProperty('--ds-footer-h', `${line.offsetHeight}px`)
		);
		measured.observe(line);
		return () => measured.disconnect();
	}, [footed]);

	/** @param {boolean} rail */
	const account = (rail) => (
		<Account
			orgName={orgName}
			staff={staff}
			passwordHref={passwordHref}
			link={link}
			onSignOut={onSignOut}
			visitor={visitor}
			rail={rail}
		/>
	);

	const Home = link ?? 'a';
	const org = (
		<>
			{orgLogo ? <img className="adm-logo" src={orgLogo} alt="" width={20} height={20} /> : null}
			<span className="adm-shell-org__name">{orgName}</span>
		</>
	);
	const mark = (
		<div className="ds-shell-mark">
			{homeHref === undefined ? (
				<span className="adm-shell-org">{org}</span>
			) : (
				<Home className="adm-shell-org" href={homeHref}>
					{org}
				</Home>
			)}
		</div>
	);

	return (
		<div ref={shell} className="ds-shell" data-collapsed={collapsed ? '' : undefined}>
			{/* the first stop. it points at the page's id, so it works before the script arrives;
			    once it has, the press moves focus itself and leaves the address alone, since a
			    fragment on the address is a history entry Back would land on. */}
			<a
				className="ds-site-nav-skip"
				href={`#${mainId}`}
				onClick={(event) => {
					event.preventDefault();
					main.current?.focus();
				}}
			>
				Skip to content
			</a>
			<aside className="ds-shell-sidebar" id={sidebarId}>
				<div className="ds-shell-head">
					{mark}
					<button
						type="button"
						className="ds-icon-bare ds-shell-toggle"
						aria-label={toggleLabel}
						aria-expanded={!collapsed}
						aria-controls={sidebarId}
						onClick={() => {
							railTip.tip.hide();
							toggle();
						}}
						onPointerOver={(event) => railTip.tip.show(event.currentTarget, toggleLabel)}
						onPointerLeave={railTip.tip.hide}
						onFocus={(event) => railTip.tip.show(event.currentTarget, toggleLabel)}
						onBlur={railTip.tip.hide}
					>
						<Mark name="panel-left" />
					</button>
				</div>
				<Nav groups={groups} current={current} link={link} tip={railTip.tip} />
				{account(collapsed)}
				{/* the controls already carry their names, so the tip is out of the tree. it stands at
				    the end of the sidebar, `position: fixed`, where nothing clips it. */}
				<div
					ref={railTip.box}
					className="ds-shell-tip"
					aria-hidden="true"
					hidden={railTip.shown === null}
				>
					{railTip.shown?.label}
				</div>
			</aside>
			<header className="ds-shell-bar">
				<button
					ref={menuButton}
					type="button"
					className="ds-btn ds-btn-ghost ds-btn-icon"
					aria-label="Menu"
					aria-expanded={drawerOpen}
					aria-controls={drawerId}
					onClick={openDrawer}
				>
					<Mark name="menu" />
				</button>
				<p className="ds-shell-bar-title">
					{current === undefined || current.nested ? orgName : current.label}
				</p>
			</header>
			<main ref={main} className="ds-shell-main" id={mainId} tabIndex={-1}>
				{navigating === undefined ? null : <RouteProgress busy={navigating} />}
				{children}
			</main>
			{footed ? (
				<footer ref={foot} className="ds-shell-footer adm-shell-foot">
					{footer}
				</footer>
			) : null}
			{/* the scrim is the dialog's own `::backdrop`, so it sits behind the drawer. a press on it
			    is a click whose target is the dialog itself. */}
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: the scrim is a pointer's way out; the
			    keyboard's is Escape, which the browser answers on a modal dialog. */}
			<dialog
				ref={drawer}
				className="ds-shell-drawer"
				id={drawerId}
				aria-label="Menu"
				onClose={drawerClosed}
				onClick={(event) => {
					if (event.target === event.currentTarget) closeDrawer();
				}}
				onClickCapture={(event) => {
					// any link in it closes it as it is followed (app-shell-css's note). heard in capture, so no handler inside that stops the
					// click keeps it open; a click that opens a new tab leaves the page, and the
					// drawer, where they are.
					if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
					if (/** @type {HTMLElement} */ (event.target).closest('a[href]')) closeDrawer();
				}}
			>
				<div className="ds-shell-head">
					{mark}
					<button
						ref={closeButton}
						type="button"
						className="ds-icon-bare"
						aria-label="Close menu"
						onClick={closeDrawer}
					>
						<Mark name="x" />
					</button>
				</div>
				<Nav groups={groups} current={current} link={link} />
				{account(false)}
			</dialog>
		</div>
	);
}

/**
 * @typedef {object} NavProps
 * @property {readonly NavGroup[]} groups
 * @property {ShellCurrent | undefined} current
 * @property {ComponentType<ShellLinkProps> | undefined} link
 * @property {RailTip | undefined} [tip] the shell's tooltip, handed to the sidebar's copy alone.
 *   the drawer's never becomes a rail.
 */

/** @param {NavProps} props */
function Nav({ groups, current, link, tip }) {
	/* a row names itself in the rail's tip. */
	/** @param {PointerEvent<HTMLElement> | FocusEvent<HTMLElement>} event */
	function point(event) {
		const at = /** @type {HTMLElement} */ (event.target).closest('a.ds-nav-link');
		if (at instanceof HTMLElement)
			tip?.show(at, at.querySelector('.ds-nav-label > span')?.textContent ?? '');
		else tip?.hide();
	}

	return (
		<nav
			className="ds-nav-list ds-shell-nav"
			aria-label="Sidebar"
			onPointerOver={tip ? point : undefined}
			onPointerLeave={tip?.hide}
			onFocus={tip ? point : undefined}
			onBlur={tip?.hide}
		>
			{groups.map((group, at) => (
				<Group key={group.heading ?? at} group={group} current={current} link={link} />
			))}
		</nav>
	);
}

/**
 * @param {{
 *   group: NavGroup;
 *   current: ShellCurrent | undefined;
 *   link: ComponentType<ShellLinkProps> | undefined;
 * }} props
 */
function Group({ group, current, link }) {
	const headingId = useId();
	const rows = group.destinations.map((destination) => (
		<li key={destination.label}>
			<NavLink
				link={link}
				destination={destination}
				current={
					current?.label !== destination.label ? undefined : current.nested ? 'true' : 'page'
				}
			/>
		</li>
	));
	if (group.heading === undefined) return <ul className="ds-nav-group">{rows}</ul>;
	return (
		/* biome-ignore lint/a11y/useSemanticElements: a `<fieldset>` groups a form's controls, and
		   these are links; nav-list-css names the group with `role="group"`. */
		<div className="ds-nav-group" role="group" aria-labelledby={headingId}>
			<h2 className="ds-nav-title" id={headingId}>
				{group.heading}
			</h2>
			<ul>{rows}</ul>
		</div>
	);
}

/* a row: its glyph first, then the label in a `ds-lead-row`, as nav-list-css's contract has it. */
/**
 * @param {{
 *   link: ComponentType<ShellLinkProps> | undefined;
 *   destination: NavDestination;
 *   current: 'page' | 'true' | undefined;
 * }} props
 */
function NavLink({ link, destination, current }) {
	const Link = link ?? 'a';
	const badge = destination.badge?.count ? destination.badge : undefined;
	return (
		<Link className="ds-nav-link" href={destination.href} aria-current={current}>
			<Glyph mark={destination.mark} />
			<span className="ds-nav-label ds-lead-row">
				<span>{destination.label}</span>
				{badge && (
					<span className="ds-lead-1lh">
						<span role="img" className="ds-badge" aria-label={badge.label}>
							{badge.count}
						</span>
					</span>
				)}
			</span>
			{badge && <span className="ds-nav-dot" aria-hidden="true" />}
		</Link>
	);
}

/** @param {{ mark: NavMark | undefined }} props */
function Glyph({ mark }) {
	if (mark === undefined) return null;
	if (typeof mark === 'string') return <Mark name={mark} />;
	return <img className="adm-mark adm-nav-image" src={mark.src} alt="" />;
}

/**
 * @typedef {Pick<ShellProps, 'orgName' | 'staff' | 'passwordHref' | 'link' | 'onSignOut' | 'visitor'>
 *   & { rail: boolean }} AccountProps
 */

/* the sidebar's foot: who is signed in, opening the account menu above it, starts aligned. */
/** @param {AccountProps} props */
function Account({ orgName, staff, passwordHref, link, onSignOut, visitor, rail }) {
	return (
		<div className="ds-shell-account">
			<ActionMenu
				placement="above-start"
				header={
					visitor === undefined || rail
						? { title: staff.name, meta: staff.email }
						: { meta: staff.email }
				}
				link={link}
				runs={
					visitor?.runs ?? [
						passwordHref
							? [
									{
										label: 'Change your password',
										mark: 'key-round',
										href: passwordHref,
										internal: true
									}
								]
							: [],
						onSignOut ? [{ label: 'Log out', mark: 'log-out', onSelect: onSignOut }] : []
					]
				}
				trigger={
					<button type="button" className="ds-shell-account-btn">
						<span className="ds-avatar" aria-hidden="true">
							<span aria-hidden="true">{initials(staff.name)}</span>
							{visitor?.photo ? <img className="ds-avatar-img" src={visitor.photo} alt="" /> : null}
						</span>
						<span className="ds-shell-account-text">
							<span className="ds-shell-account-name">{staff.name}</span>
							{visitor === undefined ? (
								<span className="ds-shell-account-org">{orgName}</span>
							) : null}
						</span>
						<Mark name="chevrons-up-down" />
					</button>
				}
			/>
		</div>
	);
}

/** the first letters of a name's first two words, which the avatar draws uppercase. */
export function initials(/** @type {string} */ name) {
	return name
		.trim()
		.split(/\s+/)
		.slice(0, 2)
		.map((word) => word.charAt(0))
		.join('');
}
