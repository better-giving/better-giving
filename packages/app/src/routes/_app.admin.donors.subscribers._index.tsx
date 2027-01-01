import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { Fragment, type ReactNode } from 'react';
import { href, Link } from 'react-router';
import {
	DonorsScreen,
	Figure,
	headSort,
	Sparkline,
	VIEW_MORE
} from '$lib/admin/donors/donors-screen';
import { FROM_SUBSCRIBERS } from '$lib/admin/donors/opened-from';
import { batchesFrom, useLoadMore } from '$lib/admin/load-more';
import { screenTitle } from '$lib/admin/screen-title';
import { useTips } from '$lib/use-tips';
import { SUBSCRIBER_SORTS } from '$lib/contacts/sorts';
import { formatMinorBrief, formatMinorWhole } from '$lib/donations/money';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { RECURRING_STATUS_LABELS } from '$lib/recurring/statuses';
import { readSubscriberOrder, sortLinks } from '$lib/server/contacts/list-order';
import { listedSubscriber } from '$lib/server/contacts/listed';
import { readDonorSummary } from '$lib/server/contacts/queries';
import { readSubscribers } from '$lib/server/contacts/subscribers';
import { loadFailed } from '$lib/server/db/load-failure';
import { database } from '../context';
import type { Route } from './+types/_app.admin.donors.subscribers._index';

// the donors who ever had a recurring plan, under the Donors screen's second tab: a read, and only a
// read. a plan is stopped from its own page (./_app.admin.recurring.$id.tsx).

/** where the table asks for the subscribers past the ones drawn. */
const MORE = href('/admin/donors/subscribers/more');

const TABLE_NAME = 'subscribers-table';

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle('Subscribers', matches) }];
}

export async function loader({ context, url }: Route.LoaderArgs) {
	const order = readSubscriberOrder(url.searchParams);
	const now = new Date();

	let list: Awaited<ReturnType<typeof readSubscribers>>;
	let donors: Awaited<ReturnType<typeof readDonorSummary>>;
	try {
		[list, donors] = await Promise.all([
			readSubscribers(context.get(database), order, now),
			readDonorSummary(context.get(database), now)
		]);
	} catch (e) {
		console.error('loading the subscribers screen failed:', e);
		loadFailed('The subscribers list');
	}

	const whole = (amountMinor: number) => formatMinorWhole(amountMinor, FORM_CURRENCY);
	// a part keeps its cents where it has some, so a small plan never reads as $0.
	const moved = (some: { count: number; minor: number }) =>
		some.count === 0
			? null
			: { count: some.count, amount: formatMinorBrief(some.minor, FORM_CURRENCY) };
	const { points, fresh, cancelled } = list.mrr;
	const net = fresh.minor - cancelled.minor;
	const netWhole = whole(Math.abs(net));
	// a net that rounds to nothing takes no sign.
	const sign = netWhole === whole(0) ? '' : net > 0 ? '+' : '−';

	return {
		counts: { all: donors.total, subscribers: list.count },
		mrr: {
			now: whole(points.at(-1) ?? 0),
			points,
			net: `${sign}${netWhole}`,
			fresh: moved(fresh),
			cancelled: moved(cancelled)
		},
		subscribers: list.subscribers.map(listedSubscriber),
		totals: {
			billedMonth: whole(list.totals.billedMonth),
			pendingMonth: whole(list.totals.pendingMonth),
			pendingYear: whole(list.totals.pendingYear)
		},
		// the cursor past these rows, which ./_app.admin.donors.subscribers.more.ts reads the next ones
		// after: null where they are all of them. `under` is the order it is asked under.
		next: list.next,
		under: new URLSearchParams(order).toString(),
		sort: order.sort,
		dir: order.dir,
		sorts: sortLinks(href('/admin/donors/subscribers'), SUBSCRIBER_SORTS, order)
	};
}

type Loaded = Route.ComponentProps['loaderData'];

export default function Subscribers({ loaderData }: Route.ComponentProps) {
	const { counts, mrr } = loaderData;
	useTips();

	return (
		<DonorsScreen at="subscribers" counts={counts}>
			<div className="adm-donors__cards">
				<Figure label="MRR" value={mrr.now} note={plansMoved(mrr)}>
					<Sparkline label="MRR over the last 12 months" points={mrr.points} />
				</Figure>
				<Figure label="Net new MRR" value={mrr.net} note={amountsMoved(mrr)} />
			</div>
			<SubscriberTable loaded={loaderData} />
		</DonorsScreen>
	);
}

/** the plans that started and ended this month, or nothing to say while there are none. */
function plansMoved({ fresh, cancelled }: Loaded['mrr']): string | null {
	const parts = [
		fresh && `${fresh.count.toLocaleString('en-US')} new`,
		cancelled && `${cancelled.count.toLocaleString('en-US')} cancelled`
	].filter((part) => part !== null);
	return parts.length === 0 ? null : `${parts.join(', ')} this month`;
}

/** what those plans come to in a month. */
function amountsMoved({ fresh, cancelled }: Loaded['mrr']): ReactNode {
	if (fresh === null && cancelled === null) return null;
	return (
		<>
			{fresh && <span data-tone="up">{fresh.amount} new</span>}
			{fresh && cancelled && ', '}
			{cancelled && <span data-tone="down">{cancelled.amount} cancelled</span>}
		</>
	);
}

function SubscriberTable({ loaded }: { loaded: Loaded }) {
	const { totals, under } = loaded;
	const { rows, more } = useLoadMore({
		rows: loaded.subscribers,
		next: loaded.next,
		under,
		read: batchesFrom(MORE, under)
	});

	return (
		<>
			<h2 id={TABLE_NAME} className="ds-sr-only">
				Subscribers
			</h2>
			{/* nothing wraps the table: a plain element around it would scroll the page sideways instead
			    of the table. */}
			<DataTable
				namedBy={TABLE_NAME}
				more={more}
				moreWords={VIEW_MORE}
				columns={[
					{ key: 'name', label: 'Name', sort: headSort(loaded, 'name') },
					{
						key: 'billedMonth',
						label: 'Billed this month',
						kind: 'money',
						sort: headSort(loaded, 'billedMonth')
					},
					{
						key: 'pendingMonth',
						label: 'Pending this month',
						kind: 'money',
						sort: headSort(loaded, 'pendingMonth'),
						info: 'Scheduled charges this month from active subscriptions, not yet collected.'
					},
					{
						key: 'pendingYear',
						label: 'Pending this year',
						kind: 'money',
						sort: headSort(loaded, 'pendingYear'),
						info: 'Scheduled charges through year-end from active subscriptions, not yet collected.'
					}
				]}
				rows={rows.map((row) => ({
					id: row.id,
					cells: {
						name: (
							<DonorLink row={row}>
								<span>{row.displayName}</span>
								{row.email && (
									<span className="adm-donor__note">
										<BreakingEmail email={row.email} />
									</span>
								)}
								{row.failed && (
									<span className="adm-donor__note">
										<span data-tone="down">{RECURRING_STATUS_LABELS.lapsed}</span>
									</span>
								)}
								<span className="adm-cell__under adm-donors__label">View</span>
							</DonorLink>
						),
						billedMonth: (
							<DonorLink row={row} figure={row.billedMonth}>
								<span className="adm-donors__total">{row.billedMonth}</span>
							</DonorLink>
						),
						pendingMonth: <DonorLink row={row} figure={row.pendingMonth} />,
						pendingYear: <DonorLink row={row} figure={row.pendingYear} />
					}
				}))}
				totals={rows.length === 0 ? undefined : { name: 'Total', ...totals }}
				empty="No subscribers yet"
			/>
		</>
	);
}

/** an email that breaks after its `@` and its dots, so a long one never breaks inside a word. */
function BreakingEmail({ email }: { email: string }) {
	return email.split(/(?<=[@.])/).map((part, index) => (
		<Fragment key={index}>
			{index > 0 && <wbr />}
			{part}
		</Fragment>
	));
}

/**
 * a cell's way to the donor's page: every cell takes a press, and the keyboard stops once, at the
 * name. `figure` null is a figure of nothing.
 */
function DonorLink({
	row,
	figure,
	children
}: {
	row: Loaded['subscribers'][number];
	figure?: string | null;
	children?: ReactNode;
}) {
	return (
		<Link
			className="adm-donors__cell"
			to={href('/admin/donors/:id', { id: row.id })}
			state={FROM_SUBSCRIBERS}
			tabIndex={figure === undefined ? undefined : -1}
			data-muted={!row.active || figure === null ? 'true' : undefined}
		>
			{figure === null ? '—' : (children ?? figure)}
		</Link>
	);
}
