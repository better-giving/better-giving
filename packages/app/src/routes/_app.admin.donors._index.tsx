import { DataTable } from '@better-giving/operator/components/data/DataTable';
import type { ReactNode } from 'react';
import { href, Link } from 'react-router';
import {
	BreakingEmail,
	DonorsScreen,
	Figure,
	headSort,
	Sparkline,
	VIEW_MORE
} from '$lib/admin/donors/donors-screen';
import { batchesFrom, useLoadMore } from '$lib/admin/load-more';
import { screenTitle } from '$lib/admin/screen-title';
import { CONTACT_SORTS } from '$lib/contacts/sorts';
import { readContactOrder, sortLinks } from '$lib/server/contacts/list-order';
import { listedDonor } from '$lib/server/contacts/listed';
import { listContacts, readDonorSummary, readSubscriberCount } from '$lib/server/contacts/queries';
import { loadFailed } from '$lib/server/db/load-failure';
import { database } from '../context';
import type { Route } from './+types/_app.admin.donors._index';

// the donor list: a read, and only a read. nothing anywhere adds a donor by hand — a donor row is
// written by the gift that names them (`$lib/server/contacts/queries.ts`, reached from the donation
// path).
//
// every address that picks the order is the loader's (`sorts`), which is what lets
// ./_app.admin.donors._index.db.spec.ts assert each: an /admin screen has no browser spec to press one.

/** where the table asks for the donors past the ones drawn. */
const MORE = href('/admin/donors/more');

const TABLE_NAME = 'donors-table';

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle('Donors', matches) }];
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

	return {
		counts: { all: donors.total, subscribers },
		summary: {
			total: donors.total,
			thisMonth: donors.thisMonth,
			lastMonth: donors.points.at(-2) ?? 0,
			running: runningTotal(donors.total, donors.points)
		},
		contacts: file.contacts.map(listedDonor),
		// the cursor past these rows, which ./_app.admin.donors.more.ts reads the next ones after: null
		// where they are the whole file. `under` is the order it is asked under.
		next: file.next,
		under: new URLSearchParams(order).toString(),
		sort: order.sort,
		dir: order.dir,
		sorts: sortLinks(href('/admin/donors'), CONTACT_SORTS, order)
	};
}

export default function Donors({ loaderData }: Route.ComponentProps) {
	const { counts, summary } = loaderData;

	return (
		<DonorsScreen at="all" counts={counts}>
			<div className="adm-donors__cards">
				<Figure
					label="Total donors"
					value={summary.total.toLocaleString('en-US')}
					note={
						summary.thisMonth > 0
							? `${summary.thisMonth.toLocaleString('en-US')} added this month`
							: null
					}
				>
					<Sparkline label="Total donors over the last 12 months" points={summary.running} />
				</Figure>
				<Figure
					label="New donors this month"
					value={summary.thisMonth.toLocaleString('en-US')}
					note={changeOn(summary.thisMonth, summary.lastMonth)}
				/>
			</div>
			<DonorTable loaded={loaderData} />
		</DonorsScreen>
	);
}

type Loaded = Route.ComponentProps['loaderData'];

function DonorTable({ loaded }: { loaded: Loaded }) {
	const { under } = loaded;
	const { rows, more } = useLoadMore({
		rows: loaded.contacts,
		next: loaded.next,
		under,
		read: batchesFrom(MORE, under)
	});

	return (
		<>
			<h2 id={TABLE_NAME} className="ds-sr-only">
				All donors
			</h2>
			{/* nothing wraps the table: a plain element around it would scroll the page sideways instead
			    of the table. */}
			<DataTable
				namedBy={TABLE_NAME}
				more={more}
				moreWords={VIEW_MORE}
				columns={[
					{ key: 'name', label: 'Name', sort: headSort(loaded, 'name') },
					{ key: 'gifts', label: 'Donations', kind: 'count', sort: headSort(loaded, 'gifts') },
					{ key: 'given', label: 'Lifetime total', kind: 'money', sort: headSort(loaded, 'given') },
					{ key: 'actions', label: <span className="ds-sr-only">Actions</span>, actions: true }
				]}
				rows={rows.map((donor) => ({
					id: donor.id,
					cells: {
						name: (
							<>
								<span className="adm-donors__name">{donor.displayName}</span>
								{donor.email && (
									<span className="adm-donor__note">
										<BreakingEmail email={donor.email} />
									</span>
								)}
							</>
						),
						gifts: donor.gifts,
						given: <span className="adm-donors__total">{donor.given}</span>,
						actions: (
							<Link
								to={href('/admin/donors/:id', { id: donor.id })}
								aria-label={
									donor.email
										? `View ${donor.displayName} at ${donor.email}`
										: `View ${donor.displayName}`
								}
							>
								View
							</Link>
						)
					}
				}))}
				empty="No donors yet"
			/>
		</>
	);
}

/** this month against last, or nothing to say where either brought nobody. */
function changeOn(now: number, before: number): ReactNode {
	if (now === 0 || before === 0) return null;
	const percent = Math.round(((now - before) / before) * 100);
	const tone = percent > 0 ? 'up' : percent < 0 ? 'down' : undefined;
	return <span data-tone={tone}>{`${percent >= 0 ? '+' : ''}${percent}% vs last month`}</span>;
}

/** how many donors there were at the end of each month of the run, whose last is `total`. */
function runningTotal(total: number, arrived: readonly number[]): number[] {
	let reached = total - arrived.reduce((sum, month) => sum + month, 0);
	return arrived.map((month) => (reached += month));
}
