import { FREQUENCIES, type Frequency, PAYMENT_METHOD_LABELS } from '@better-giving/form/v1';
import { SortableChecks } from '@better-giving/operator/components/forms/SortableChecks';
import { useEffect, useRef, useState } from 'react';
import {
	CHOOSABLE_METHODS,
	type ChoosableMethod,
	choiceTakes,
	EVERY_WAY_TO_GIVE,
	type GivingChoice,
	narrowed,
	type Wallet
} from '$lib/forms/giving-choice';
import {
	boxesOf,
	FREQUENCY_LABELS,
	type GivingChoiceBoxes,
	NO_WAY_TO_GIVE
} from '$lib/forms/giving-choice-input';
import { MethodMark, WalletMarks } from './method-mark';

// the list staff choose the ways to give in: a row a method, in the order donors get them, with a box
// for each frequency it can be given at. one list for the whole site's
// (./payments/site-ways-to-give.tsx) and for one form's or campaign's own
// (./forms/form-ways-to-give.tsx), which differ in when they save.
//
// a screen holds a choice whole, every method and every box, drawn or not. what the site can take
// changes under a screen, and a method it cannot take keeps its place among the ones staff move.

/** `choice` as a screen holds it. with none, every box is ticked and `first` leads. */
export function heldChoice(
	choice: GivingChoice | null,
	first: readonly ChoosableMethod[] = CHOOSABLE_METHODS
): GivingChoice {
	if (choice !== null) return choice;
	const order = [...new Set([...first, ...CHOOSABLE_METHODS])];
	return order.flatMap((method) => EVERY_WAY_TO_GIVE.filter((way) => way.method === method));
}

/** the rows of `held` for the methods in `available`, each with the ticks of the boxes it draws. */
export function drawnOf(held: GivingChoice, available: GivingChoice): GivingChoice {
	return narrowed(
		held.filter(({ method }) => available.some((way) => way.method === method)),
		(method, frequency) => choiceTakes(available, method, frequency)
	);
}

/** what a save of `held` submits, on a screen that drew the boxes in `available`. */
export function submittedBoxes(held: GivingChoice, available: GivingChoice): GivingChoiceBoxes {
	return {
		ways_to_give: boxesOf(drawnOf(held, available)),
		ways_to_give_shown: boxesOf(available),
		ways_to_give_order: held.map(({ method }) => method)
	};
}

/** `held` with one box ticked or not. */
export function ticked(
	held: GivingChoice,
	method: string,
	frequency: string,
	on: boolean
): GivingChoice {
	return held.map((way) =>
		way.method === method
			? {
					method: way.method,
					frequencies: FREQUENCIES.filter((one) =>
						one === frequency ? on : way.frequencies.includes(one)
					)
				}
			: way
	);
}

/**
 * `held` with the row at `from` put at `to`, counted among the rows drawn. a row a screen holds and
 * does not draw goes along with the drawn one above it, so a row moved and moved back leaves every one
 * where it was.
 */
function moved(held: GivingChoice, drawn: GivingChoice, from: number, to: number): GivingChoice {
	const groups: GivingChoice[number][][] = [];
	for (const way of held) {
		const above = groups.at(-1);
		if (above === undefined || drawn.some(({ method }) => method === way.method)) {
			groups.push([way]);
		} else above.push(way);
	}
	const at = (index: number) =>
		groups.findIndex((group) => group.some(({ method }) => method === drawn[index]?.method));
	groups.splice(at(to), 0, ...groups.splice(at(from), 1));
	return groups.flat();
}

/**
 * why a box can't change: `off` where it is drawn unticked, whatever the choice holds for it. a press
 * on one that is `off` changes nothing and is told why as a note. one on the others would leave donors
 * no way to give, and is refused as a save is.
 */
export type HeldBox = { readonly why: string; readonly off?: true };

export function WaysToGiveList({
	id,
	labelledBy,
	errorId,
	refused,
	held,
	available,
	wallets,
	plain = false,
	placed,
	holds,
	onChange
}: {
	readonly id: string;
	readonly labelledBy: string;
	/** the id of what stands under the list. */
	readonly errorId: string;
	/** what the last save was refused with. */
	readonly refused: string | undefined;
	readonly held: GivingChoice;
	/** the boxes to draw. */
	readonly available: GivingChoice;
	readonly wallets: readonly Wallet[];
	/** draws the list without an outer box, when it is the only group on its screen. */
	readonly plain?: boolean | undefined;
	/** `SortableChecks`' own. */
	readonly placed?: number;
	/** what stops one box from changing, beside its being the last one ticked. */
	readonly holds: (
		method: ChoosableMethod,
		frequency: Frequency,
		drawn: GivingChoice
	) => HeldBox | null;
	/** told how the choice moves on from what it is by then. */
	readonly onChange: (next: (now: GivingChoice) => GivingChoice) => void;
}) {
	const drawn = drawnOf(held, available);
	const given = narrowed(
		drawn,
		(method, frequency) => holds(method, frequency, drawn)?.off !== true
	);
	const last = boxesOf(given).length === 1;
	const heldBy = (method: ChoosableMethod, frequency: Frequency): HeldBox | null =>
		last && choiceTakes(given, method, frequency)
			? { why: NO_WAY_TO_GIVE }
			: holds(method, frequency, drawn);

	/** the last held box pressed, with what stood on the screen as it was. */
	const [pressed, setPressed] = useState<Pressed | null>(null);
	const told =
		pressed === null || pressed.placed !== placed || pressed.refused !== refused
			? null
			: heldBy(pressed.method, pressed.frequency);
	// forgotten once it has nothing to say, so its words never come back without a press.
	if (pressed !== null && told === null) setPressed(null);
	const says = told?.why ?? refused;

	const list = useRef<HTMLDivElement>(null);
	const message = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (pressed === null) return;
		message.current?.scrollIntoView?.({
			block: 'nearest',
			behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
		});
	}, [pressed]);
	// a save answers for the list as it goes out, so what a press was told before it goes.
	useEffect(() => {
		const form = list.current?.closest('form');
		const clear = ({ submitter }: SubmitEvent) => {
			// conform submits a row's Add and Remove and its own checks under this name, and saves nothing.
			if (submitter?.getAttribute('name') !== '__intent__') setPressed(null);
		};
		form?.addEventListener('submit', clear);
		return () => form?.removeEventListener('submit', clear);
	}, []);

	const change = (next: (now: GivingChoice) => GivingChoice) => {
		setPressed(null);
		onChange(next);
	};
	return (
		<div ref={list}>
			<SortableChecks
				id={id}
				labelledBy={labelledBy}
				errorId={says === undefined ? undefined : errorId}
				namesHeading="Method"
				plain={plain}
				placed={placed}
				columns={FREQUENCIES.filter((frequency) =>
					available.some(({ frequencies }) => frequencies.includes(frequency))
				).map((frequency) => ({ value: frequency, label: FREQUENCY_LABELS[frequency] }))}
				rows={drawn.map(({ method }) => ({
					value: method,
					label: PAYMENT_METHOD_LABELS[method],
					mark: <MethodMark method={method} className="ds-sortable-mark" />,
					beside: method === 'card' ? <WalletMarks wallets={wallets} /> : undefined,
					ticks: Object.fromEntries(
						FREQUENCIES.filter((frequency) => choiceTakes(available, method, frequency)).map(
							(frequency) => [
								frequency,
								{
									checked: choiceTakes(given, method, frequency),
									held:
										heldBy(method, frequency) === null
											? undefined
											: () =>
													setPressed((before) => ({
														method,
														frequency,
														placed,
														refused,
														nth: (before?.nth ?? 0) + 1
													}))
								}
							]
						)
					)
				}))}
				onCheck={(method, frequency, on) => change((now) => ticked(now, method, frequency, on))}
				onMove={(from, to) => change((now) => moved(now, drawnOf(now, available), from, to))}
			/>
			{/* on the page from the start and empty, so its first words are read out. the words alone are
			    drawn afresh on each press, so the same ones are read out again. */}
			<div ref={message} id={errorId} className="adm-ways__under" role="status">
				{says === undefined ? null : (
					<Says key={pressed?.nth} note={told?.off === true}>
						{says}
					</Says>
				)}
			</div>
		</div>
	);
}

/** a press on a held box, with what stood on the screen as it was made. */
type Pressed = {
	readonly method: ChoosableMethod;
	readonly frequency: Frequency;
	readonly placed: number | undefined;
	readonly refused: string | undefined;
	readonly nth: number;
};

/** a note, or an error, whose text after a line break is what to do about it, drawn under it. */
function Says({ note, children }: { readonly note: boolean; readonly children: string }) {
	if (note) return <p className="ds-block-note adm-ways__says">{children}</p>;
	const [wrong, toDo] = children.split('\n');
	return (
		<div className="adm-ways__says">
			<p className="ds-field-err adm-field__error">{wrong}</p>
			{toDo === undefined ? null : <p className="ds-field-help">{toDo}</p>}
		</div>
	);
}
