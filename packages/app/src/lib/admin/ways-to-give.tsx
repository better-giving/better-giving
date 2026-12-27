import { FREQUENCIES, type Frequency, PAYMENT_METHOD_LABELS } from '@better-giving/form/v1';
import { SortableChecks } from '@better-giving/operator/components/forms/SortableChecks';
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
// changes under a screen, as when a pledge rail is turned on beside it, and a method it cannot take
// keeps its place among the ones staff move.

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

/** why a box can't change: `off` where it is drawn unticked, whatever the choice holds for it. */
export type HeldBox = { readonly why: string; readonly off?: true };

export function WaysToGiveList({
	id,
	labelledBy,
	errorId,
	held,
	available,
	wallets,
	placed,
	holds,
	onChange
}: {
	readonly id: string;
	readonly labelledBy: string;
	readonly errorId: string | undefined;
	readonly held: GivingChoice;
	/** the boxes to draw. */
	readonly available: GivingChoice;
	readonly wallets: readonly Wallet[];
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
	return (
		<SortableChecks
			id={id}
			labelledBy={labelledBy}
			errorId={errorId}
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
						(frequency) => {
							const checked = choiceTakes(given, method, frequency);
							const why = checked && last ? NO_WAY_TO_GIVE : holds(method, frequency, drawn)?.why;
							return [frequency, { checked, held: why }];
						}
					)
				)
			}))}
			onCheck={(method, frequency, on) => onChange((now) => ticked(now, method, frequency, on))}
			onMove={(from, to) => onChange((now) => moved(now, drawnOf(now, available), from, to))}
		/>
	);
}
