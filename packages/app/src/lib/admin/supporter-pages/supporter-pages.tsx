import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { ColumnFilter } from '@better-giving/operator/components/data/ColumnFilter';
import type { More } from '@better-giving/operator/components/data/DataTable';
import { FilterChips } from '@better-giving/operator/components/data/FilterChips';
import { Field } from '@better-giving/operator/components/forms/Field';
import { Stack } from '@better-giving/operator/components/shell/Layout';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { CONFIRMATION_MS } from '@better-giving/operator/save-state';
import {
	type ChangeEvent,
	type FormEvent,
	type RefObject,
	useEffect,
	useId,
	useRef,
	useState
} from 'react';
import { href } from 'react-router';
import { CampaignRow, CampaignRows, ViewCampaign } from '$lib/admin/campaign-row';
import { useLoadMore } from '$lib/admin/load-more';
import { Refusal } from '$lib/admin/refusal';
import type { Batch } from '$lib/next-batch';
import type { Filtering } from '$lib/admin/table-filters';
import { whichForm } from '$lib/admin/use-admin-form';
import { LocalTime } from '$lib/admin/viewer-time.react';
import { formatMinor } from '$lib/donations/money';
import { dayWords } from '$lib/page/end-date';
import { PAGE_ID_FIELD, SUPPORTER_PAGES_FORMS } from '$lib/supporters/pages-forms';
import { SUPPORTER_END_INPUT, SUPPORTER_HIDE_INPUT } from '$lib/supporters/input';
import { SUPPORTER_PAGE_STATUS_WORDS as STATUS_WORDS } from '$lib/supporters/page-status';
import { SupporterCampaignsForm, type SupporterSetting } from './supporter-campaigns-form';

// the Supporter campaigns tab of the Campaigns screen (/admin/campaigns?tab=supporters): every
// campaign supporters have started, newest first, drawn as the organization's own are
// (../campaign-row.tsx), each with View, Hide or Show again, and End while live.
//
// the Campaigns route owns the reads and the writes. each row action is a real `<form method="post">`
// carrying its form's id in the `whichForm` box (`SUPPORTER_PAGES_FORMS`, read by `submittedForm` in
// $lib/server/conform.ts), so the body a callback is handed is the body a browser would post
// without script; the callback is where the route hands it to a fetcher.
//
// Hide asks first, in a confirm that opens on Cancel so Enter never hides by accident, with an
// optional note the supporter is shown word for word over their edit form, so an ended campaign,
// which has none, offers no note; Show again does not ask, being harmless to undo. End appears last
// on live rows and asks first, with an optional message emailed to the supporter. a landed Hide or
// Show again reports at the press, which keeps focus: for a moment its face is the words saying
// what happened, then it is the flipped press. a landed End marks the row ended, removes End, and
// announces it in the status region. refusals from Hide and End stay in their confirms; a refused
// Show again is said under its press. the rows come from the route's re-read, so a landed press is
// already drawn in them when its outcome arrives.
//
// the list comes a batch at a time, newest first (../load-more.ts). a re-read after a press does
// not reach the rows past the first batch, so those are drawn with the way their own last press
// landed (`withLanding`).

/** where a supporter's page stands on its own lifecycle, as the server lists it. */
export type SupporterPageLifecycle = 'pending' | 'live' | 'ended';

/** one supporter's page as the list shows it. money in minor units of `currency`. */
export type SupporterPageRow = {
	/** the page's id, which a press names. */
	readonly id: string;
	readonly supporterName: string;
	/** shown to staff alone; the public never sees it. */
	readonly supporterEmail: string;
	readonly title: string;
	/** the address of its photo; null for none. */
	readonly photo: string | null;
	/** where View goes: the public page, or the staff preview for a page the public cannot see. */
	readonly viewHref: string;
	readonly goalMinor: number | null;
	readonly raisedMinor: number;
	readonly currency: string;
	readonly status: SupporterPageLifecycle;
	readonly hidden: boolean;
	/** when it was ended by hand, an ISO instant; null otherwise. */
	readonly endedAt: string | null;
	/** the planned end date (`YYYY-MM-DD`) while open; null once ended or with none. */
	readonly endsOn?: string | null | undefined;
	/** the calendar day (`YYYY-MM-DD`) it ended on once ended; null while open. */
	readonly endedOn?: string | null | undefined;
};

/** the route's answer to a row's last press: which way it landed, or why it was refused. */
export type RowOutcome =
	| { readonly landed: 'hidden' | 'shown' | 'ended' }
	| { readonly refused: string };

/** one row's press: whether it is out, and the answer to the last one; null before any. */
export type RowPress = { readonly pending: boolean; readonly outcome: RowOutcome | null };

export type SupporterPagesProps = {
	/** whether supporters may start a campaign. */
	readonly enabled: boolean;
	/** Only the deployer can change whether supporters may start a campaign. */
	readonly setting: SupporterSetting | null;
	/** newest first: the first batch. */
	readonly pages: readonly SupporterPageRow[];
	/** every supporter's page, listed or not. */
	readonly total: number;
	/** the cursor past `pages`, null where they are every page. */
	readonly next: string | null;
	/** Load more: the batch after `after`, or null where it could not be read. */
	readonly onLoadMore: (after: string) => Promise<Batch<SupporterPageRow> | null>;
	/** each row's press by the page it names; a row not in it is at rest. */
	readonly presses?: Readonly<Record<string, RowPress>>;
	/** a Hide confirmed: its form's id, `page_id`, and `note` (blank for none). */
	readonly onHide: (pageId: string, body: FormData) => void;
	/** Show again: its form's id and `page_id`. */
	readonly onShow: (pageId: string, body: FormData) => void;
	/** an End confirmed: its form's id, `page_id`, and `message` (blank for none). */
	readonly onEnd: (pageId: string, body: FormData) => void;
	/** the list's filters and their chips, as `useTableFilters` gives them. */
	readonly filtering: Filtering;
	/** whether a filter narrowed the pages: with none, the filters stay and the list says nothing matched. */
	readonly filtered: boolean;
	/**
	 * the filter keys `pages` was read under, as a search string. a change starts the list over at
	 * its first batch.
	 */
	readonly listedUnder: string;
};

/** what a landed press announces in the status region, and shows at Hide/Show again before it flips. */
const LANDED_WORDS = {
	hidden: 'Hidden from visitors',
	shown: 'Showing again',
	ended: 'Campaign ended'
} as const;
type Landed = keyof typeof LANDED_WORDS;

/** independent state changes kept for rows a later re-read pushes past the first batch. */
type HeldLanding = { readonly hidden?: boolean; readonly ended?: boolean };

const AT_REST: RowPress = { pending: false, outcome: null };

/**
 * a row past the route's re-read as its landed presses left it: hidden, View goes to the staff
 * preview as `listedRow` in $lib/server/supporters/admin.ts sends a hidden page's; ended, its
 * status reads ended while keeping any held `hidden` state; shown again, it keeps `hidden: false`
 * and whatever View href it already carried (the preview draws a page in any state,
 * ../../../routes/admin.supporter-pages.$id.preview.tsx).
 */
function withLanding(page: SupporterPageRow, held: HeldLanding | undefined): SupporterPageRow {
	if (held === undefined) return page;
	let next = page;
	if (held.hidden === true) {
		next = {
			...next,
			hidden: true,
			viewHref: href('/admin/supporter-pages/:id/preview', { id: page.id })
		};
	} else if (held.hidden === false) {
		next = { ...next, hidden: false };
	}
	if (held.ended === true) {
		next = { ...next, status: 'ended' };
	}
	return next;
}

export function SupporterPages({
	enabled,
	setting,
	pages: firstBatch,
	total,
	next,
	presses = {},
	onHide,
	onShow,
	onEnd,
	onLoadMore,
	filtering,
	filtered,
	listedUnder
}: SupporterPagesProps) {
	const {
		rows,
		total: counted,
		more
	} = useLoadMore({ rows: firstBatch, next, total, under: listedUnder, read: onLoadMore });
	// independent flags each row has landed, wherever it stood when it did: a row a later re-read
	// pushes past its first batch is drawn as it was first read, which the re-read cannot redraw.
	const [heldLandings, setHeldLandings] = useState<Readonly<Record<string, HeldLanding>>>({});
	const pages = [
		...firstBatch,
		...rows.slice(firstBatch.length).map((p) => withLanding(p, heldLandings[p.id]))
	];
	const pressOf = (id: string): RowPress => presses[id] ?? AT_REST;
	const settled = (id: string) => {
		const state = pressOf(id);
		return state.pending ? null : state.outcome;
	};
	const refusalOf = (id: string) => {
		const answer = settled(id);
		return answer !== null && 'refused' in answer ? answer.refused : null;
	};
	const landedOf = (id: string): Landed | null => {
		const answer = settled(id);
		return answer !== null && 'landed' in answer ? answer.landed : null;
	};

	// the confirm, open over one row's page, and whether its commit was pressed in it, so a refusal
	// from before it opened is not said inside it. each stands only while the row keeps the state
	// it acts on: the re-read after a landed Hide draws the row hidden, and after a landed End draws
	// it ended, which is what takes the confirm down.
	const [confirming, setConfirming] = useState<{
		readonly kind: 'hide' | 'end';
		readonly id: string;
		readonly pressed: boolean;
	} | null>(null);
	const openHide =
		confirming?.kind === 'hide'
			? pages.find((p) => p.id === confirming.id && !p.hidden)
			: undefined;
	const openEnd =
		confirming?.kind === 'end'
			? pages.find((p) => p.id === confirming.id && p.status === 'live')
			: undefined;
	if (confirming !== null && openHide === undefined && openEnd === undefined) setConfirming(null);

	// each row's landing as last drawn, so the one that changed is told apart by its value: the
	// record the route hands down may be a fresh object on every render. the last one is said
	// aloud, since a focused press's own words changing is announced to nobody.
	const landings = Object.fromEntries(
		pages.flatMap((p) => {
			const landed = landedOf(p.id);
			return landed === null ? [] : [[p.id, landed] as const];
		})
	);
	const [seenLandings, setSeenLandings] = useState(landings);
	const [announced, setAnnounced] = useState<{ readonly landed: Landed } | null>(null);
	const fresh = pages.filter(
		(p) => landings[p.id] !== undefined && landings[p.id] !== seenLandings[p.id]
	);
	if (
		fresh.length > 0 ||
		Object.keys(seenLandings).some((id) => landings[id] !== seenLandings[id])
	) {
		setSeenLandings(landings);
		if (fresh.length > 0) {
			setHeldLandings((held) => {
				const next = { ...held };
				for (const p of fresh) {
					const prev = next[p.id];
					const landed = landings[p.id] as Landed;
					next[p.id] =
						landed === 'hidden'
							? { ...prev, hidden: true }
							: landed === 'shown'
								? { ...prev, hidden: false }
								: { ...prev, ended: true };
				}
				return next;
			});
		}
		const last = fresh.at(-1);
		if (last !== undefined) setAnnounced({ landed: landings[last.id] as Landed });
	}
	useEffect(() => {
		if (announced === null) return;
		const over = setTimeout(() => setAnnounced(null), CONFIRMATION_MS);
		return () => clearTimeout(over);
	}, [announced]);

	const cancel = useRef<HTMLButtonElement>(null);
	const ids = useId();
	const pressIdOf = (id: string) => `${ids}-${id}-press`;
	const endPressIdOf = (id: string) => `${ids}-${id}-end`;

	const { list, drawn, load } = useArrivals(pages, more);

	const empty = pages.length === 0 && !filtered;
	return (
		<Stack>
			{setting && <SupporterCampaignsForm enabled={enabled} {...setting} />}
			{empty ? (
				<p className="adm-table__note">
					{!enabled && setting === null
						? 'Supporter campaigns are off. Ask whoever set up this site to turn them on.'
						: 'No supporter campaigns yet.'}
				</p>
			) : (
				<Stack tight>
					<div className="adm-cardfilters">
						{filtering.filters.map((filter) => (
							<ColumnFilter
								key={filter.param}
								filter={filter}
								placement="toolbar"
								toolbarLabel="Filter by status"
							/>
						))}
					</div>
					<FilterChips
						chips={filtering.chips}
						onRemove={(chip) =>
							filtering.filters.find((f) => f.param === chip.group)?.onRemove(chip.value)
						}
						onClear={filtering.onClear}
					/>
					{pages.length === 0 ? (
						<p className="adm-table__note">
							<Mark name="info" />
							No supporter campaigns match these filters.
						</p>
					) : (
						<CampaignRows aria-label="Supporter campaigns" ref={list}>
							{pages.map((p) => (
								<SupporterCampaign
									key={p.id}
									page={p}
									pressId={pressIdOf(p.id)}
									endPressId={endPressIdOf(p.id)}
									busy={pressOf(p.id).pending}
									landed={landedOf(p.id)}
									refusal={confirming?.id === p.id ? null : refusalOf(p.id)}
									onHidePress={() => setConfirming({ kind: 'hide', id: p.id, pressed: false })}
									onEndPress={() => setConfirming({ kind: 'end', id: p.id, pressed: false })}
									onShow={(body) => onShow(p.id, body)}
								/>
							))}
						</CampaignRows>
					)}
					{more === null ? null : (
						<div className="adm-actions">
							{/* `aria-disabled` rather than `disabled` while it is out, so it keeps the keyboard. */}
							<Button
								type="button"
								aria-busy={more.state === 'loading' || undefined}
								aria-disabled={more.state === 'loading' || undefined}
								onClick={load}
							>
								{LOAD_WORDS[more.state]}
							</Button>
						</div>
					)}
					{/* a filter's change, and a focused press whose own words change, are announced to nobody,
					    so each is said here. both stand before they speak, which is what makes them heard. */}
					<span className="adm-vh" role="status">
						{drawn === pages.length
							? `${drawn} supporter campaigns shown`
							: filtered
								? matchWords(counted)
								: ''}
					</span>
					<span className="adm-vh" role="alert">
						{more?.state === 'failed' ? LOAD_WORDS.failed : ''}
					</span>
				</Stack>
			)}
			<p className="adm-vh" role="status">
				{announced === null ? '' : LANDED_WORDS[announced.landed]}
			</p>
			{openHide === undefined ? null : (
				<HideConfirm
					page={openHide}
					busy={pressOf(openHide.id).pending}
					refusal={confirming?.pressed ? refusalOf(openHide.id) : null}
					cancelRef={cancel}
					rowPress={pressIdOf(openHide.id)}
					onHide={(body) => {
						setConfirming({ kind: 'hide', id: openHide.id, pressed: true });
						onHide(openHide.id, body);
					}}
					onCancel={() => setConfirming(null)}
				/>
			)}
			{openEnd === undefined ? null : (
				<EndConfirm
					page={openEnd}
					busy={pressOf(openEnd.id).pending}
					refusal={confirming?.pressed ? refusalOf(openEnd.id) : null}
					cancelRef={cancel}
					endPress={endPressIdOf(openEnd.id)}
					rowPress={pressIdOf(openEnd.id)}
					onEnd={(body) => {
						setConfirming({ kind: 'end', id: openEnd.id, pressed: true });
						onEnd(openEnd.id, body);
					}}
					onCancel={() => setConfirming(null)}
				/>
			)}
		</Stack>
	);
}

/** how many campaigns the filters matched, listed or not. */
const matchWords = (count: number) =>
	count === 1
		? '1 supporter campaign matches these filters'
		: `${count} supporter campaigns match these filters`;

/** what Load more reads as where it stands. */
const LOAD_WORDS: Record<More['state'], string> = {
	idle: 'Load more',
	loading: 'Loading',
	failed: 'Couldn’t load more. Try again.'
};

/**
 * Load more's press, and how many campaigns are drawn once the ones it asked for arrive: null
 * before any do. the count is said only while that many stand: a filter starts the list over.
 *
 * when the last batch takes the press away, focus goes to the first press of the first campaign it
 * brought: it would otherwise fall to the document. a reader who moved on while they were on their
 * way keeps their place. the same as the table's own (`useArrivals` in
 * packages/operator/src/components/data/DataTable.jsx), which reaches its rows alone.
 */
function useArrivals(pages: readonly SupporterPageRow[], more: More | null) {
	const list = useRef<HTMLUListElement>(null);
	// the last one drawn when it was pressed, until others stand after it. read by its id rather than
	// by a count: the list may gain a newer one at its top meanwhile.
	const [asked, setAsked] = useState<string | null>(null);
	const [drawn, setDrawn] = useState<number | null>(null);
	const last = pages.at(-1)?.id;
	const anchor = asked === null ? -1 : pages.findIndex((p) => p.id === asked);
	const first =
		anchor === -1 || anchor === pages.length - 1 || more?.state === 'loading' ? null : anchor + 1;
	const count = pages.length;
	const over = more === null;
	// a press whose campaigns never came, or whose list was replaced by one without that campaign.
	const spent = asked !== null && (anchor === -1 || more?.state === 'failed');
	useEffect(() => {
		if (spent) setAsked(null);
	}, [spent]);
	useEffect(() => {
		if (first === null) return;
		setAsked(null);
		setDrawn(count);
		if (!over || document.activeElement !== document.body) return;
		list.current?.children[first]?.querySelector<HTMLElement>('a[href], button')?.focus();
	}, [first, count, over]);
	const load = () => {
		if (more === null || more.state === 'loading' || last === undefined) return;
		setAsked(last);
		setDrawn(null);
		more.onLoad();
	};
	return { list, drawn, load };
}

/** a hidden one reads Hidden whatever its lifecycle, since that is what a visitor gets. */
function statusOf({ hidden, status }: SupporterPageRow) {
	if (hidden) return { tone: 'attention', children: 'Hidden' } as const;
	if (status === 'live') return { tone: 'done', children: STATUS_WORDS.live } as const;
	if (status === 'ended') return { tone: 'note', children: STATUS_WORDS.ended } as const;
	return { children: STATUS_WORDS.pending };
}

function SupporterCampaign({
	page,
	pressId,
	endPressId,
	busy,
	landed,
	refusal,
	onHidePress,
	onEndPress,
	onShow
}: {
	readonly page: SupporterPageRow;
	/** the id this row's Hide or Show again is drawn under, whichever of the two stands. */
	readonly pressId: string;
	/** the id this row's End button is drawn under while live. */
	readonly endPressId: string;
	readonly busy: boolean;
	/** which way this row's last press landed, standing until its next press goes out. */
	readonly landed: Landed | null;
	readonly refusal: string | null;
	readonly onHidePress: () => void;
	readonly onEndPress: () => void;
	readonly onShow: (body: FormData) => void;
}) {
	const ids = useId();
	const titleId = `${ids}-title`;
	const refusalId = `${ids}-refusal`;
	// the press's face says a Hide or Show landing for a moment, keyed on the landing that changed:
	// rows land on their own, so each runs its own moment. End leaves the row rather than flipping
	// Hide/Show again, so it is announced in the status region instead.
	const [moment, setMoment] = useState<'hidden' | 'shown' | null>(null);
	const [seen, setSeen] = useState(landed);
	if (landed !== seen) {
		setSeen(landed);
		if (landed === 'hidden' || landed === 'shown') setMoment(landed);
	}
	useEffect(() => {
		if (moment === null) return;
		const over = setTimeout(() => setMoment(null), CONFIRMATION_MS);
		return () => clearTimeout(over);
	}, [moment]);
	const held = busy || moment !== null;
	const face =
		moment !== null ? (
			<StatusWord register="momentary">{LANDED_WORDS[moment]}</StatusWord>
		) : page.hidden ? (
			'Show again'
		) : (
			'Hide'
		);
	const pressProps = {
		className: moment !== null ? 'adm-saidpress' : undefined,
		mark: moment !== null ? undefined : page.hidden ? 'eye' : 'eye-off',
		id: pressId,
		'aria-labelledby': `${pressId} ${titleId}`,
		'aria-busy': busy || undefined,
		'aria-disabled': held || undefined,
		'aria-describedby': refusal === null ? undefined : refusalId
	} as const;
	return (
		<CampaignRow
			nameId={titleId}
			name={page.title}
			image={page.photo}
			status={statusOf(page)}
			byline={`by ${page.supporterName} (${page.supporterEmail})`}
			raisedMinor={page.raisedMinor}
			goalMinor={page.goalMinor}
			currency={page.currency}
			ends={
				page.status === 'ended' ? (
					page.endedOn ? (
						<>
							Ended <time dateTime={page.endedOn}>{dayWords(page.endedOn)}</time>
						</>
					) : page.endedAt === null ? null : (
						<>
							Ended <LocalTime at={page.endedAt} style="us-day" />
						</>
					)
				) : page.endsOn ? (
					<>
						Ends <time dateTime={page.endsOn}>{dayWords(page.endsOn)}</time>
					</>
				) : null
			}
			actions={
				<>
					<ViewCampaign name={page.title} href={page.viewHref} />
					{page.hidden ? (
						<form
							method="post"
							onSubmit={(event: FormEvent<HTMLFormElement>) => {
								event.preventDefault();
								if (!held) onShow(new FormData(event.currentTarget));
							}}
						>
							<input {...whichForm(SUPPORTER_PAGES_FORMS.show)} />
							<input type="hidden" name={PAGE_ID_FIELD} value={page.id} />
							<Button type="submit" {...pressProps}>
								{face}
							</Button>
						</form>
					) : (
						<Button
							type="button"
							aria-haspopup="dialog"
							{...pressProps}
							onClick={() => {
								if (!held) onHidePress();
							}}
						>
							{face}
						</Button>
					)}
					{page.status === 'live' ? (
						<Button
							type="button"
							variant="danger-outline"
							aria-haspopup="dialog"
							id={endPressId}
							aria-labelledby={`${endPressId} ${titleId}`}
							aria-busy={busy || undefined}
							aria-disabled={held || undefined}
							onClick={() => {
								if (!held) onEndPress();
							}}
						>
							End
						</Button>
					) : null}
				</>
			}
			refusal={
				<Refusal className="adm-campaign__refusal" id={refusalId}>
					{refusal}
				</Refusal>
			}
		/>
	);
}

function HideConfirm({
	page,
	busy,
	refusal,
	cancelRef,
	rowPress,
	onHide,
	onCancel
}: {
	readonly page: SupporterPageRow;
	readonly busy: boolean;
	readonly refusal: string | null;
	readonly cancelRef: RefObject<HTMLButtonElement | null>;
	/**
	 * the id of the row's Hide or Show again. a landed Hide redraws that row with Show again in Hide's
	 * place, so the press that opened this is gone when it comes down, and focus goes to the one
	 * standing under the same id then.
	 */
	readonly rowPress: string;
	readonly onHide: (body: FormData) => void;
	readonly onCancel: () => void;
}) {
	const ids = useId();
	const noteId = `${ids}-note`;
	const [note, setNote] = useState('');
	// the note's rule is checked first on Hide campaign, then on every change once it has failed.
	const [checked, setChecked] = useState(false);
	const problem = (value: string) => {
		const read = SUPPORTER_HIDE_INPUT.safeParse({ note: value });
		return read.success ? null : (read.error.issues[0]?.message ?? null);
	};
	const error = checked ? problem(note) : null;
	// read by the Modal as the card comes down, so it is whichever press stands in the row by then.
	const rowPressNow = {
		get current() {
			return document.getElementById(rowPress);
		}
	};
	return (
		<form
			method="post"
			noValidate
			onSubmit={(event: FormEvent<HTMLFormElement>) => {
				event.preventDefault();
				if (busy) return;
				setChecked(true);
				if (problem(note) !== null) {
					document.getElementById(noteId)?.focus();
					return;
				}
				onHide(new FormData(event.currentTarget));
			}}
		>
			<input {...whichForm(SUPPORTER_PAGES_FORMS.hide)} />
			<input type="hidden" name={PAGE_ID_FIELD} value={page.id} />
			<Modal
				alert
				busy={busy}
				title="Hide this campaign?"
				commit="Hide campaign"
				commitProps={{
					type: 'submit',
					'aria-busy': busy || undefined,
					'aria-disabled': busy || undefined
				}}
				refusal={<Refusal className="adm-dialog__refusal--ink">{refusal}</Refusal>}
				cancel="Cancel"
				cancelProps={{
					type: 'button',
					ref: cancelRef,
					'aria-disabled': busy || undefined,
					onClick: () => {
						if (!busy) onCancel();
					}
				}}
				initialFocus={cancelRef}
				fallbackFocus={rowPressNow}
				onDismiss={() => {
					if (!busy) onCancel();
				}}
			>
				<blockquote className="adm-quote">
					<p>{page.title}</p>
					<p className="adm-quote__by">{page.supporterName}</p>
					<p className="adm-quote__by">{formatMinor(page.raisedMinor, page.currency)} raised</p>
				</blockquote>
				<p className="adm-prose">
					Visitors get the same page a mistyped address gets, and it stops taking gifts. The gifts
					already given stay in your records, and {page.supporterName} can still see it.
				</p>
				{page.status === 'ended' ? (
					<input type="hidden" name="note" value="" />
				) : (
					<Field
						as="textarea"
						id={noteId}
						name="note"
						label="Note for the supporter"
						optional
						placeholder="Please replace the photo."
						value={note}
						error={error}
						onChange={(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
							setNote(event.currentTarget.value)
						}
					/>
				)}
			</Modal>
		</form>
	);
}

function EndConfirm({
	page,
	busy,
	refusal,
	cancelRef,
	endPress,
	rowPress,
	onEnd,
	onCancel
}: {
	readonly page: SupporterPageRow;
	readonly busy: boolean;
	readonly refusal: string | null;
	readonly cancelRef: RefObject<HTMLButtonElement | null>;
	readonly endPress: string;
	readonly rowPress: string;
	readonly onEnd: (body: FormData) => void;
	readonly onCancel: () => void;
}) {
	const ids = useId();
	const messageId = `${ids}-message`;
	const [message, setMessage] = useState('');
	// the message's rule is checked first on End campaign, then on every change once it has failed.
	const [checked, setChecked] = useState(false);
	const problem = (value: string) => {
		const read = SUPPORTER_END_INPUT.safeParse({ message: value });
		return read.success ? null : (read.error.issues[0]?.message ?? null);
	};
	const error = checked ? problem(message) : null;
	// returns focus to End on cancel, or to Hide/Show again once a landed End removes the End button.
	const fallbackNow = {
		get current() {
			return document.getElementById(endPress) ?? document.getElementById(rowPress);
		}
	};
	return (
		<form
			method="post"
			noValidate
			onSubmit={(event: FormEvent<HTMLFormElement>) => {
				event.preventDefault();
				if (busy) return;
				setChecked(true);
				if (problem(message) !== null) {
					document.getElementById(messageId)?.focus();
					return;
				}
				onEnd(new FormData(event.currentTarget));
			}}
		>
			<input {...whichForm(SUPPORTER_PAGES_FORMS.end)} />
			<input type="hidden" name={PAGE_ID_FIELD} value={page.id} />
			<Modal
				alert
				busy={busy}
				title="End this campaign?"
				danger="End campaign"
				dangerProps={{
					type: 'submit',
					'aria-busy': busy || undefined,
					'aria-disabled': busy || undefined
				}}
				refusal={<Refusal className="adm-dialog__refusal--ink">{refusal}</Refusal>}
				cancel="Cancel"
				cancelProps={{
					type: 'button',
					ref: cancelRef,
					'aria-disabled': busy || undefined,
					onClick: () => {
						if (!busy) onCancel();
					}
				}}
				initialFocus={cancelRef}
				fallbackFocus={fallbackNow}
				onDismiss={() => {
					if (!busy) onCancel();
				}}
			>
				<p className="adm-prose">
					{page.title} stops taking gifts and can’t be reopened. We’ll email {page.supporterName}.
				</p>
				<Field
					as="textarea"
					id={messageId}
					name="message"
					label={`Message to ${page.supporterName}`}
					optional
					value={message}
					error={error}
					onChange={(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
						setMessage(event.currentTarget.value)
					}
				/>
			</Modal>
		</form>
	);
}
