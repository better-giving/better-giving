import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { Field } from '@better-giving/operator/components/forms/Field';
import { SelectWithNote } from '@better-giving/operator/components/forms/SelectWithNote';
import { Column, Stack } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { useToast } from '@better-giving/operator/components/status/Toasts';
import { getFormProps } from '@conform-to/react';
import { type MouseEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Form, href, type ShouldRevalidateFunctionArgs } from 'react-router';
import { uuidv7 } from 'uuidv7';
import { ScreenHeading } from '$lib/admin/crumbs';
import { batchesFrom, useLoadMore } from '$lib/admin/load-more';
import { localDay } from '$lib/admin/local-day';
import { screenTitle } from '$lib/admin/screen-title';
import { formPress, UNREACHED } from '$lib/admin/unreached';
import {
	type AdminActionData,
	boxProps,
	resultFor,
	useAdminForm,
	whichForm
} from '$lib/admin/use-admin-form';
import { useSending } from '$lib/admin/use-sending';
import { FORM_CURRENCY, readAmount } from '$lib/forms/amounts';
import { defineForm, WHICH_FORM } from '$lib/forms/definition';
import {
	CORRECTION_FIELD_LABELS,
	CORRECTION_INPUT,
	readAccountingDate
} from '$lib/ledger/input-schema';
import { ENTRY_SOURCE_LABELS } from '$lib/ledger/sources';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { postableIdFromSubmitted } from '$lib/server/db/accounts';
import { postCorrection } from '$lib/server/books/correct';
import { ACCOUNT_LABELS, listedEntry } from '$lib/server/ledger/listed';
import {
	type EntryGroupBatch,
	type EntryGroupListRow,
	findEntryGroup,
	listEntryGroups
} from '$lib/server/ledger/queries';
import { database } from '../context';
import type { Route } from './+types/_app.admin.books';

// the books: the journal entries a deployment has posted, and the one way a human posts one.
//
// until this screen there was no way to write a correcting entry at all — every caller of
// `post()` in `$lib/server/ledger/posting.ts` was on the settlement path. that matters because
// CLAUDE.md settles every cross-row invariant in this system with a compensating entry rather than
// a rollback: a refund past what was received, a fee Stripe published too late to post, a lost race
// between two writes. this is where those are answered.
//
// **the form states one amount, an account it comes out of and an account it goes into**, which is
// what makes the entry balanced by construction: the same figure is used on both sides, so there is
// no arithmetic here for anyone to get wrong and no arm on which `post()`'s sums-to-zero rejection
// is reachable. a correction that needs three lines is a decision to widen this screen out loud.
//
// the entries are the page, and they are every entry rather than the corrections: a correction is
// aimed at what the settlement path already posted, so the entry it answers is what an operator
// comes here to read first. posting one is a press in the heading that opens a window over the list.
//
// **the way out of these books is not here.** the accountant's file is asked for on
// ./_app.admin.donations.export.tsx, under Donations, because that is where the operator asking for it
// comes from — what it holds is every entry the range covers, the corrections posted here included.
//
// **a correction keeps one posting id until the books have answered for it.** the window posts under
// the id it opened with, so a second press of the same correction reaches `entry_group_source_idx`
// under the same pair and is refused there. a try whose answer never came back may have been posted
// all the same, so its id and its boxes outlive the window that sent them (`Held` below).
//
// this file is deliberately thin. what a box may hold is `$lib/ledger/input-schema.ts`, what a
// correction *is* — the source type, the currency, the sign convention and the one `batch()` — is
// `$lib/server/books/correct.ts`, and what the entries are is `$lib/server/ledger/queries.ts`; the
// only job here is turning a request into one and a failure into the other. that split is the one
// every other write route on this dashboard is under (`createContact`, `createForm`), and it is
// what keeps a second poster — a backfill, a repair script — from copying the sign
// convention out of a screen.

const CORRECTION_ID = 'correction';

/**
 * the correction form, stated once for the action that reads a body against it and the screen that
 * submits to it. the id is a literal and never derived — see `$lib/server/conform.ts`'s header.
 */
const CORRECTION_FORM = defineForm({ id: CORRECTION_ID, schema: CORRECTION_INPUT });

/** where Load more asks for the entries past the ones drawn. */
const MORE = href('/admin/books/more');

/**
 * what a write that failed says, keyed to no box.
 *
 * it does not claim nothing was recorded, because it cannot know: a `batch()` that commits and then
 * loses the connection is indistinguishable from one that never ran, and a sentence promising an
 * empty ledger would send the operator to post the correction a second time. what makes pressing
 * again safe is the id the window is holding — the same pair reaches
 * `entry_group_source_idx`, which is what refuses the second write rather than duplicating it.
 */
const WRITE_FAILED =
	'This correction may not have been posted. Retry with the same details to avoid a duplicate.';

/**
 * what a press is told when the id it carried already stands for a different correction: an earlier
 * try whose answer never came back was posted after all, and the boxes have changed since.
 *
 * nothing this press asked for was written, and the id that comes back with it is a fresh one, so
 * pressing again posts the boxes as they are, beside the one already there.
 */
const ID_HELD =
	'The previous correction was posted with different details. Try again only if you want to post another correction.';
const ID_HELD_STATUS = 409;

/**
 * what an account id the seeded chart does not answer to is told, and it is one sentence for both
 * ways in.
 *
 * `postableIdFromSubmitted` answers `null` for "no such account" and for "that account is a rollup"
 * alike, and neither is something an operator can act on differently: both mean the choice on the
 * screen is stale, and reloading is the whole of the fix. the only ways here are a tab left open
 * across a release that changed the chart and a hand-built body.
 */
const NO_SUCH_ACCOUNT =
	'That account is not one this deployment can post to. Reload the page and choose again.';

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Books';

/** the blank a picker opens on, so no account is chosen by the picker falling to the first one. */
const CHOOSE_ACCOUNT = { value: '', label: 'Choose an account' };

/** the press that opens the window, which is where focus goes back to as it closes. */
const POST_ID = 'books-post-correction';

/**
 * what each column of the entry list is worth, in the order an operator reads a row.
 *
 * the first is the row's own header, and the plane pins it to the leading edge while it leaves
 * room for the other columns (`DataTable`): an entry carries no name and no visible id, so the day
 * it is dated is what identifies it in a list ordered by that same day. `DataTable` decides that
 * from position — the first column is the `th` — so the order here is the arrangement and not only
 * the sequence.
 *
 * `Movement` and `Note` are two columns and not one line: the movement is what the ledger says and
 * the note is what a person wrote about it, and folding them together would make the entry's own
 * figures read as prose somebody typed.
 */
const COLUMNS = [
	{ key: 'dated', label: 'Dated', kind: 'date' },
	{ key: 'why', label: 'Why' },
	{ key: 'movement', label: 'Movement' },
	{ key: 'note', label: 'Note' }
] as const;

/** the boxes a correction is typed into, which is every one it posts besides the id. */
type CorrectionBoxes = Record<'occurred_on' | 'amount' | 'out_of' | 'into' | 'note', string>;

/** what the boxes of `form` hold, as the text a submit would carry. */
function boxesOf(form: HTMLFormElement): CorrectionBoxes {
	const values = new FormData(form);
	const text = (name: string) => String(values.get(name) ?? '');
	return {
		occurred_on: text('occurred_on'),
		amount: text('amount'),
		out_of: text('out_of'),
		into: text('into'),
		note: text('note')
	};
}

/**
 * the id a window posts under, and what the last try under it said where nothing is known of it.
 *
 * the id is let go by a known answer about it and by nothing else: posted or already posted, which
 * close the window, or the refusal that says it stands for a different correction. a refusal of the
 * boxes wrote nothing and says nothing about a try before it, and an edit is no answer at all — the
 * first try may be in the books, and the same id is what makes the books say so.
 */
type Held = { readonly id: string; readonly unconfirmed: string | null };

/** a correction whose window was closed before anything was known of it. */
type Unconfirmed = {
	readonly id: string;
	readonly unconfirmed: string;
	readonly boxes: CorrectionBoxes;
};

function heldAfter(held: Held, answer: AdminActionData): Held {
	// matched on the id, so an answer about an earlier one releases nothing.
	if (answer?.releasedId === held.id && typeof answer.freshId === 'string') {
		return { id: answer.freshId, unconfirmed: null };
	}
	const says = resultFor(CORRECTION_FORM, answer)?.error?.['']?.[0];
	return says === WRITE_FAILED || says === UNREACHED ? { ...held, unconfirmed: says } : held;
}

/**
 * whether the entry the books hold under an id is the correction a press submitted.
 *
 * what the refused duplicate is checked against before it is answered as already posted: the day,
 * the note, and the one figure out of one account and into the other.
 */
function isSubmitted(
	found: EntryGroupListRow,
	submitted: {
		readonly occurredAt: Date;
		readonly amountMinor: number;
		readonly outOf: string;
		readonly into: string;
		readonly note: string;
	}
): boolean {
	const moves = (accountId: string, amountMinor: number) =>
		found.lines.some((l) => l.accountId === accountId && l.amountMinor === amountMinor);
	return (
		found.occurredAt.getTime() === submitted.occurredAt.getTime() &&
		found.memo === submitted.note &&
		found.lines.length === 2 &&
		moves(submitted.into, submitted.amountMinor) &&
		moves(submitted.outOf, -submitted.amountMinor)
	);
}

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context }: Route.LoaderArgs) {
	const db = context.get(database);

	// a list that could not be read is `null` rather than a failed screen: a correction names no row
	// of it and posts without it, and an operator whose books will not list is the one most
	// likely to need to post a correction. `null` and never `[]`, which the table would draw as
	// books nothing has been posted to.
	let books: EntryGroupBatch | null = null;
	try {
		books = await listEntryGroups(db);
	} catch (e) {
		// the diagnostic lives on the loader for the reason /admin/donors's does: this is where an
		// unapplied migration actually surfaces.
		console.error('reading the books failed:', e);
	}

	return {
		// off the seeded chart with no read, so the pickers stand whether or not the list could be
		// read.
		accounts: [...ACCOUNT_LABELS].map(([value, label]) => ({ value, label })),
		// the id the next correction is posted under, minted here rather than in the action — see
		// `source_id` in `$lib/ledger/input-schema.ts` for what it buys and `Held`
		// for when the screen keeps an earlier one instead.
		sourceId: uuidv7(),
		entries: books === null ? null : books.groups.map(listedEntry),
		// the cursor past these entries, which ./_app.admin.books.more.ts reads the next ones after:
		// null where they are the whole books.
		next: books?.next ?? null
	};
}

/**
 * a correction, which every member may post.
 *
 * **the request body is read exactly once, here, by the action that owns it** — `parseForm` is
 * what reads what it returns, and nothing above this route may.
 */
export async function action({ context, request }: Route.ActionArgs) {
	const body = await request.formData();
	submittedForm(body, [CORRECTION_ID]);
	// every box this form states has to arrive, and the two sharp ones are the pickers: absent, a
	// `<select>`'s value would be whatever the schema stood in, and a correction would move money
	// between two accounts nobody chose. `$lib/server/conform.ts`'s header is where that is argued.
	const submission = parseForm(body, CORRECTION_FORM);
	if (!submission.ok) return invalid(400, submission.reject());

	// the door an account id off the wire goes through, and there is no other — `$lib/server/db/postable.ts`
	// enumerates the ways to the brand. it is what stops a rollup reaching `post()`, which would make
	// every report over that subtree double-count silently and permanently, because the ledger is
	// append-only.
	const outOf = postableIdFromSubmitted(submission.value.out_of);
	const into = postableIdFromSubmitted(submission.value.into);
	if (outOf === null || into === null) {
		// both boxes at once where both are stale, so a reload is one round trip rather than two.
		return invalid(
			400,
			submission.reject({
				fieldErrors: {
					...(outOf === null ? { out_of: [NO_SUCH_ACCOUNT] } : {}),
					...(into === null ? { into: [NO_SUCH_ACCOUNT] } : {})
				}
			})
		);
	}

	// the figure and the day come out of the same two calls the schema's checks already made, read
	// for the value this time instead of for the sentence — the arrangement `parseFormGiving` in
	// `$lib/server/forms/form-input.ts` is under, and the reason neither rule is spelled twice.
	const money = readAmount(submission.value.amount, FORM_CURRENCY);
	const dated = readAccountingDate(submission.value.occurred_on);
	if (money.minor === null || dated.at === null) {
		// unreachable past the schema, whose checks abort on exactly these two reads. it is the
		// narrowing rather than a second rule, and it answers with the sentences those checks
		// produced — so a path added above this line that *can* reach it cannot answer with a form
		// marked refused and nothing written under any box.
		return invalid(
			400,
			submission.reject({
				fieldErrors: {
					...(money.problem === null ? {} : { amount: [money.problem] }),
					...(dated.problem === null ? {} : { occurred_on: [dated.problem] })
				}
			})
		);
	}

	// the handle is taken here rather than at the top of the action: nothing above this line needs
	// a database, so a submission the rules refused is answered without one being reached for.
	const db = context.get(database);
	const sourceId = submission.value.source_id;

	let posted: Awaited<ReturnType<typeof postCorrection>>;
	try {
		posted = await postCorrection(db, {
			sourceId,
			occurredAt: dated.at,
			amountMinor: money.minor,
			outOf,
			into,
			note: submission.value.note
		});
	} catch (e) {
		// nothing here is a user error — every rule has passed and both accounts are the chart's own
		// — so this is the write itself failing. the cause goes to the log; the page gets a fixed
		// string, keyed to no box, because a write that failed is not something an operator can fix
		// by editing an input.
		console.error('posting a correction failed:', e);
		return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
	}
	if (posted.ok) return { outcome: { kind: 'posted' as const, sourceId } };

	// logged because it is the only signal anywhere that the guard fired: a run of these is a
	// screen re-submitting, which is a thing to read in a log.
	console.info('a correction was presented twice under one id:', sourceId);

	// what the books hold under this id, which is the earlier press's entry and is checked against
	// what this one asked for. where it cannot be read nothing is known about these boxes, so the
	// press is answered as a write whose outcome is unknown and never as already posted.
	let found: EntryGroupListRow | null = null;
	try {
		found = await findEntryGroup(db, 'adjustment', sourceId);
	} catch (e) {
		console.error('reading back a posted correction failed:', e);
	}
	if (found === null) return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));

	// a press that presents the id over a different correction is refused rather than answered as
	// already posted, which would tell the operator a correction is in the books that nothing wrote.
	if (
		!isSubmitted(found, {
			occurredAt: dated.at,
			amountMinor: money.minor,
			outOf,
			into,
			note: submission.value.note
		})
	) {
		return invalid(ID_HELD_STATUS, submission.reject({ formErrors: [ID_HELD] }), {
			freshId: uuidv7(),
			releasedId: sourceId
		});
	}
	return { outcome: { kind: 'already_posted' as const, sourceId } };
}

/**
 * a press whose request never reached the server, answered in the browser as the refusal of the
 * form that was pressed rather than with the error boundary ($lib/admin/unreached.ts).
 */
export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

/**
 * a refused correction can point at a previous posting the list does not hold yet.
 */
export function shouldRevalidate({
	formData,
	actionStatus,
	defaultShouldRevalidate
}: ShouldRevalidateFunctionArgs) {
	const pressed = formData?.get(WHICH_FORM);
	if (pressed === CORRECTION_ID && actionStatus === ID_HELD_STATUS) return true;
	return defaultShouldRevalidate;
}

/** what the page says of a correction that is in the books. */
const LANDED_WORDS = {
	posted: 'Correction posted',
	already_posted: 'Correction already in the books'
} as const;
type Outcome = { readonly kind: keyof typeof LANDED_WORDS; readonly sourceId: string };

/**
 * the id a window opens on for a new correction: the last load's, or the fresh one where the books
 * have just let that one go and the load that replaces it is not in yet.
 */
function opensOn(minted: string, answer: AdminActionData): string {
	return answer?.releasedId === minted && typeof answer.freshId === 'string'
		? answer.freshId
		: minted;
}

/** the id an answer says the books hold a correction under, or null where it says so of none. */
function booksHold(answer: Route.ComponentProps['actionData']): string | null {
	if (!answer) return null;
	if ('outcome' in answer) return answer.outcome.sourceId;
	return 'releasedId' in answer && typeof answer.releasedId === 'string' ? answer.releasedId : null;
}

export default function Books({ loaderData, actionData }: Route.ComponentProps) {
	const [posting, setPosting] = useState(false);
	const [unconfirmed, setUnconfirmed] = useState<Unconfirmed | null>(null);
	const show = useToast();
	const closeWindow = useCallback((left: Unconfirmed | null) => {
		setPosting(false);
		setUnconfirmed(left);
	}, []);
	const onLanded = useCallback(
		({ kind }: Outcome) => {
			closeWindow(null);
			show(LANDED_WORDS[kind]);
		},
		[closeWindow, show]
	);

	// the last correction the books said they hold, kept past its answer. it may be dated among the
	// entries already read, so each one starts the list over.
	const inBooks = booksHold(actionData);
	const [landed, setLanded] = useState(inBooks ?? '');
	if (inBooks !== null && inBooks !== landed) setLanded(inBooks);
	const { rows: entries, more } = useLoadMore({
		rows: loaderData.entries ?? [],
		next: loaderData.next,
		under: landed,
		read: batchesFrom(MORE, '')
	});
	const count = entries.length;

	return (
		<Column wide>
			<ScreenHeading
				title={SCREEN_TITLE}
				primary={
					<div className="adm-headpress">
						<Button
							variant="primary"
							mark="plus"
							id={POST_ID}
							aria-haspopup="dialog"
							onClick={() => setPosting(true)}
						>
							Post correction
						</Button>
					</div>
				}
			/>

			{loaderData.entries === null ? (
				// attention and not blocker: a correction still posts, and what is missing is the list — a
				// list that could not be read is never drawn as one with nothing in it.
				<Banner tone="attention" word="Entries could not be read" />
			) : (
				// the table sits in the column directly, and nothing wraps it: a plain element between
				// the column and the plane is one the column can never make narrower than the whole
				// table (./_app.admin.donations._index.tsx argues it at length).
				<DataTable
					// with rows, how many the table holds, which is what names it. with none, the screen's
					// own noun, which `DataTable` gives the plane as its name.
					caption={
						count === 0
							? 'Entries'
							: `${more === null ? '' : 'Showing '}${count} ${count === 1 ? 'entry' : 'entries'}`
					}
					more={more}
					columns={COLUMNS}
					rows={entries.map((e) => ({
						// the entry's own id, which keys the row and is never rendered — no column is
						// keyed `id`. keying by position instead hands two rows that swap places each
						// other's cells.
						id: e.id,
						cells: {
							dated: <time dateTime={e.datedOn}>{e.datedOn}</time>,
							why: ENTRY_SOURCE_LABELS[e.source],
							movement: (
								<ul>
									{/* by position: a gift to one fund twice over writes the same line twice. */}
									{e.movement.map((line, index) => (
										<li key={index}>{line}</li>
									))}
								</ul>
							),
							// a cell with nothing in it is dashed and set in the muted ink by the table
							// itself, which is why this reaches for no fallback.
							note: e.memo
						}
					}))}
					empty="Nothing has been posted to the books yet."
				/>
			)}

			{posting ? (
				<CorrectionCard
					accounts={loaderData.accounts}
					sourceId={opensOn(loaderData.sourceId, actionData)}
					left={unconfirmed}
					actionData={actionData}
					onLanded={onLanded}
					onClose={closeWindow}
				/>
			) : null}
		</Column>
	);
}

/** the window a correction is typed into and posted from, which stands until the books take it. */
function CorrectionCard({
	accounts,
	sourceId,
	left,
	actionData,
	onLanded,
	onClose
}: {
	readonly accounts: LoaderData['accounts'];
	/** the id a new correction goes under. */
	readonly sourceId: string;
	/** the correction the last window left with nothing known of it, which this one goes on with. */
	readonly left: Unconfirmed | null;
	readonly actionData: Route.ComponentProps['actionData'];
	readonly onLanded: (outcome: Outcome) => void;
	readonly onClose: (left: Unconfirmed | null) => void;
}) {
	// the answer on the page as the window opens is an earlier window's.
	const [stale] = useState(() => actionData);
	const answer = actionData === stale ? undefined : actionData;
	const [held, setHeld] = useState<Held>(() => left ?? { id: sourceId, unconfirmed: null });
	const [heard, setHeard] = useState(answer);
	if (answer !== heard) {
		setHeard(answer);
		setHeld(heldAfter(held, answer));
	}

	// read once: a seed that changes under a form puts its boxes back on it. the day is the
	// operator's own, read as the window opens, which only a browser does: a server's would be its
	// own zone's.
	const [seed] = useState<Partial<CorrectionBoxes>>(
		() => left?.boxes ?? { occurred_on: localDay(new Date()) }
	);
	const [form, fields] = useAdminForm(CORRECTION_FORM, answer, { defaultValue: seed });
	const { sending, postingOnce } = useSending(CORRECTION_FORM, actionData);
	const boxes = useRef<HTMLFormElement>(null);

	const outcome = answer && 'outcome' in answer ? answer.outcome : null;
	const landed = !sending && outcome?.sourceId === held.id ? outcome : null;
	useEffect(() => {
		if (landed !== null) onLanded(landed);
	}, [landed, onLanded]);

	// what a try is told as a whole. the sentences about the boxes are each field's own, with one
	// exception: the hidden box has no control to sit under, so its refusal is read as the form's.
	const errors = resultFor(CORRECTION_FORM, answer)?.error;
	const refusal = errors?.['']?.[0] ?? errors?.source_id?.[0] ?? held.unconfirmed;

	function close() {
		if (sending) return;
		const { id, unconfirmed } = held;
		onClose(
			unconfirmed === null || boxes.current === null
				? null
				: { id, unconfirmed, boxes: boxesOf(boxes.current) }
		);
	}

	const options = [CHOOSE_ACCOUNT, ...accounts];
	return (
		<Form ref={boxes} method="post" preventScrollReset {...postingOnce(getFormProps(form))}>
			<input type="hidden" name={fields.source_id.name} value={held.id} />
			<input {...whichForm(CORRECTION_FORM.id)} />
			<Modal
				title="Post correction"
				size="sm"
				actions="primary-last"
				busy={sending}
				commit="Post correction"
				commitProps={{
					type: 'submit',
					'aria-disabled': sending || undefined,
					'aria-busy': sending || undefined,
					onClick: (event: MouseEvent<HTMLButtonElement>) => {
						if (sending) event.preventDefault();
					}
				}}
				// taken down while a try is out, so the same refusal twice is said twice.
				refusal={
					refusal && !sending ? (
						// a write whose outcome could not be read is not called not posted: it may have
						// landed and lost its answer, which is what the sentence itself says.
						<Banner
							tone="blocker"
							word={refusal === held.unconfirmed ? 'Not confirmed' : 'Not posted'}
						>
							{refusal}
						</Banner>
					) : null
				}
				cancel="Cancel"
				cancelProps={{ type: 'button', 'aria-disabled': sending || undefined, onClick: close }}
				onDismiss={close}
				initialFocus={{
					get current() {
						return document.getElementById(fields.occurred_on.id);
					}
				}}
				fallbackFocus={{
					get current() {
						return document.getElementById(POST_ID);
					}
				}}
			>
				<Stack>
					<p className="adm-prose">
						A correction can’t be undone. To fix a mistake in one, post another.
					</p>
					<div className="adm-pair adm-pair--side">
						<Field
							label={CORRECTION_FIELD_LABELS.occurred_on}
							type="date"
							{...boxProps(fields.occurred_on)}
						/>
						<Field
							label={CORRECTION_FIELD_LABELS.amount}
							inputMode="decimal"
							{...boxProps(fields.amount)}
						/>
					</div>
					{/* a row each: half the window is narrower than an account's name. */}
					<SelectWithNote
						label={CORRECTION_FIELD_LABELS.out_of}
						options={options}
						{...boxProps(fields.out_of)}
					/>
					<SelectWithNote
						label={CORRECTION_FIELD_LABELS.into}
						options={options}
						{...boxProps(fields.into)}
					/>
					{/* required: a correcting entry is the one kind no record explains, so what is written
					    here is the whole of what the books say about why it exists. */}
					<Field
						label={CORRECTION_FIELD_LABELS.note}
						as="textarea"
						rows={3}
						{...boxProps(fields.note)}
					/>
				</Stack>
			</Modal>
		</Form>
	);
}

type LoaderData = Route.ComponentProps['loaderData'];
