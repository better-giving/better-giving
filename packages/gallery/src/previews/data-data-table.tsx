import { Button } from '@better-giving/operator/components/controls/Button';
import type { Column, Filtering, Row } from '@better-giving/operator/components/data/DataTable';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';

/*
 * one plane at every length it can be, and every reading a cell can take.
 *
 * the readings are the closed set worth walking. a column states one for all of its cells and a
 * cell may state its own over the top — the `noted` figure with a word under it, and the sentence
 * that lands in a money column and must stop being end-aligned to stay readable. tabular figures
 * are the whole table's (`.ds-table`), so the alignment is all that cell gives up.
 * `prose` is a reading and not the absence of one, so it is drawn as a cell that means it rather
 * than as a cell that said nothing.
 *
 * a missing cell has two drawings and both are here: a column left to dash prints one, and a
 * `neverDash` column prints nothing at all. the row's own header is not a third — it is a cell of
 * its column like any other, so a row whose identity is missing dashes and wears the muted ink
 * rather than standing blank under the pin.
 *
 * three plane lengths. many rows with the caption counting them, one row, and none. the empty
 * plane is where the states diverge: packages/operator/src/components/data/DataTable.jsx draws
 * the caption only where there are rows to count, so an empty plane loses its caption paragraph and
 * takes the same sentence as its accessible name instead — and the plane with no `empty` prop draws
 * a table with a head and nothing under it, which is the one specimen here that reads as broken
 * because that is what it is on a screen that forgot the prop.
 *
 * a list that comes a batch at a time is the long plane with Load more in its foot, and `capNote`
 * beside the caption's count says how many of the rows it counts are drawn. it stands once at each
 * of the press's three states, since `Loading` and the failure are the two a screen only passes
 * through.
 *
 * the wide plane scrolls sideways with its first column pinned, so the long donor name and the long
 * note are what make it scroll: string length is what this element is written against, and a plane
 * that only ever holds short cells never shows the pin.
 *
 * two of the planes are the header row a press sorts by, and they are two because a table is
 * sorted by one column at a time: the sorted column runs one way on the first and the other way on
 * the second. every other state a head can be in stands in both — two columns a press would sort
 * by and the table is not sorted by, which carry sort-header-css's `chevrons-up-down`, and one that
 * does not sort at all beside them, because what a sortable head has to be is only legible next to
 * one that is not. the figure columns draw the mark before the label.
 *
 * no pointer or keyboard state is drawn for them: the link inside a head comes from the component
 * and takes no class from a caller, so those two are the sheet's to draw and nothing on this page
 * can pin them.
 *
 * two planes are filtered from their heads, as the gifts screen is: Status with a funnel of its
 * own, Method with its funnel beside a sort link, and the chips of the filter off its default under
 * the caption. the funnels show from 48rem and the toolbar triggers above the plane under it. the
 * second is the same plane with nothing matching, which keeps its header, triggers and chips and
 * says so in the one span row, rather than swapping to a state card.
 *
 * three planes carry the screen's one press on the caption's own line, and they are three because
 * the line is drawn at each of its lengths. the sentence counts the rows and the press stands at
 * the far end of it; then a list with rows still to load puts a second sentence in front of the same press, which
 * is the longest that line ever gets and the first of the three to wrap as the page narrows; then
 * the same screen with nothing to count keeps the press and loses the sentence, which is the state
 * where the line holds one child. the press is the screen's own element and not something the plane
 * drew, so what stands there is an ordinary button.
 *
 * the last plane is the descriptive status word in a cell: the badge
 * src/previews/status-status-word.tsx shows, the same chip in a row as anywhere else. a settled
 * gift is the neutral badge and a refunded one the ended word with no ground (the registry's
 * `ds-badge-outline`, packages/operator/src/registry/styles/badge-css.css), and a row of them is
 * the only way to see that the two read apart, so every rung a gift takes is drawn at once, with
 * the quiet word beside a figure and the longest word a status takes, held on one line like every
 * cell.
 *
 * the key list is the first column holding a name with no break in it — a pasted address, which
 * is a name an operator may give a key — beside two short ones. the column stays pinned, and the
 * registry caps it and wraps the name anywhere past its cap
 * (packages/operator/src/registry/styles/table-css.usage.md), so at 1440 and at 375 the name is
 * read whole over several lines and the next column starts inside the frame. its Revoke column is a
 * row's actions, as the API keys screen draws it, so from md up it is pinned at the frame's end and
 * stays in view while the rest scrolls under it; below md it scrolls with the rest too.
 */

const columns: readonly Column[] = [
	{ key: 'received', label: 'Received', kind: 'date' },
	{ key: 'donor', label: 'Donor' },
	{ key: 'amount', label: 'Amount', kind: 'money' },
	{ key: 'gifts', label: 'Gifts' },
	{ key: 'note', label: 'Note' }
];

const rows: readonly Row[] = [
	{
		id: 'dn_4Kq2Rt',
		cells: {
			received: '4 Feb 2026',
			donor: 'Marianne Whitfield',
			amount: '£45.00',
			gifts: '3',
			note: 'Gift Aid claimed'
		}
	},
	{
		id: 'dn_9Lm7Bd',
		cells: {
			received: '3 Feb 2026',
			donor: 'Anonymous',
			// the figure with a word under it: still money, so it lines up down the column, with the
			// cadence on the line beneath rather than in a column of its own. the note is an element
			// and the figure is not — that is what the sheet turns into a block under it.
			amount: {
				reading: 'noted',
				value: (
					<>
						£20.00<span className="adm-caption">monthly</span>
					</>
				)
			},
			gifts: '11',
			note: 'Recurring since March 2025'
		}
	},
	{
		id: 'dn_2Zx8Hp',
		cells: {
			received: '3 Feb 2026',
			donor: 'The Wharfedale Riverside Community Kitchen and Night Shelter Trust',
			// a sentence standing in the money column. end-aligned tabular figures that never wrap is
			// the wrong reading for one, so the cell says what it actually holds.
			amount: { reading: 'prose', value: 'Refunded in full' },
			gifts: '1',
			note: 'The donor asked for the gift back the same evening; the refund settled two days later and the receipt was withdrawn.'
		}
	},
	{
		id: 'dn_6Yt1Cw',
		cells: {
			received: '2 Feb 2026',
			// nothing at all for this row's donor, which is the dash.
			donor: null,
			amount: '£10.00',
			gifts: '1'
			// `note` is not written for this row either, which is the same absent value reached the
			// other way: the component reads a cell by its column's key and finds nothing.
		}
	},
	{
		id: 'dn_8Nr5Vk',
		cells: {
			received: '1 Feb 2026',
			donor: 'Priya Raghunathan',
			amount: '£1,250.00',
			gifts: '2',
			note: 'Paid by bank transfer and entered by hand'
		}
	},
	{
		// the absent value in the first column, which is the row's own header: it takes the dash and
		// `adm-cell--empty` like any other cell of its column, because the pinned column is what a
		// reader identifies a row by and a blank under the pin reads as a rendering failure.
		id: 'dn_1Wq3Fs',
		cells: {
			donor: 'Tomasz Kowalczyk',
			amount: '£30.00',
			gifts: '1',
			note: 'Entered before the date was known'
		}
	}
];

/** the donor screen's heads, with the column the rows are ordered by turned whichever way. */
function sortable(dir: 'ascending' | 'descending'): readonly Column[] {
	return [
		{ key: 'name', label: 'Name', sort: { href: '#name', dir: null } },
		{
			key: 'gifts',
			label: 'Gifts',
			kind: 'count',
			sort: { href: '#gifts', dir: null }
		},
		{ key: 'given', label: 'Given', kind: 'money', sort: { href: '#given', dir } },
		{ key: 'kind', label: 'Kind' },
		{ key: 'added', label: 'Added', kind: 'date' }
	];
}

const donors: readonly Row[] = [
	{
		id: 'dr_4Kq2Rt',
		cells: {
			name: 'Marianne Whitfield',
			gifts: '11',
			given: '£1,240.00',
			kind: 'Repeating',
			added: '3 Mar 2025'
		}
	},
	{
		id: 'dr_9Lm7Bd',
		cells: {
			name: 'The Wharfedale Riverside Community Kitchen and Night Shelter Trust',
			gifts: '2',
			given: '£85.00',
			kind: 'One-off',
			added: '18 Nov 2025'
		}
	}
];

/** the gifts screen's heads: received sorted newest first, status and method filtered. */
const GIFT_COLUMNS: readonly Column[] = [
	{
		key: 'received',
		label: 'Received',
		kind: 'date',
		sort: { href: '#received', dir: 'descending' }
	},
	{ key: 'status', label: 'Status' },
	{ key: 'donor', label: 'Donor' },
	{ key: 'method', label: 'Method', sort: { href: '#method', dir: null } },
	{ key: 'amount', label: 'Amount', kind: 'money', sort: { href: '#amount', dir: null } }
];

const gifts: readonly Row[] = [
	{
		id: 'gf_4Kq2Rt',
		cells: {
			received: '4 Feb 2026',
			status: <StatusWord tone="attention">Awaiting payment</StatusWord>,
			donor: 'Marianne Whitfield',
			method: 'Bank transfer',
			amount: '£45.00'
		}
	},
	{
		id: 'gf_9Lm7Bd',
		cells: {
			received: '3 Feb 2026',
			status: <StatusWord tone="blocker">Failed</StatusWord>,
			donor: 'Priya Raghunathan',
			method: 'Card',
			amount: '£1,250.00'
		}
	}
];

/** status narrowed to two of its values, method on its default of every method. */
const GIFT_FILTERS: Filtering = {
	filters: [
		{
			param: 'status',
			column: 'status',
			label: 'Status',
			allLabel: 'All statuses',
			options: [
				{ value: 'paid', label: 'Paid' },
				{ value: 'pending', label: 'Awaiting payment' },
				{ value: 'failed', label: 'Failed' }
			],
			selected: ['pending', 'failed'],
			active: true,
			name: 'Status filter: Awaiting payment, Failed',
			all: 'mixed',
			onToggle: () => {},
			onAll: () => {},
			onRemove: () => {}
		},
		{
			param: 'method',
			column: 'method',
			label: 'Method',
			allLabel: 'All methods',
			options: [
				{ value: 'card', label: 'Card' },
				{ value: 'bank', label: 'Bank transfer' },
				{ value: 'paypal', label: 'PayPal' }
			],
			selected: [],
			active: false,
			name: 'Method filter: All methods',
			all: true,
			onToggle: () => {},
			onAll: () => {},
			onRemove: () => {}
		}
	],
	chips: [
		{
			group: 'status',
			value: 'pending',
			label: 'Awaiting payment',
			prefix: 'Status:',
			name: 'Awaiting payment'
		},
		{ group: 'status', value: 'failed', label: 'Failed', name: 'Failed' }
	],
	onClear: () => {}
};

export default function DataDataTablePreview() {
	return (
		<div className="adm-stack">
			{(['idle', 'loading', 'failed'] as const).map((state) => (
				<DataTable
					key={state}
					caption="214 donations."
					capNote="Showing 6."
					columns={columns}
					rows={rows}
					more={{ state, onLoad: () => {} }}
				/>
			))}

			<DataTable caption="1 donation." columns={columns} rows={rows.slice(0, 1)} />

			{/* the plane that is waiting, with the sentence that says what for. */}
			<DataTable
				caption="Donations"
				columns={columns}
				empty="No donations yet. The first one appears here the moment a card clears."
			/>

			{/* the same plane with the sentence left out. a head with nothing under it. */}
			<DataTable caption="Donations" columns={columns} />

			{/* the plane a screen adds a record from. `addHref` is left at its default here, so the
			    row is the link's own drawing and not a destination. */}
			<DataTable
				caption="2 donation forms."
				columns={[
					{ key: 'name', label: 'Form' },
					{ key: 'raised', label: 'Raised', kind: 'money' },
					{ key: 'gifts', label: 'Gifts' },
					// the column that prints nothing rather than a dash where a form has never been
					// given to.
					{ key: 'last', label: 'Last gift', kind: 'date', neverDash: true }
				]}
				rows={[
					{
						id: 'winter-appeal',
						cells: {
							name: 'Winter appeal',
							raised: '£12,480.00',
							gifts: '214',
							last: '4 Feb 2026'
						}
					},
					{
						id: 'kitchen-fund',
						cells: { name: 'Kitchen fund', raised: '£0.00', gifts: '0' }
					}
				]}
				add="Add a donation form"
			/>

			{/* the header row a press sorts by. `Given` is the column the rows are in the order of and
			    the only head carrying an arrow; `Name` and `Gifts` lead somewhere and carry the
			    unsorted mark, and `Added` does not sort at all. `Gifts` is the count reading, which is
			    money's drawing under the name of what is actually in the column. */}
			<DataTable
				caption="2 donors, most given first."
				columns={sortable('descending')}
				rows={donors}
			/>

			{/* the same column turned over, which is where the press on it leads. */}
			<DataTable
				caption="2 donors, least given first."
				columns={sortable('ascending')}
				rows={donors}
			/>

			<DataTable
				caption="2 gifts, newest first."
				columns={GIFT_COLUMNS}
				rows={gifts}
				filtering={GIFT_FILTERS}
			/>

			<DataTable
				caption="Gifts"
				columns={GIFT_COLUMNS}
				empty="No gifts match these filters."
				filtering={GIFT_FILTERS}
			/>

			{/* no caption at all: nothing counts the rows and neither the plane nor the table inside it
			    has a name, so the frame is drawn with no region role — a region needs a name — and a
			    reader entering the table is told only how many columns it has. */}
			<DataTable
				columns={[
					{ key: 'origin', label: 'Allowed origin' },
					{ key: 'added', label: 'Added', kind: 'date' }
				]}
				rows={[
					{
						id: 'riverside-shelter.org',
						cells: { origin: 'https://riverside-shelter.org', added: '12 Nov 2025' }
					},
					{
						id: 'give.riverside-shelter.org',
						cells: { origin: 'https://give.riverside-shelter.org', added: '12 Nov 2025' }
					}
				]}
			/>

			{/* a last column that is a row's actions: the registry pins it at the frame's end from md up
			    and it scrolls with the rest below that. */}
			<DataTable
				caption="2 supporters."
				columns={[
					{ key: 'supporter', label: 'Supporter' },
					{ key: 'page', label: 'Page' },
					{ key: 'goal', label: 'Goal', kind: 'money' },
					{ key: 'raised', label: 'Raised', kind: 'money' },
					{ key: 'actions', label: <span className="adm-vh">Actions</span>, actions: true }
				]}
				rows={[
					{
						id: 'maya',
						cells: {
							supporter: 'maya.reyes.long.address@example.org',
							page: 'Maya runs the Riverside half marathon for the kitchen fund',
							goal: '£1,000.00',
							raised: '£640.00',
							actions: <Button size="sm">Hide page</Button>
						}
					},
					{
						id: 'sam',
						cells: {
							supporter: 'sam@example.org',
							page: 'Sam’s birthday fundraiser',
							goal: '£250.00',
							raised: '£0.00',
							actions: <Button size="sm">Hide page</Button>
						}
					}
				]}
			/>

			{/* the press on the caption's line, where a screen's one control belongs: at the far end
			    of the sentence counting what it acts on. narrow the page and the line wraps, and the
			    press drops under the sentence at the leading edge rather than staying pinned out at
			    the far one. */}
			<DataTable
				caption="2 donation forms."
				columns={[
					{ key: 'name', label: 'Form' },
					{ key: 'raised', label: 'Raised', kind: 'money' },
					{ key: 'gifts', label: 'Gifts', kind: 'count' }
				]}
				rows={[
					{
						id: 'winter-appeal',
						cells: { name: 'Winter appeal', raised: '£12,480.00', gifts: '214' }
					},
					{ id: 'kitchen-fund', cells: { name: 'Kitchen fund', raised: '£0.00', gifts: '0' } }
				]}
				press={<Button>Add a donation form</Button>}
			/>

			{/* the same line at its longest: the second sentence of a list with rows still to load, in front of a press that
			    still has to seat at the far end. the plane above holds that line without the second
			    sentence and the one below holds it without any sentence at all, so neither of them
			    reaches the width this one wraps at. */}
			<DataTable
				caption="214 donations."
				capNote="Showing 6."
				columns={columns}
				rows={rows}
				press={<Button>Export these donations</Button>}
			/>

			{/* the same screen before its first record, which is where the line holds the press alone:
			    nothing is counted, so no sentence is drawn beside it and the plane takes the screen's
			    own noun as its name instead. */}
			<DataTable
				caption="Donation forms"
				columns={[
					{ key: 'name', label: 'Form' },
					{ key: 'raised', label: 'Raised', kind: 'money' },
					{ key: 'gifts', label: 'Gifts', kind: 'count' }
				]}
				empty="No donation forms yet. The first one appears here once it is made."
				press={<Button>Add a donation form</Button>}
			/>

			<DataTable
				caption="3 keys."
				columns={[
					{ key: 'name', label: 'Name' },
					{ key: 'made', label: 'Made', kind: 'date' },
					{ key: 'used', label: 'Last used', kind: 'date' },
					{ key: 'revoke', label: 'Revoke', actions: true }
				]}
				rows={[
					{
						id: 'key_unbroken',
						cells: {
							name: 'https://sheets.example.org/spreadsheets/d/1Qx7Lm2Rt9Vh4Kp8Nw3Zc6Yb0Ej5Fg1Hd7Ks2Pa9Tr4Wm8Xn3Bq6Cv0Lz5Dy1Gu7Ji2Ko9Mf4Rs8Te3Hw6Pb0Nc5Qa1Vx7Zl2Yk9Dg4/edit#gid=0&range=A1:Z1000',
							made: '28 Sep 2026',
							used: 'Never',
							revoke: (
								<Button as="a" href="#" size="sm" aria-label="Revoke the pasted address">
									Revoke
								</Button>
							)
						}
					},
					{
						id: 'key_reporting',
						cells: {
							name: 'Reporting sheet',
							made: '27 Sep 2026',
							used: '28 Sep 2026',
							revoke: (
								<Button as="a" href="#" size="sm" aria-label="Revoke Reporting sheet">
									Revoke
								</Button>
							)
						}
					},
					{
						id: 'key_wall',
						cells: {
							name: 'Donor wall',
							made: '26 Sep 2026',
							used: 'Never',
							revoke: (
								<Button as="a" href="#" size="sm" aria-label="Revoke Donor wall">
									Revoke
								</Button>
							)
						}
					}
				]}
			/>

			{/* the status word in a cell, still the pill. each rung a gift takes, the settled one at
			    rest, the untoned quiet word beside the figure it qualifies, and the unset one — and a
			    long blocker, held on one line and widening its column, because a status word can be
			    computed from a list rather than chosen from one. */}
			<DataTable
				caption="5 gifts."
				columns={[
					{ key: 'received', label: 'Received', kind: 'date' },
					{ key: 'donor', label: 'Donor' },
					{ key: 'amount', label: 'Amount', kind: 'money' },
					{ key: 'status', label: 'Status' }
				]}
				rows={[
					{
						id: 'dn_4Kq2Rt',
						cells: {
							received: '4 Feb 2026',
							donor: 'Marianne Whitfield',
							amount: {
								reading: 'noted',
								value: (
									<>
										£45.00<StatusWord secondary>Repeating</StatusWord>
									</>
								)
							},
							status: <StatusWord>Received</StatusWord>
						}
					},
					{
						id: 'dn_9Lm7Bd',
						cells: {
							received: '3 Feb 2026',
							donor: 'Anonymous',
							amount: '£20.00',
							status: <StatusWord tone="attention">Awaiting the bank</StatusWord>
						}
					},
					{
						id: 'dn_2Zx8Hp',
						cells: {
							received: '3 Feb 2026',
							donor: 'Priya Raghunathan',
							amount: '£1,250.00',
							status: (
								<StatusWord tone="blocker">
									Payment failed on the card this donor last used
								</StatusWord>
							)
						}
					},
					{
						id: 'dn_6Yt1Cw',
						cells: {
							received: '2 Feb 2026',
							donor: 'Tomasz Kowalczyk',
							amount: '£30.00',
							status: <StatusWord tone="note">Refunded</StatusWord>
						}
					},
					{
						id: 'dn_8Nr5Vk',
						cells: {
							received: '1 Feb 2026',
							donor: 'Grace Hopper',
							amount: '£10.00',
							status: <StatusWord unset>Not scheduled yet</StatusWord>
						}
					}
				]}
			/>
		</div>
	);
}
