import { Button } from '@better-giving/operator/components/controls/Button';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { Series } from '@better-giving/operator/components/data/Series';
import { StatedValue } from '@better-giving/operator/components/forms/StatedValue';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { href, Link } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import { batchesFrom, useLoadMore } from '$lib/admin/load-more';
import { screenTitle } from '$lib/admin/screen-title';
import { LocalTime } from '$lib/admin/viewer-time.react';
import { CONSENT_LABELS, consentState } from '$lib/contacts/consent';
import { KIND_LABELS } from '$lib/contacts/kinds';
import {
	CONTACT_SORTS,
	type ContactSort,
	type ContactView,
	type SortDir
} from '$lib/contacts/sorts';
import { readContactOrder } from '$lib/server/contacts/list-order';
import { listedDonor } from '$lib/server/contacts/listed';
import { listContacts, readDonorSummary, readDonorViewCounts } from '$lib/server/contacts/queries';
import { loadFailed } from '$lib/server/db/load-failure';
import { database } from '../context';
import type { Route } from './+types/_app.admin.donors._index';

// the donor list: a read, and only a read. this route has no action, and nothing anywhere adds a
// donor by hand — a donor row is written by the gift that names them
// (`$lib/server/contacts/queries.ts`, reached from the donation path).
//
// this file is deliberately thin. what reaches the database lives in `queries.ts`; the only job
// here is addressing.
//
// **the addressing is the loader's rather than the component's, and it is the one thing on this
// screen that is not a projection.** which order the file is in is a fact about the address, so the
// loader reads it there (`readContactOrder` in $lib/server/contacts/list-order.ts) and hands back the
// addresses a press leads to — the component renders links it is given and computes none. that is
// what lets `./_app.admin.donors._index.db.spec.ts` assert every one of them: this screen has
// no `*.browser.spec.ts` and may not have one (CLAUDE.md → Two design systems), so an href built
// in the component is an href nothing reads back.

/** the element the table's caption is named by, and the only id this screen mints. */
const CAPTION_ID = 'donors-caption';

/** where Load more asks for the donors past the ones drawn. */
const MORE = href('/admin/donors/more');

/**
 * the direction each column is worth reading first, on the press that sorts by it.
 *
 * a name reads up, from A: that is the order a person looks a donor up in. a figure reads down,
 * because the question a figure column answers is who is at the top of it — an operator pressing
 * "Given" is asking who gives the most, and handing them the donors who have given nothing is the
 * answer to a question nobody asked.
 *
 * it is only the *first* press. pressing the column the file is already in turns it over, which is
 * how the other end of either column is reached.
 */
const FIRST_PRESS = { name: 'asc', gifts: 'desc', given: 'desc' } as const satisfies Record<
	ContactSort,
	SortDir
>;

const OVER = { asc: 'desc', desc: 'asc' } as const;

/**
 * how a view is spelled in an address, which for the whole file is not at all.
 *
 * `/admin/donors` is the file's own address and every press inside the all view keeps it bare —
 * `?view=all` would be a second address for one screen, which is two entries in a browser's history
 * for the same rows and two links a reader has to recognise as the same place.
 */
function viewParam(view: ContactView): string {
	return view === 'all' ? '' : `&view=${view}`;
}

/**
 * how a month is spelled under either end of the run — 'Oct 2025'.
 *
 * `UTC` and never the viewer's zone: the buckets are UTC calendar months summed in SQL
 * ($lib/server/months.ts), so the bucket decides the month, and a label formatted in another zone
 * would name a month the count beneath it is not of.
 *
 * `en-US` matches `DISPLAY_LOCALE` in $lib/donations/money.ts, which is private to that module —
 * one deployment states its figures in one language, and a second spelling of that decision is
 * where the two start to disagree rather than a reason to widen the first.
 */
const MONTH_LABEL = new Intl.DateTimeFormat('en-US', {
	month: 'short',
	year: 'numeric',
	timeZone: 'UTC'
});

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Donors';

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, url }: Route.LoaderArgs) {
	const order = readContactOrder(url.searchParams);

	// three reads and one failure. neither figure over the list is a decoration on it — a card of
	// zeroes under a file of donors, or a nav counting nobody over a table of rows, is a figure an
	// operator would act on — so the screen is drawn from all three or from none.
	//
	// the two view counts are read on every load, including a sort inside a view. they
	// are the file's own size rather than the rows', so they do not move as an operator reads;
	// re-reading them is what keeps that true against a gift that arrives mid-read, and there is
	// nothing here to cache (CLAUDE.md → Bans, on caching a number).
	let file: Awaited<ReturnType<typeof listContacts>>;
	let donors: Awaited<ReturnType<typeof readDonorSummary>>;
	let views: Awaited<ReturnType<typeof readDonorViewCounts>>;
	try {
		[file, donors, views] = await Promise.all([
			listContacts(context.get(database), order),
			// the clock is the loader's to state: the read takes `now` so a spec can pin which
			// month is the current one, and this is the one place that answers it for real.
			readDonorSummary(context.get(database), new Date()),
			readDonorViewCounts(context.get(database))
		]);
	} catch (e) {
		console.error('loading the donor screen failed:', e);
		loadFailed('The donor list');
	}

	const { contacts, total, next } = file;
	const screen = href('/admin/donors');
	// every address a sort leads to carries the view, because it is a move inside the view rather than
	// out of it. `viewParam` is what decides how — the all view's
	// addresses stay bare.
	const ordered = (sort: ContactSort, dir: SortDir) =>
		`${screen}?sort=${sort}&dir=${dir}${viewParam(order.view)}`;

	return {
		// total is every unarchived contact, the same figure the All donors tab states
		// (`views.all`) and the same figure the dashboard states (./_app.admin._index.tsx).
		// new this month is donors whose first settled gift falls in the month
		// (`readDonorSummary` in $lib/server/contacts/queries.ts). the run beside it is that
		// settled arrival, and its two ends cross as words: `MONTH_LABEL` above states why.
		summary: {
			total: views.all,
			thisMonth: donors.thisMonth,
			points: donors.points,
			first: MONTH_LABEL.format(donors.firstMonth),
			last: MONTH_LABEL.format(donors.lastMonth)
		},
		contacts: contacts.map(listedDonor),
		// every unarchived donor in this view, which is what the caption counts against: the rows above
		// are the first of them rather than the whole of what the deployment holds.
		total,
		// the cursor past these rows, which ./_app.admin.donors.more.ts reads the next ones after: null
		// where they are the whole view. `under` is the order it is asked under.
		next,
		under: new URLSearchParams(order).toString(),
		sort: order.sort,
		dir: order.dir,
		// which view is being read, and how many donors each holds. the counts are the file's and
		// not the rows', so both stand on both views — an operator moving between them is reading
		// two figures that were true at the same instant.
		view: order.view,
		views,
		// the two views as the addresses they are. each is the bare address of that view: a press
		// here is a move to the other reading of the file, which starts at its first row in the
		// order that view is worth opening in.
		viewLinks: {
			all: screen,
			recurring: `${screen}?view=recurring`
		} satisfies Record<ContactView, string>,
		// where a press on each sortable head goes. the sorted column turns over and every other
		// one sorts the way that column is worth reading first. a new order starts the file over at
		// its first rows.
		sorts: Object.fromEntries(
			CONTACT_SORTS.map((key) => [
				key,
				ordered(key, key === order.sort ? OVER[order.dir] : FIRST_PRESS[key])
			])
		) as Record<ContactSort, string>
	};
}

// what this page owes is that every donor a deployment holds can be read.
export default function Donors({ loaderData }: Route.ComponentProps) {
	const { summary, sort, dir, sorts, view, views, viewLinks, under } = loaderData;
	const {
		rows: donors,
		total,
		more
	} = useLoadMore({
		rows: loaderData.contacts,
		next: loaderData.next,
		total: loaderData.total,
		under,
		read: batchesFrom(MORE, under)
	});

	/**
	 * where a press on this head goes, and — on the one column the rows are actually in the order
	 * of — which way it runs.
	 *
	 * `null` on the other two, which is what `DataTable` draws as a head with a destination and no
	 * state: a mark on every sortable head would stop the mark on the sorted one being the answer
	 * to which column the file is ordered by.
	 */
	function pressed(key: ContactSort) {
		return {
			href: sorts[key],
			dir: key !== sort ? null : dir === 'asc' ? ('ascending' as const) : ('descending' as const)
		};
	}

	/**
	 * what each column is worth, in the order an operator reads a row.
	 *
	 * the first is the row's own header, and the plane pins it to the leading edge while it leaves
	 * room for the other columns (`DataTable`): the name is what the other seven fields are about, so
	 * a screen reader announces it with each of them. `DataTable` decides that from position — the
	 * first column is the `th` — so the order here is the arrangement and not only the sequence.
	 *
	 * the two figures stand next to the name and ahead of how to reach the donor, because they are
	 * what the file is read for: who gives, and how much. the ways of reaching them follow.
	 *
	 * "May contact" has three answers, never two. "Not asked" is a donor who may still be asked;
	 * "No" is a decision to honour.
	 *
	 * three of them carry a `sort`, and the rest are labels. sorting is offered where a whole file
	 * has an order worth putting it in — a name and the two figures — and not on a column whose
	 * order tells a reader nothing they came here for.
	 */
	const columns = [
		{ key: 'name', label: 'Name', sort: pressed('name') },
		{ key: 'gifts', label: 'Gifts', kind: 'count', sort: pressed('gifts') },
		{ key: 'given', label: 'Given', kind: 'money', sort: pressed('given') },
		{ key: 'kind', label: 'Kind' },
		{ key: 'email', label: 'Email' },
		{ key: 'phone', label: 'Phone' },
		{ key: 'consent', label: 'May contact' },
		{ key: 'added', label: 'Added', kind: 'date' }
	] as const;

	return (
		// one column and the column is what spaces it: every block below carries no margin of its
		// own, so one that is not rendered leaves no space behind it. the wide measure, because a
		// table plane is what it exists for.
		<Column wide>
			<ScreenHeading title={SCREEN_TITLE} />
			{/* the summary, composed here rather than mounted: `.adm-summary` is a modifier on the
			    record card and the card's own part draws a head, which three blocks standing side
			    by side have none of — packages/operator/src/styles/adm.css argues it at the rule.

			    it stands whatever the figures are. a fresh deployment reads three zeroes and a
			    flat run, which is the same card saying the same thing about a year nothing landed
			    in — an absent card would leave an operator to work out whether the screen had
			    failed to draw one. */}
			<div className="adm-record adm-summary">
				<StatedValue label="Total donors" value={summary.total} />
				<StatedValue label="New this month" value={summary.thisMonth} />
				<Series
					label="New donors, last 12 months"
					points={summary.points}
					first={summary.first}
					last={summary.last}
				/>
			</div>

			{/* the two views of one file, each carrying its own count.

			    they are addresses rather than a toggle, so each is a link and the one being read
			    carries `aria-current` — and the difference a reader sees is the bordered default
			    rank against the quiet one's absence of a border, which is the whole of it. no new
			    class: the rank is what says which view is open.

			    `aria-current="true"` and never `"page"`. the rail's Donors row already claims the
			    page on this screen (packages/operator/src/components/shell/Shell.jsx), and a
			    second element claiming it is two answers to "where am I" in one document. this is
			    the other kind of current — the current one of these.

			    both counts stand on both views, so the press states what it leads to rather than
			    only where it goes. */}
			<nav className="adm-actions" aria-label="Which donors">
				<Button
					as={Link}
					to={viewLinks.all}
					variant={view === 'all' ? 'default' : 'quiet'}
					aria-current={view === 'all' ? 'true' : undefined}
				>
					All donors ({views.all})
				</Button>
				<Button
					as={Link}
					to={viewLinks.recurring}
					variant={view === 'recurring' ? 'default' : 'quiet'}
					aria-current={view === 'recurring' ? 'true' : undefined}
				>
					Recurring donors ({views.recurring})
				</Button>
			</nav>

			{/* the table sits in the column directly, and nothing wraps it — the reason is on the
			    same call in ./_app.admin.donations._index.tsx: a plain element between the column and the
			    plane is one the column can never make narrower than the whole table, so the page
			    scrolls sideways instead of the plane and the pinned first column goes with it. */}
			<DataTable
				captionId={CAPTION_ID}
				// with rows, the sentence that says what the table holds and is what names it. with
				// none there is no count worth stating and none is drawn — the word is the screen's
				// own noun, which `DataTable` gives the plane as its name so a region with nothing
				// in it is still announced as one. the row inside the table is what says what the
				// screen is waiting for.
				//
				// while donors are still to load, the note beside it says how many of them are drawn.
				caption={
					view === 'recurring'
						? total === 0
							? 'Recurring donors'
							: `${total} recurring ${total === 1 ? 'donor' : 'donors'}.`
						: total === 0
							? 'Donors'
							: `${total} ${total === 1 ? 'donor' : 'donors'}.`
				}
				capNote={more === null ? undefined : `Showing ${donors.length}.`}
				more={more}
				columns={columns}
				rows={donors.map((c) => ({
					// the donor's own id, which is what keys the row. it is never rendered — no
					// column is keyed `id` — and it is here because keying by position instead
					// hands two rows that swap places each other's cells.
					id: c.id,
					cells: {
						name: c.displayName,
						// never dashed, and neither is the figure beside it: a donor who has given
						// nothing is a fact the file states, and a dash there reads as a figure
						// nobody could work out.
						gifts: c.gifts,
						given: c.given,
						kind: KIND_LABELS[c.kind],
						// a cell with nothing in it is dashed and set in the muted ink by the table
						// itself, which is why neither column reaches for a fallback here.
						email: c.primaryEmail,
						phone: c.primaryPhone,
						// never dashed, deliberately: an absent answer is a state with a word of its own,
						// and an em dash beside two donors who answered reads as missing data.
						consent: (
							<StatusWord secondary>
								{CONSENT_LABELS[consentState(c.consentedToContact)]}
							</StatusWord>
						),
						added: <LocalTime at={c.createdAt} style="iso-day" />
					}
				}))}
				// a fresh deployment and not an error, which is why `DataTable` marks it with an
				// info one. the recurring view drops the "yet": a deployment can hold a full file
				// of donors and none giving on a schedule, so a word promising that some are coming
				// would be one the nav above it has already contradicted.
				empty={view === 'recurring' ? 'No recurring donors.' : 'No donors yet.'}
			/>
		</Column>
	);
}
