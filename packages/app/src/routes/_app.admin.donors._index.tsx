import { Tab, TabList, TabPanel, Tabs } from '@better-giving/operator/components/controls/Tabs';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { type ReactNode, useId } from 'react';
import { href, Link, useNavigate } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import { batchesFrom, useLoadMore } from '$lib/admin/load-more';
import { screenTitle } from '$lib/admin/screen-title';
import {
	CONTACT_SORTS,
	type ContactSort,
	type ContactView,
	type SortDir
} from '$lib/contacts/sorts';
import { readContactOrder } from '$lib/server/contacts/list-order';
import { listedDonor } from '$lib/server/contacts/listed';
import { listContacts, readDonorSummary, readSubscriberCount } from '$lib/server/contacts/queries';
import { loadFailed } from '$lib/server/db/load-failure';
import { database } from '../context';
import type { Route } from './+types/_app.admin.donors._index';

// the donor list: a read, and only a read. nothing anywhere adds a donor by hand — a donor row is
// written by the gift that names them (`$lib/server/contacts/queries.ts`, reached from the donation
// path).
//
// every address that picks the view or the order is the loader's (`viewLinks`, `sorts`), which is what
// lets ./_app.admin.donors._index.db.spec.ts assert each: an /admin screen has no browser spec to
// press one.

/** where the table asks for the donors past the ones drawn. */
const MORE = href('/admin/donors/more');

const OVER = { asc: 'desc', desc: 'asc' } as const;

/** `/admin/donors` is the whole file's one address, so the all view is spelled by its absence. */
function viewParam(view: ContactView): string {
	return view === 'all' ? '' : `&view=${view}`;
}

const TABLE_NAME = 'donors-table';

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Donors';

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, url }: Route.LoaderArgs) {
	const order = readContactOrder(url.searchParams);

	// three reads and one failure: a tab counting nobody over a table of rows is a figure an operator
	// would act on, so the screen is drawn from all three or from none.
	let file: Awaited<ReturnType<typeof listContacts>>;
	let donors: Awaited<ReturnType<typeof readDonorSummary>>;
	let subscribers: number;
	try {
		[file, donors, subscribers] = await Promise.all([
			listContacts(context.get(database), order),
			readDonorSummary(context.get(database), new Date()),
			readSubscriberCount(context.get(database))
		]);
	} catch (e) {
		console.error('loading the donor screen failed:', e);
		loadFailed('The donor list');
	}

	const screen = href('/admin/donors');
	const ordered = (sort: ContactSort, dir: SortDir) =>
		`${screen}?sort=${sort}&dir=${dir}${viewParam(order.view)}`;

	return {
		summary: {
			total: donors.total,
			thisMonth: donors.thisMonth,
			lastMonth: donors.points.at(-2) ?? 0,
			running: runningTotal(donors.total, donors.points)
		},
		contacts: file.contacts.map(listedDonor),
		// the cursor past these rows, which ./_app.admin.donors.more.ts reads the next ones after: null
		// where they are the whole view. `under` is the order it is asked under.
		next: file.next,
		under: new URLSearchParams(order).toString(),
		sort: order.sort,
		dir: order.dir,
		view: order.view,
		views: { all: donors.total, recurring: subscribers } satisfies Record<ContactView, number>,
		viewLinks: {
			all: screen,
			recurring: `${screen}?view=recurring`
		} satisfies Record<ContactView, string>,
		// the sorted column turns over, and any other starts at its highest.
		sorts: Object.fromEntries(
			CONTACT_SORTS.map((key) => [key, ordered(key, key === order.sort ? OVER[order.dir] : 'desc')])
		) as Record<ContactSort, string>
	};
}

export default function Donors({ loaderData }: Route.ComponentProps) {
	const { summary, view, views, viewLinks } = loaderData;
	const navigate = useNavigate();

	return (
		<Column wide>
			<ScreenHeading title={SCREEN_TITLE} />
			<div className="adm-stack adm-donors">
				<Tabs
					value={view}
					onValueChange={(to) => {
						const address = to === 'recurring' ? viewLinks.recurring : viewLinks.all;
						navigate(address, { preventScrollReset: true });
					}}
				>
					<TabList label="Which donors">
						<Tab value="all" href={viewLinks.all}>
							All donors {views.all.toLocaleString('en-US')}
						</Tab>
						<Tab value="recurring" href={viewLinks.recurring}>
							Subscribers {views.recurring.toLocaleString('en-US')}
						</Tab>
					</TabList>
					<TabPanel value="all">
						<div className="adm-donors__cards">
							<Figure
								label="Total donors"
								value={summary.total}
								note={
									summary.thisMonth > 0
										? { text: `${summary.thisMonth.toLocaleString('en-US')} added this month` }
										: null
								}
							>
								<RunningTotal points={summary.running} />
							</Figure>
							<Figure
								label="New donors this month"
								value={summary.thisMonth}
								note={changeOn(summary.thisMonth, summary.lastMonth)}
							/>
						</div>
						<DonorTable loaded={loaderData} name="All donors" empty="No donors yet" />
					</TabPanel>
					<TabPanel value="recurring">
						<DonorTable loaded={loaderData} name="Subscribers" empty="No subscribers yet" />
					</TabPanel>
				</Tabs>
			</div>
		</Column>
	);
}

type Loaded = Route.ComponentProps['loaderData'];

function DonorTable({ loaded, name, empty }: { loaded: Loaded; name: string; empty: string }) {
	const { sort, dir, sorts, under } = loaded;
	const { rows, more } = useLoadMore({
		rows: loaded.contacts,
		next: loaded.next,
		under,
		read: batchesFrom(MORE, under)
	});

	/** where a press on this head goes, and which way the file runs where it is sorted by it. */
	function pressed(key: ContactSort) {
		return {
			href: sorts[key],
			dir: key !== sort ? null : dir === 'asc' ? ('ascending' as const) : ('descending' as const)
		};
	}

	return (
		<>
			<h2 id={TABLE_NAME} className="ds-sr-only">
				{name}
			</h2>
			{/* nothing wraps the table: a plain element around it would scroll the page sideways instead
			    of the table. */}
			<DataTable
				namedBy={TABLE_NAME}
				more={more}
				columns={[
					{ key: 'name', label: 'Name', sort: pressed('name') },
					{ key: 'gifts', label: 'Donations', kind: 'count', sort: pressed('gifts') },
					{ key: 'given', label: 'Lifetime total', kind: 'money', sort: pressed('given') }
				]}
				rows={rows.map((donor) => ({
					id: donor.id,
					cells: {
						name: (
							<>
								<Link className="adm-donors__name" to={href('/admin/donors/:id', { id: donor.id })}>
									{donor.displayName}
								</Link>
								{donor.email && <span className="adm-donor__note">{donor.email}</span>}
							</>
						),
						gifts: donor.gifts,
						given: <span className="adm-donors__total">{donor.given}</span>
					}
				}))}
				empty={empty}
			/>
		</>
	);
}

type Note = { readonly text: string; readonly tone?: 'up' | 'down' | undefined };

function Figure({
	label,
	value,
	note,
	children
}: {
	label: string;
	value: number;
	note: Note | null;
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
					<p className="ds-trend-figure">{value.toLocaleString('en-US')}</p>
					{note === null ? null : (
						<p className="adm-donor__note" data-tone={note.tone}>
							{note.text}
						</p>
					)}
				</div>
				{children}
			</div>
		</div>
	);
}

/** this month against last, or nothing to say where either brought nobody. */
function changeOn(now: number, before: number): Note | null {
	if (now === 0 || before === 0) return null;
	const percent = Math.round(((now - before) / before) * 100);
	return {
		text: `${percent >= 0 ? '+' : ''}${percent}% vs last month`,
		tone: percent > 0 ? 'up' : percent < 0 ? 'down' : undefined
	};
}

/** how many donors there were at the end of each month of the run, whose last is `total`. */
function runningTotal(total: number, arrived: readonly number[]): number[] {
	let reached = total - arrived.reduce((sum, month) => sum + month, 0);
	return arrived.map((month) => (reached += month));
}

/** sparkline-css, on the box and the scale its usage note gives, with this month's step as the recent line. */
function RunningTotal({ points }: { points: readonly number[] }) {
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
			aria-label="Total donors over the last 12 months"
		>
			<polyline className="ds-spark-before" points={drawn.slice(0, -1).join(' ')} />
			<polyline className="ds-spark-recent" points={drawn.slice(-2).join(' ')} />
		</svg>
	);
}
