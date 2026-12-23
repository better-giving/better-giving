import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { SaveButton } from '@better-giving/operator/components/controls/SaveButton';
import { ColumnFilter } from '@better-giving/operator/components/data/ColumnFilter';
import type { More } from '@better-giving/operator/components/data/DataTable';
import { FilterChips } from '@better-giving/operator/components/data/FilterChips';
import { Field } from '@better-giving/operator/components/forms/Field';
import { Section } from '@better-giving/operator/components/shell/Layout';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { CONFIRMATION_MS } from '@better-giving/operator/save-state';
import { useSaveState } from '@better-giving/operator/save-state.react';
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
import type { Batch } from '$lib/next-batch';
import { buttonState } from '$lib/admin/save-button-state';
import type { Filtering } from '$lib/admin/table-filters';
import { whichForm } from '$lib/admin/use-admin-form';
import { LocalTime } from '$lib/admin/viewer-time.react';
import { formatMinor } from '$lib/donations/money';
import { PAGE_ID_FIELD, SUPPORTER_PAGES_FORMS } from '$lib/supporters/pages-forms';
import { SUPPORTER_HIDE_INPUT } from '$lib/supporters/input';
import { SUPPORTER_PAGE_STATUS_WORDS as STATUS_WORDS } from '$lib/supporters/page-status';

// the Supporter campaigns tab of the Campaigns screen (/admin/campaigns?tab=supporters): the
// organisation setting that lets supporters start campaigns of their own, then every one they have
// started, newest first, drawn as the organization's own are (../campaign-row.tsx), each with View
// and Hide or Show again.
//
// the Campaigns route owns the reads and the writes. every write is a real `<form method="post">`
// carrying its form's id in the `whichForm` box (`SUPPORTER_PAGES_FORMS`, read by `submittedForm` in
// $lib/server/conform.ts), so the body a callback is handed is the body a browser would post
// without script; the callback is where the route hands it to a fetcher.
//
// the setting is the deployer's (AGENTS.md → Boundaries): a member is drawn the same switch,
// disabled, with the reason as its hint, and no Save. it is read on Save and never applied on a
// flip, which is the registry's own contract for the switch (switch-css.usage.md → Accessibility).
//
// Hide asks first, in a confirm that opens on Cancel so Enter never hides by accident, with an
// optional note the supporter is shown word for word; Show again does not ask, being harmless to
// undo. a landed press reports at the press, which keeps focus: for a moment its face is the words
// saying what happened, then it is the flipped press. a refused Hide is said in the confirm, which
// stays open; a refused Show again is said under its press. the rows come from the route's re-read,
// so a landed press is already drawn in them when its outcome arrives.
//
// the list comes a batch at a time, newest first (../load-more.ts). a re-read after a press does
// not reach the rows past the first batch, so those are drawn with the way their own last press
// landed (`withLanding`).
//
// the empty list, with no filter on, is the registry's state card (state-card-css.usage.md), titled
// by what the setting is, since with supporter campaigns off no list can start.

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
	readonly goalMinor: number;
	readonly raisedMinor: number;
	readonly currency: string;
	readonly status: SupporterPageLifecycle;
	readonly hidden: boolean;
	/** when it ended, an ISO instant; null for one that has not. */
	readonly endedAt: string | null;
};

/** the organisation setting, as the deployer or a member is shown it. */
export type SupporterSetting = {
	/** the stored value. */
	readonly enabled: boolean;
	/** whether this session may change it: the `STAFF_USER_ID` gate. */
	readonly mayChange: boolean;
	/** whether a save is in flight. */
	readonly pending: boolean;
	/** whether the last save landed and nothing has answered since. */
	readonly saved: boolean;
	/** the sentence the last save was refused with; null with none. */
	readonly refused: string | null;
};

/** the route's answer to a row's last press: which way it landed, or why it was refused. */
export type RowOutcome = { readonly landed: 'hidden' | 'shown' } | { readonly refused: string };

/** one row's press: whether it is out, and the answer to the last one; null before any. */
export type RowPress = { readonly pending: boolean; readonly outcome: RowOutcome | null };

export type SupporterPagesProps = {
	readonly setting: SupporterSetting;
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
	/** the setting form's body: its id, and `enabled=on` when on. */
	readonly onSaveSetting: (body: FormData) => void;
	/** a Hide confirmed: its form's id, `page_id`, and `note` (blank for none). */
	readonly onHide: (pageId: string, body: FormData) => void;
	/** Show again: its form's id and `page_id`. */
	readonly onShow: (pageId: string, body: FormData) => void;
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

const SWITCH_LABEL = 'Let supporters start campaigns';
const SWITCH_HINT =
	'Adds a Start a fundraiser card to your Donation page and campaigns, and opens /fundraise. Turning it off stops new campaigns. Ones already live stay live.';
const NOT_YOURS = 'Only whoever runs this server can change this.';

/** what a landed press says at the press, for the moment before it turns back into one. */
const LANDED_WORDS = { hidden: 'Hidden from visitors', shown: 'Showing again' } as const;
type Landed = keyof typeof LANDED_WORDS;

const AT_REST: RowPress = { pending: false, outcome: null };

/**
 * a row past the route's re-read as its last landed press left it: hidden, View goes to the staff
 * preview as `listedRow` in $lib/server/supporters/admin.ts sends a hidden page's; shown again, it
 * is the row as it was read, whose View is the preview where it was read hidden, which draws a
 * page in any state (../../../routes/admin.supporter-pages.$id.preview.tsx).
 */
function withLanding(page: SupporterPageRow, landed: Landed | undefined): SupporterPageRow {
	if (landed === 'hidden') {
		return {
			...page,
			hidden: true,
			viewHref: href('/admin/supporter-pages/:id/preview', { id: page.id })
		};
	}
	return landed === 'shown' ? { ...page, hidden: false } : page;
}

export function SupporterPages({
	setting,
	pages: firstBatch,
	total,
	next,
	presses = {},
	onSaveSetting,
	onHide,
	onShow,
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
	// how each row last landed, wherever it stood when it did: a row a later re-read pushes past its
	// first batch is drawn as it was first read, which the re-read cannot redraw.
	const [heldLandings, setHeldLandings] = useState<Readonly<Record<string, Landed>>>({});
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

	// the confirm, open over one row's page, and whether Hide campaign was pressed in it, so a refusal
	// from before it opened is not said inside it. it stands only over a page still shown: the
	// re-read after a landed Hide draws the row hidden, and that is what takes the confirm down.
	const [confirming, setConfirming] = useState<{
		readonly id: string;
		readonly pressed: boolean;
	} | null>(null);
	const open =
		confirming === null ? undefined : pages.find((p) => p.id === confirming.id && !p.hidden);
	if (confirming !== null && open === undefined) setConfirming(null);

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
			setHeldLandings((held) => ({
				...held,
				...Object.fromEntries(fresh.map((p) => [p.id, landings[p.id] as Landed]))
			}));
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

	const { list, drawn, load } = useArrivals(pages, more);

	return (
		<>
			<SettingCard setting={setting} onSave={onSaveSetting} />
			{/* a filter that matched nothing keeps the filters, which are the way back out of it. */}
			{pages.length === 0 && !filtered ? (
				<EmptyCard enabled={setting.enabled} mayChange={setting.mayChange} />
			) : (
				<>
					<div className="adm-tablelead">
						<p className="adm-tablecaption">
							These are campaigns people started for your nonprofit. You can hide any that shouldn’t
							be public.
						</p>
						<div className="adm-cardfilters">
							{filtering.filters.map((filter) => (
								<ColumnFilter key={filter.param} filter={filter} placement="toolbar" />
							))}
						</div>
						<FilterChips
							className="adm-tablechips"
							chips={filtering.chips}
							onRemove={(chip) =>
								filtering.filters.find((f) => f.param === chip.group)?.onRemove(chip.value)
							}
							onClear={filtering.onClear}
						/>
					</div>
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
									busy={pressOf(p.id).pending}
									landed={landedOf(p.id)}
									refusal={confirming?.id === p.id ? null : refusalOf(p.id)}
									onHidePress={() => setConfirming({ id: p.id, pressed: false })}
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
				</>
			)}
			<p className="adm-vh" role="status">
				{announced === null ? '' : LANDED_WORDS[announced.landed]}
			</p>
			{open === undefined ? null : (
				<HideConfirm
					page={open}
					busy={pressOf(open.id).pending}
					refusal={confirming?.pressed ? refusalOf(open.id) : null}
					cancelRef={cancel}
					rowPress={pressIdOf(open.id)}
					onHide={(body) => {
						setConfirming({ id: open.id, pressed: true });
						onHide(open.id, body);
					}}
					onCancel={() => setConfirming(null)}
				/>
			)}
		</>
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

function SettingCard({
	setting,
	onSave
}: {
	readonly setting: SupporterSetting;
	readonly onSave: (body: FormData) => void;
}) {
	const ids = useId();
	const labelId = `${ids}-label`;
	const hintId = `${ids}-hint`;
	const refusalId = `${ids}-refusal`;

	// the flip is held here until Save, and taken back to the stored value whenever that changes:
	// a landed save, or another session's.
	const [checked, setChecked] = useState(setting.enabled);
	const [stored, setStored] = useState(setting.enabled);
	if (stored !== setting.enabled) {
		setStored(setting.enabled);
		setChecked(setting.enabled);
	}
	const save = useSaveState({
		landed: setting.saved,
		changed: checked !== setting.enabled,
		pending: setting.pending
	});

	const row = (
		<label className="ds-switch-field ds-switch-field-inline">
			<span className="ds-switch-label" id={labelId}>
				{SWITCH_LABEL}
			</span>
			<input
				type="checkbox"
				// biome-ignore lint/a11y/useAriaPropsForRole: a native checkbox carries its checked state itself, and the registry's switch writes no `aria-checked` (switch-css.usage.md).
				role="switch"
				className="ds-switch"
				name="enabled"
				aria-labelledby={labelId}
				aria-describedby={hintId}
				checked={setting.mayChange ? checked : setting.enabled}
				disabled={!setting.mayChange}
				onChange={(event) => setChecked(event.currentTarget.checked)}
			/>
			<span className="ds-switch-hint" id={hintId}>
				{setting.mayChange ? SWITCH_HINT : `${setting.enabled ? 'On' : 'Off'}. ${NOT_YOURS}`}
			</span>
		</label>
	);

	if (!setting.mayChange) return <Section card>{row}</Section>;

	return (
		<form
			method="post"
			aria-labelledby={labelId}
			onSubmit={(event: FormEvent<HTMLFormElement>) => {
				event.preventDefault();
				onSave(new FormData(event.currentTarget));
			}}
		>
			<input {...whichForm(SUPPORTER_PAGES_FORMS.saveSetting)} />
			<Section card>
				{row}
				<div className="adm-actions">
					<SaveButton
						state={buttonState(save)}
						elsewhere=""
						aria-describedby={setting.refused === null ? undefined : refusalId}
					/>
					{/* there before it speaks, so a refusal is announced as it arrives. */}
					<span id={refusalId} role="alert">
						{setting.refused === null || setting.pending ? null : (
							<StatusWord register="momentary" blocked mark="circle-alert">
								{setting.refused}
							</StatusWord>
						)}
					</span>
				</div>
			</Section>
		</form>
	);
}

/** no list yet: why, by what the setting is. a member cannot turn it on, so is told no way to. */
function EmptyCard({
	enabled,
	mayChange
}: {
	readonly enabled: boolean;
	readonly mayChange: boolean;
}) {
	const titleId = useId();
	return (
		<section className="ds-state-card" aria-labelledby={titleId}>
			<h2 className="ds-state-card-title" id={titleId}>
				{enabled ? 'No supporter campaigns yet' : 'Supporter campaigns are off'}
			</h2>
			{enabled ? (
				<p className="ds-state-card-body">
					Campaigns people start for your nonprofit will show up here.
				</p>
			) : mayChange ? (
				<p className="ds-state-card-body">Turn them on above to let supporters start one.</p>
			) : null}
		</section>
	);
}

function SupporterCampaign({
	page,
	pressId,
	busy,
	landed,
	refusal,
	onHidePress,
	onShow
}: {
	readonly page: SupporterPageRow;
	/** the id this row's Hide or Show again is drawn under, whichever of the two stands. */
	readonly pressId: string;
	readonly busy: boolean;
	/** which way this row's last press landed, standing until its next press goes out. */
	readonly landed: Landed | null;
	readonly refusal: string | null;
	readonly onHidePress: () => void;
	readonly onShow: (body: FormData) => void;
}) {
	const ids = useId();
	const titleId = `${ids}-title`;
	const refusalId = `${ids}-refusal`;
	// the press's face says a landing for a moment, keyed on the landing that changed: rows land on
	// their own, so each runs its own moment.
	const [moment, setMoment] = useState<Landed | null>(null);
	const [seen, setSeen] = useState(landed);
	if (landed !== seen) {
		setSeen(landed);
		if (landed !== null) setMoment(landed);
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
				page.endedAt === null ? null : (
					<>
						Ended <LocalTime at={page.endedAt} style="us-day" />
					</>
				)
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
				</>
			}
			refusal={
				// there before it speaks, so the refusal is announced as it arrives.
				<span className="adm-campaign__refusal" id={refusalId} role="alert">
					{refusal === null ? null : (
						<StatusWord register="momentary" blocked mark="circle-alert">
							{refusal}
						</StatusWord>
					)}
				</span>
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
	const refusalId = `${ids}-refusal`;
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
				title="Hide this campaign?"
				commit="Hide campaign"
				commitProps={{
					type: 'submit',
					'aria-busy': busy || undefined,
					'aria-disabled': busy || undefined,
					'aria-describedby': refusal === null ? undefined : refusalId
				}}
				cancel="Cancel"
				cancelProps={{ type: 'button', ref: cancelRef, onClick: onCancel }}
				initialFocus={cancelRef}
				fallbackFocus={rowPressNow}
				onDismiss={onCancel}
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
				{/* there before it speaks, so the refusal is announced as it arrives. */}
				<p className="adm-dialog__refusal adm-dialog__refusal--ink" id={refusalId} role="alert">
					{refusal === null ? null : (
						<StatusWord register="momentary" blocked mark="circle-alert">
							{refusal}
						</StatusWord>
					)}
				</p>
			</Modal>
		</form>
	);
}
