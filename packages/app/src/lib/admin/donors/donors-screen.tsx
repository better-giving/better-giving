import { Tab, TabList, TabPanel, Tabs } from '@better-giving/operator/components/controls/Tabs';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { href, useLocation, useNavigate } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import type { SortDir } from '$lib/contacts/sorts';

// what the two lists under Donors draw alike: every donor (routes/_app.admin.donors._index.tsx) and
// the subscribers (routes/_app.admin.donors.subscribers._index.tsx).

const TABS = {
	all: href('/admin/donors'),
	subscribers: href('/admin/donors/subscribers')
} as const;

type Tabbed = keyof typeof TABS;

/** the state a press on a tab navigates with. */
const FROM_TAB = 'tab';

/** the heading, the tabs and the panel of the one the screen is `at`. */
export function DonorsScreen({
	at,
	counts,
	children
}: {
	at: Tabbed;
	counts: Record<Tabbed, number>;
	children: ReactNode;
}) {
	const navigate = useNavigate();
	const pressed = useLocation().state === FROM_TAB;
	const screen = useRef<HTMLDivElement>(null);
	// each tab is a route of its own, so the tab that was pressed leaves the page with its focus.
	useEffect(() => {
		if (!pressed) return;
		screen.current
			?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
			?.focus({ preventScroll: true });
	}, [pressed]);

	return (
		<Column wide>
			<ScreenHeading title="Donors" />
			<div
				ref={screen}
				className={at === 'all' ? 'adm-stack adm-donors adm-donors--fit' : 'adm-stack adm-donors'}
			>
				<Tabs
					value={at}
					onValueChange={(to) =>
						navigate(to === 'subscribers' ? TABS.subscribers : TABS.all, {
							preventScrollReset: true,
							state: FROM_TAB
						})
					}
				>
					<TabList label="Which donors">
						<Tab value="all" href={TABS.all}>
							All donors {counts.all.toLocaleString('en-US')}
						</Tab>
						<Tab value="subscribers" href={TABS.subscribers}>
							Subscribers {counts.subscribers.toLocaleString('en-US')}
						</Tab>
					</TabList>
					<TabPanel value={at}>{children}</TabPanel>
				</Tabs>
			</div>
		</Column>
	);
}

/** what the table's last row reads. */
export const VIEW_MORE = { idle: 'View More', loading: 'Loading...' };

/** what `DataTable` takes for a head that sorts, from what the loader hands a screen of its order. */
export function headSort<Sort extends string>(
	{ sort, dir, sorts }: { sort: Sort; dir: SortDir; sorts: Record<Sort, string> },
	key: Sort
) {
	return {
		href: sorts[key],
		dir: key !== sort ? null : dir === 'asc' ? ('ascending' as const) : ('descending' as const)
	};
}

/** a card over the table: a figure, its note, and the chart handed as `children`. */
export function Figure({
	label,
	value,
	note,
	children
}: {
	label: string;
	value: string;
	/** a part with `data-tone` takes the ink of a rise or a fall. */
	note: ReactNode;
	children?: ReactNode;
}) {
	const id = useId();
	return (
		<div className="ds-card">
			<div className="ds-card-body adm-donors__card">
				{/* biome-ignore lint/a11y/useSemanticElements: the figure and its note are named by the label; a fieldset draws its own edge and legend. */}
				<div className="ds-trend adm-donors__trend" role="group" aria-labelledby={id}>
					<p className="ds-trend-label adm-donors__label" id={id}>
						{label}
					</p>
					<p className="ds-trend-figure">{value}</p>
					{note === null ? null : <p className="adm-donor__note">{note}</p>}
				</div>
				{children}
			</div>
		</div>
	);
}

/** sparkline-css, on the box and the scale its usage note gives, with this month's step as the recent line. */
export function Sparkline({ label, points }: { label: string; points: readonly number[] }) {
	const top = Math.max(...points, 1);
	const drawn = points.map((point, index) => {
		const x = (index / (points.length - 1)) * 140;
		const y = 30 - (point / top) * 28;
		return `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`;
	});
	return (
		<svg
			className="ds-sparkline adm-donors__line"
			viewBox="0 0 140 32"
			preserveAspectRatio="none"
			role="img"
			aria-label={label}
		>
			<polyline className="ds-spark-before" points={drawn.slice(0, -1).join(' ')} />
			<polyline className="ds-spark-recent" points={drawn.slice(-2).join(' ')} />
		</svg>
	);
}
