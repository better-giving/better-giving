import { Field } from '@better-giving/operator/components/forms/Field';
import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import type { SectionLock } from '@better-giving/operator/components/forms/LockedSection';
import { RangeSlider } from '@better-giving/operator/components/forms/RangeSlider';
import {
	RepeatingRows,
	type RowControl
} from '@better-giving/operator/components/forms/RepeatingRows';
import { Groups } from '@better-giving/operator/components/shell/Layout';
import {
	type ComponentProps,
	type KeyboardEvent,
	type SyntheticEvent,
	useEffect,
	useRef,
	useState
} from 'react';
import { currencySymbol, formatMinorBrief, minorUnitDigits } from '$lib/donations/money';
import {
	AMOUNT_LABEL_MAX,
	MAX_SUGGESTED_AMOUNTS,
	majorEntry,
	readAmount,
	SUGGESTED_AMOUNTS_HELD,
	suggestedEntries
} from '$lib/forms/amounts';
import { FORM_FIELD_LABELS } from '$lib/forms/fields';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { drawAmountEntry, keyInAmountBox, regroupAmountBox } from '../amount-box';
import { Counter } from '../page-edit/page-fields';
import { heldFor } from '../held-press';
import { type Box, boxErrorId, boxProps, listPress, useHydrated } from '../use-admin-form';
import { BENEFIT_LIMITS, BenefitFields } from './benefit-fields';

// what a donor may give: the amounts a donor is offered as buttons, the two bounds, and what a
// donor gets back for a gift.
//
// one of the group components a donation form's editor mounts, two of them drawn by the page editor
// as well (../page-edit/donation-page-cards.tsx). each takes its own boxes and never a form: the two
// screens hold different statements, and conform's metadata satisfies `Box` in ../use-admin-form.ts
// from either. the card around it is the mounting screen's, and so is the submit.
//
// these fields are one group because the rules between them are: the two bounds being the right way
// round, a suggestion being inside them, and the smallest gift covering what the donor gets back
// are all comparisons, so a screen that saved one of them on its own would be saving against a
// bound it had not read. `parseFormGiving` in `$lib/server/forms/form-input.ts` is the same
// grouping on the other side of the wire.
//
// the amounts are a repeating row editor and not one box holding a list. each row carries its own
// indexed name — `suggested_amounts[0]` — which is the one bracket a submitted body may hold and
// the reason `$lib/server/conform.ts` bounds the index rather than refusing it. adding and removing
// a row are the form's own controls, handed in as button props by the screen that holds the form,
// so this group states no intent of its own and neither screen states the arithmetic twice. they
// are drawn through `listPress` (../use-admin-form.ts), which keeps them from being the form's
// default button: Enter in any box here presses the screen's own submit — the
// card's Save — and never Add.
//
// the rows are the library's `RepeatingRows`
// (packages/operator/src/components/forms/RepeatingRows.jsx), handed those two controls through
// `listPress`, and each row the `key` the form minted for it: a row's id is its position, so the
// key is what keeps a half-typed figure on its own row as rows are removed above it. where focus
// lands after either press is that component's too.
//
// on a form's own screen a row is a pair, the amount and what it does, its label's box named for the
// same position. the form's Remove drops the amount and names no other list, so a label's box is
// kept on its row by that row's `key` and drawn from what it was mounted with (`LabelBox` below): it
// goes with the row, and one below it carries what is typed in it to its new name.
//
// a row is a box with a name of its own, so it is refused under itself. `suggestedAmountsRule` in
// `$lib/forms/input-schema.ts` keys an offending amount to `suggested_amounts[1]`, which is the
// second row's input, and that row draws the sentence under its own box. the one sentence keyed to
// the bare group name is the cap on how many amounts there may be, because a list holding too many
// is a fact about no one row — so this group draws it under the rows, describes the group by it,
// and marks no row with it, which is why it is not handed to `RepeatingRows` as the group's `error`.
//
// the one control that sentence is about is Add, so Add is described by it too, and Add is where
// the cap is kept: once the screen has hydrated, Add is held while the boxes hold
// `MAX_SUGGESTED_AMOUNTS` different amounts, with `SUGGESTED_AMOUNTS_HELD` under it. the count is
// `suggestedEntries`, the one the save takes, read off the boxes as they are typed in — so neither
// a blank box nor a second box holding an amount already counted, however it is written, holds Add,
// as neither adds a tile to what the save would store. before hydration Add is the plain intent
// submit and the row is added, and the save is what refuses the list. a save refused by the cap is
// answered at Add as well — the bare name is on no box, so conform's failed-submit walk focuses
// nothing (`report` in @conform-to/dom's form.js matches a box's `name` and never a button), and
// the group moves focus to Add itself, unless the walk has already moved it to a box some other
// rule refused.
//
// the bounds carry a slider over their two boxes, and it is the one control here that is not a
// box: it moves along `BOUND_STOPS` below, writes the stop a thumb lands on into that thumb's box,
// and follows a box as it is typed in and as the form is reset. it submits nothing, so the boxes
// stay the whole of what the group posts and every rule above reads them exactly as before.
//
// each bound draws its own message, under its own box: `parseFormGiving` keys every sentence to the
// box whose label it names, the two bounds being the right way round included. every box in this
// group is bound the same way, the amounts' rows included.
//
// every box here that takes an amount is a money box (../amount-box.ts): its digits are grouped as
// they are typed, and its seed is drawn grouped in the server markup and after it alike. what is
// posted is the text each box draws, grouped, which `readAmount` in `$lib/forms/amounts.ts` reads on
// both sides of the wire — so a post made without script is the same text.

/**
 * the stops the bounds slider moves along, in major units, lowest first.
 *
 * round amounts rather than an even scale: a thumb one step from $25 is $50 and not $26, because
 * the slider is for finding the size of a bound and the box under it is for the exact figure — and
 * for anything past the last stop, which the slider cannot reach and the box takes as typed.
 */
const BOUND_STOPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000];

/** `BOUND_STOPS` in `currency`'s minor units. */
function ladderFor(currency: string): number[] {
	return BOUND_STOPS.map((major) => major * 10 ** minorUnitDigits(currency));
}

/** the stop nearest `minor` by distance; a tie goes to the lower stop, and past the last is the last. */
function nearestStop(ladder: readonly number[], minor: number): number {
	let nearest = 0;
	for (const [index, stop] of ladder.entries()) {
		if (Math.abs(stop - minor) < Math.abs((ladder[nearest] ?? 0) - minor)) nearest = index;
	}
	return nearest;
}

/**
 * where a thumb stands, and the figure its box holds — which is the stop's own figure unless the box
 * was typed between two stops or past the last.
 */
type Mark = { readonly stop: number; readonly minor: number };

/** the mark a box's text stands for, or `held` where the text is not an amount. */
function markOf(text: string, ladder: readonly number[], currency: string, held: Mark): Mark {
	const { minor } = readAmount(text, currency);
	return minor === null ? held : { stop: nearestStop(ladder, minor), minor };
}

/** both marks read off the two boxes' text, the lower never standing past the upper. */
function marksOf(
	texts: readonly [string, string],
	ladder: readonly number[],
	currency: string,
	held: readonly [Mark, Mark]
): [Mark, Mark] {
	const upper = markOf(texts[1], ladder, currency, held[1]);
	const lower = markOf(texts[0], ladder, currency, held[0]);
	return [{ ...lower, stop: Math.min(lower.stop, upper.stop) }, upper];
}

/** the text in the box `name` inside `within`, or `''` where no such box is there. */
function textIn(within: HTMLFormElement | HTMLFieldSetElement | null, name: string): string {
	const box = within?.elements.namedItem(name);
	return box instanceof HTMLInputElement ? box.value : '';
}

/**
 * writes `text` into a box the way typing would, so every listener on it hears it.
 *
 * the value goes through the platform's own setter rather than `box.value =`, because react keeps
 * its own copy of an input's last value and an assignment updates that copy too — react would then
 * see no change and the box's `onChange` would never fire. conform counts the bubbling `input`,
 * and the save button's dirty reading is conform's own (`useAdminForm` in ../use-admin-form.ts).
 */
function typeInto(box: HTMLInputElement, text: string): void {
	Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box, text);
	box.dispatchEvent(new Event('input', { bubbles: true }));
}

/** a press that changes the rows rather than the record: conform's four attributes, all stated. */
type RowPress = RowControl & { readonly form: string; readonly formNoValidate: boolean };

/**
 * a row press as `RepeatingRows` is handed it: the form's attributes it names the press by, and the
 * type and click `listPress` draws it with, which win.
 */
function drawn(press: RowPress, hydrated: boolean) {
	const as = listPress(press, hydrated);
	return as.type === 'submit' ? { ...press, type: as.type } : { ...press, ...as };
}

/**
 * the box saying what one amount does. seeded once, where it mounts: what the form holds at this
 * position is another row's label after a Remove, and a changed seed redraws a box nobody typed in.
 *
 * its count is drawn only while the text is past the limit. one drawn while the box has focus goes as
 * a press on Add or a Remove takes that focus, and the control moves out from under the press.
 */
function LabelBox({ id, defaultValue, ...field }: ComponentProps<typeof Field> & { id: string }) {
	const [seed] = useState(defaultValue);
	const [text, setText] = useState(String(seed ?? ''));
	const countId = `${id}-count`;
	const count = text.trim().length;
	const over = count > AMOUNT_LABEL_MAX;
	return (
		<div className="adm-stack adm-stack--tight">
			<Field
				{...field}
				id={id}
				placeholder="Feeds a family for a week"
				defaultValue={seed}
				aria-describedby={over ? countId : undefined}
				onChange={(event) => setText(event.currentTarget.value)}
			/>
			{over && <Counter id={countId} count={count} max={AMOUNT_LABEL_MAX} />}
		</div>
	);
}

/** one amount box, plus the identity the form minted for its row when the row appeared. */
type AmountRow = Box & {
	readonly key: string | undefined;
};

type AmountRows = {
	/** the group's own id, which the message under it is named from. */
	readonly id: string;
	/**
	 * the cap on how many amounts there may be, where the last save was refused by it. a fact about
	 * the group and never about a row: every other refusal is keyed to the row that carries the
	 * figure and travels in that row's own `errors`.
	 */
	readonly errors?: string[] | undefined;
	/** one box per amount, in the order a donor sees them. */
	readonly rows: readonly AmountRow[];
	/** what each row's amount does, on a screen that labels them: the box at each position. */
	readonly label?: (index: number) => Box;
	/**
	 * the control that adds an empty row at the end, as the form states it — and the press it is
	 * withheld on, `insertWhenValid` in ../use-admin-form.ts. it is held here at the cap, ahead of
	 * that.
	 */
	readonly add: RowPress;
	/** the control that drops one row, as the form states it for that position. */
	readonly remove: (index: number) => RowPress;
};

/**
 * whether the rows' boxes hold `MAX_SUGGESTED_AMOUNTS` different amounts, by the count the save
 * takes. read off the boxes on every edit, reset and change of rows, since a row's own text is the
 * box's and not this component's. `addId` names a control inside the form.
 */
function useFullAmounts(addId: string, rows: readonly AmountRow[]): boolean {
	const [full, setFull] = useState(false);
	const names = rows.map((row) => row.name).join('\n');
	useEffect(() => {
		const add = document.getElementById(addId);
		const form = add instanceof HTMLButtonElement ? add.form : null;
		if (form === null) return;
		const recount = () => {
			const texts = names.split('\n').map((name) => textIn(form, name));
			setFull(suggestedEntries(texts).length >= MAX_SUGGESTED_AMOUNTS);
		};
		// this listener runs before the box groups the figure typed in it, and a browser fires `reset`
		// before it puts the boxes back, so the count waits for both.
		let settling: ReturnType<typeof setTimeout> | undefined;
		const settle = () => {
			clearTimeout(settling);
			settling = setTimeout(recount, 0);
		};
		recount();
		form.addEventListener('input', settle);
		form.addEventListener('reset', settle);
		return () => {
			form.removeEventListener('input', settle);
			form.removeEventListener('reset', settle);
			clearTimeout(settling);
		};
	}, [addId, names]);
	return full;
}

type FormGivingFieldsProps = {
	/** the two bound boxes, as conform's metadata describes them. */
	readonly boxes: {
		readonly min_minor: Box;
		readonly max_minor: Box;
	};
	/**
	 * what a donor gets back, on a form's own screens. the Donation page's settings leave it out:
	 * `FORM_BENEFIT_FIELDS` in `$lib/forms/input-schema.ts` says why.
	 */
	readonly benefit?: { readonly benefit_description: Box; readonly benefit_value_minor: Box };
	/** what the benefit waits on (./benefit-lock.tsx). */
	readonly benefitLock?: SectionLock | undefined;
	/** the amounts group, which is a list of boxes rather than one. */
	readonly amounts: AmountRows;
	/** the currency the form charges in, whose mark stands before every figure. */
	readonly currency: string;
	/** the group's heading, on a card that heads each of its groups. */
	readonly heading?: 'h3' | undefined;
	readonly homePage?: boolean;
};

export function FormGivingFields({
	boxes,
	benefit,
	benefitLock,
	amounts,
	currency,
	homePage = false,
	heading: Heading
}: FormGivingFieldsProps) {
	const hydrated = useHydrated();
	const capError = amounts.errors?.[0];
	const capErrorId = boxErrorId(amounts.id);
	const addId = `${amounts.id}-add`;
	const noteId = `${amounts.id}-add-note`;
	const full = useFullAmounts(addId, amounts.rows);
	const add = {
		...drawn(amounts.add, hydrated),
		id: addId,
		hidden: homePage && amounts.rows.length >= MAX_SUGGESTED_AMOUNTS,
		...(full ? heldFor(noteId) : {}),
		...(capError ? { 'aria-describedby': capErrorId } : {})
	};
	const suggestedHintId = `${amounts.id}-hint`;

	// every figure drawn here goes through `$lib/forms/amounts.ts`, the module the save is parsed
	// by: the boxes take money the way a fundraiser writes it and the row stores integers.
	//
	// one tile a fundraiser would plausibly offer, written the way a box takes it. one and not three,
	// because there is one box per amount — a placeholder listing three would read as three amounts
	// to type into one box. `majorEntry` and not the padded `majorText`, so the ghost figure is the
	// keystrokes an operator would actually make: `50`, not `50.00`.
	const suggestedExample = majorEntry(5000, currency);

	const symbol = currencySymbol(currency);

	const ladder = ladderFor(currency);
	const stops = ladder.map((minor) => formatMinorBrief(minor, currency));
	const last = ladder.length - 1;

	const bounds = useRef<HTMLFieldSetElement>(null);
	const [marks, setMarks] = useState<[Mark, Mark]>(() =>
		marksOf(
			[boxes.min_minor.defaultValue ?? '', boxes.max_minor.defaultValue ?? ''],
			ladder,
			currency,
			[
				{ stop: 0, minor: ladder[0] ?? 0 },
				{ stop: last, minor: ladder[last] ?? 0 }
			]
		)
	);

	// set from the form's reset until the boxes hold what it put back. the slider's own machine
	// answers a reset by moving the thumbs to where they were at mount, and that is not a thumb an
	// operator moved, so nothing is written into a box for it.
	const resetting = useRef(false);

	// a reset puts each box back on its default — the new seed, where ../use-admin-form.ts reset the
	// form onto one — and fires no `input`, so the thumbs are read off the boxes again once it has.
	// a browser fires `reset` before it puts the boxes back, so they are read on the task after.
	// the listener is the document's, in the capture phase, so it runs ahead of the machine's own
	// listener on the form.
	useEffect(() => {
		const form = bounds.current?.form;
		if (!form) return;
		const ladder = ladderFor(currency);
		let settling: ReturnType<typeof setTimeout> | undefined;
		const reset = (event: Event) => {
			if (event.target !== form) return;
			resetting.current = true;
			clearTimeout(settling);
			settling = setTimeout(() => {
				resetting.current = false;
				const texts = [
					textIn(form, boxes.min_minor.name),
					textIn(form, boxes.max_minor.name)
				] as const;
				setMarks((held) => marksOf(texts, ladder, currency, held));
			}, 0);
		};
		document.addEventListener('reset', reset, true);
		return () => {
			document.removeEventListener('reset', reset, true);
			clearTimeout(settling);
		};
	}, [boxes.min_minor.name, boxes.max_minor.name, currency]);

	// whether the form's errors carry the cap, as of the last commit. read on the task after a
	// save rather than on a commit: conform re-renders only when the errors change, so a save refused
	// exactly as the last one was commits nothing at all.
	const refusedByCap = useRef(false);
	useEffect(() => {
		refusedByCap.current = amounts.errors?.[0] !== undefined;
	});

	// a save refused by the cap leaves focus where it was, because the bare name is on no box for
	// conform's walk to find. every intent conform submits — Add, Remove, the revalidation each
	// keystroke runs after the first save, `form.validate` — goes under the intent's own name and is
	// no save. focus that moved off where it stood at the submit is the walk's, on a box some other
	// rule refused, and stays there.
	const intentName = amounts.add.name;
	useEffect(() => {
		const form = bounds.current?.form;
		if (!form) return;
		let settling: ReturnType<typeof setTimeout> | undefined;
		const submitted = (event: SubmitEvent) => {
			if (event.target !== form || event.submitter?.getAttribute('name') === intentName) return;
			const standing = document.activeElement;
			clearTimeout(settling);
			settling = setTimeout(() => {
				if (!event.defaultPrevented || !refusedByCap.current) return;
				if (document.activeElement !== standing) return;
				document.getElementById(addId)?.focus();
			}, 0);
		};
		form.addEventListener('submit', submitted);
		return () => {
			form.removeEventListener('submit', submitted);
			clearTimeout(settling);
		};
	}, [intentName, addId]);

	// a thumb that moved writes its stop into its own box, as the operator would have typed it. only
	// the thumb whose stop changed writes: the other box may hold a figure between two stops, and
	// the stop it sits nearest is not what was typed there.
	//
	// a thumb run up against the other stands on the stop the other box's figure is nearest, which
	// may be past that figure — $25 for a box holding $23. what it writes is capped at the other
	// box's figure, so a thumb never writes a smallest gift above the largest or the other way.
	const step = (
		mark: Mark,
		stop: number,
		own: string,
		other: string,
		cap: (reached: number, held: number) => number
	): Mark => {
		const box = bounds.current?.elements.namedItem(own);
		if (stop === mark.stop || !(box instanceof HTMLInputElement)) return mark;
		const held = readAmount(textIn(bounds.current, other), currency).minor;
		const reached = ladder[stop] ?? 0;
		const minor = held === null ? reached : cap(reached, held);
		typeInto(box, majorEntry(minor, currency));
		return { stop, minor };
	};
	const moved = ([lower, upper]: [number, number]) => {
		if (resetting.current) return;
		const { min_minor: min, max_minor: max } = boxes;
		setMarks([
			step(marks[0], lower, min.name, max.name, Math.min),
			step(marks[1], upper, max.name, min.name, Math.max)
		]);
	};

	// a seed as a money box draws it.
	const seed = (box: Box) =>
		box.defaultValue === undefined ? undefined : drawAmountEntry(box.defaultValue, currency);
	// a money box's handlers, each regrouping edit handing its text on to `typed`.
	const money = (typed: (text: string) => void = () => {}) => {
		const regroup = (event: SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>) =>
			typed(regroupAmountBox(event, currency));
		return {
			onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) =>
				keyInAmountBox(event, currency),
			onInput: regroup,
			onCompositionEnd: regroup
		};
	};

	// a box being typed in moves its thumb to the nearest stop, and never past the other thumb.
	// text that is not an amount leaves the thumb where it is: the box's own message says what is
	// wrong with it when the group is saved.
	const typedLower = (text: string) =>
		setMarks(([lower, upper]) => {
			const mark = markOf(text, ladder, currency, lower);
			return [{ ...mark, stop: Math.min(mark.stop, upper.stop) }, upper];
		});
	const typedUpper = (text: string) =>
		setMarks(([lower, upper]) => {
			const mark = markOf(text, ladder, currency, upper);
			return [lower, { ...mark, stop: Math.max(mark.stop, lower.stop) }];
		});

	return (
		<>
			{Heading ? <Heading>What a donor may give</Heading> : null}

			<Groups>
				{/* the legend names the group in the plural and each row is one amount, so a row and
				    its Remove are named by `rowLabel` rather than the legend.

				    each one is a button on a card a donor reads on a phone. how an amount is written is
				    not stated here: one box takes one amount and the placeholder shows the shape, and
				    `amountRule` in `$lib/forms/amounts.ts` ends every sentence one of these boxes is
				    refused with. */}
				<RepeatingRows
					id={amounts.id}
					legend={FORM_FIELD_LABELS.suggested_amounts}
					rowLabel="suggested amount"
					hint={
						homePage
							? 'Donors see them in this order and can still type their own.'
							: 'A donor sees these in the order you write them, and can still give any amount between the smallest and largest gift.'
					}
					describedBy={capError ? capErrorId : undefined}
					columns={amounts.label === undefined ? undefined : ['Amount', 'What it does (optional)']}
					placeholder={suggestedExample}
					addLabel="Add an amount"
					// the save's refusal says the same cap, right under it.
					addNote={full && !homePage && !capError ? SUGGESTED_AMOUNTS_HELD : undefined}
					add={add}
					rows={amounts.rows.map((row, index) => {
						// bound the way every other box on these screens is: the message under a row is
						// that row's own, and the standing hint is composed in beside it rather than
						// replacing the message's id (../use-admin-form.ts). the sentence goes over as a
						// node for the reason the bounds' do.
						const amount = {
							...boxProps(row, { describedBy: suggestedHintId }),
							prefix: symbol,
							defaultValue: seed(row),
							...money(),
							className: 'adm-num',
							inputMode: 'decimal' as const,
							error: row.errors?.[0] === undefined ? undefined : <MarkedText text={row.errors[0]} />
						};
						// a lone row draws no Remove: with one box left there is nothing to choose
						// between, and a control that would leave the group empty is one the group has
						// no state for. it comes back on every row the moment there are two.
						const removable = amounts.rows.length > 1;
						const label = amounts.label?.(index);
						if (label === undefined) {
							return {
								...amount,
								key: row.key,
								remove: removable ? drawn(amounts.remove(index), hydrated) : undefined
							};
						}
						return {
							id: row.id,
							key: row.key,
							// no submit before hydration, unlike a lone box's: the form would drop the amount
							// and leave every label below it one row out.
							remove: removable ? drawn(amounts.remove(index), true) : undefined,
							boxes: ({ names: [amountName, labelName] }) => (
								<>
									<Field {...amount} placeholder={suggestedExample} aria-label={amountName} />
									<LabelBox
										{...boxProps(label)}
										// a row Add made has no amount seed, and after a Remove the label the form
										// holds at its position is another row's.
										defaultValue={row.defaultValue === undefined ? undefined : label.defaultValue}
										aria-label={labelName}
										error={
											label.errors?.[0] === undefined ? undefined : (
												<MarkedText text={label.errors[0]} />
											)
										}
									/>
								</>
							)
						};
					})}
				/>

				{/* in a box of its own: the message is red only where no refused box stands beside it, and
				    this one is about none of the boxes. */}
				{capError ? (
					<div>
						<FieldMessage id={capErrorId}>
							<MarkedText text={capError} />
						</FieldMessage>
					</div>
				) : null}

				{/* a fieldset in every state, and never only when something is wrong: the two bounds
				    are one decision and the legend is what names it, and a group that appeared on a
				    failed save would be a page re-arranging itself around a mistake. */}
				<fieldset className="adm-fieldset" ref={bounds}>
					<legend className={homePage ? 'adm-vh' : 'adm-fieldset__legend'}>Gift bounds</legend>

					{/* each thumb is named by its box's own label and read out as its box's figure, so
					    a screen reader hears the thumbs and the boxes as the same two bounds — $30 and
					    not the $25 stop a box holding $30 stands its thumb on. */}
					{homePage ? null : (
						<RangeSlider
							stops={stops}
							value={[marks[0].stop, marks[1].stop]}
							readings={[
								formatMinorBrief(marks[0].minor, currency),
								formatMinorBrief(marks[1].minor, currency)
							]}
							onValueChange={moved}
							thumbLabels={[FORM_FIELD_LABELS.min_minor, FORM_FIELD_LABELS.max_minor]}
						/>
					)}

					{/* the two bounds are one decision read together, so they sit side by side once
					    there is room for them to. the pair layout without a fieldset, because a
					    fieldset needs a legend and this pair already stands inside one. */}
					<div className="adm-pair adm-pair--side">
						{/* both bounds are text and never a number box, which is what the two staying
						    `z.string()` in `$lib/forms/input-schema.ts` buys: what fails is the app's
						    own rule about how an amount is written, naming what to write instead. the
						    text is also what keeps the value exact — the integer stored is arrived at
						    by moving the digits, never by multiplying a float
						    (`$lib/forms/amounts.ts`).

						    `decimal` rather than `numeric`, because the boxes take a decimal point and
						    `numeric` is the keypad that does not offer one.

						    the message is handed over as a node rather than as the string, so a sentence
						    that marks a value with backticks is drawn as code rather than shown with the
						    marks in it (`@better-giving/operator/code-spans`). `Field` hands whatever it
						    is given to `@better-giving/operator/components/forms/FieldMessage`, which
						    wraps it whole. */}
						<Field
							label={FORM_FIELD_LABELS.min_minor}
							className="adm-num"
							inputMode="decimal"
							required
							{...boxProps(boxes.min_minor)}
							prefix={symbol}
							defaultValue={seed(boxes.min_minor)}
							{...money(typedLower)}
							error={
								boxes.min_minor.errors?.[0] === undefined ? undefined : (
									<MarkedText text={boxes.min_minor.errors[0]} />
								)
							}
						/>
						<Field
							label={FORM_FIELD_LABELS.max_minor}
							className="adm-num"
							inputMode="decimal"
							required
							{...boxProps(boxes.max_minor)}
							prefix={symbol}
							defaultValue={seed(boxes.max_minor)}
							{...money(typedUpper)}
							error={
								boxes.max_minor.errors?.[0] === undefined ? undefined : (
									<MarkedText text={boxes.max_minor.errors[0]} />
								)
							}
						/>
					</div>
				</fieldset>

				{benefit ? (
					<BenefitFields
						id={`${amounts.id}-benefit`}
						boxes={benefit}
						currency={currency}
						hint={BENEFIT_LIMITS}
						lock={benefitLock}
					/>
				) : null}
			</Groups>
		</>
	);
}
