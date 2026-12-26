import { FREQUENCIES, type Frequency, PAYMENT_METHOD_LABELS } from '@better-giving/form/v1';
import { InlineChoices } from '@better-giving/operator/components/forms/InlineChoices';
import { SortableChecks } from '@better-giving/operator/components/forms/SortableChecks';
import type { ReactNode } from 'react';
import {
	CHOOSABLE_METHODS,
	type ChoiceRow,
	type ChoosableMethod,
	choiceRows,
	drawsFrequencies,
	type GivingChoice,
	type SubmittedChoice,
	type Wallet
} from '$lib/forms/giving-choice';
import { FREQUENCY_LABELS } from '$lib/forms/giving-choice-input';

// the two lists staff choose the ways to give in: the methods, ticked and put in the order donors
// get them, and how often a gift may repeat. one set of parts for the whole site's
// (./payments/site-ways-to-give.tsx) and for one form's own (./forms/form-ways-to-give.tsx), which
// differ in when they save and in how a heading ranks.

/**
 * a choice as a screen holds it: every method in its order, drawn or not, and each cadence. what the
 * site can take changes under a screen, as when a pledge rail is turned on beside it, and a method it
 * cannot take keeps its place among the ones staff move.
 */
export type HeldChoice = {
	readonly rows: readonly ChoiceRow[];
	readonly cadences: readonly { readonly frequency: Frequency; readonly on: boolean }[];
};

/** what a screen draws of a choice, and the order of all of it. */
export type DrawnChoice = HeldChoice & { readonly order: readonly ChoosableMethod[] };

/**
 * every method and cadence there is, ticked as `choice` has them. its methods come first, in its
 * order, then the rest unticked, the ones in `first` ahead of the others. with nothing chosen every
 * one is ticked, and `first` leads.
 */
export function heldChoice(
	choice: GivingChoice | null,
	first: readonly ChoosableMethod[] = []
): HeldChoice {
	return {
		rows: choiceRows([...new Set([...first, ...CHOOSABLE_METHODS])], choice),
		cadences: FREQUENCIES.map((frequency) => ({
			frequency,
			on: choice === null || choice.frequencies.includes(frequency)
		}))
	};
}

/** what of `held` can be chosen from `available`. */
export function drawnOf(
	{ rows, cadences }: HeldChoice,
	available: GivingChoice,
	choice: GivingChoice | null
): DrawnChoice {
	const frequencies = drawsFrequencies(available.frequencies, choice) ? available.frequencies : [];
	return {
		order: rows.map(({ method }) => method),
		rows: rows.filter(({ method }) => available.paymentMethods.includes(method)),
		cadences: cadences.filter(({ frequency }) => frequencies.includes(frequency))
	};
}

/** what is drawn, as a save submits it. */
export function asSubmitted({ rows, cadences, order }: DrawnChoice): SubmittedChoice {
	return {
		order,
		shown: {
			paymentMethods: rows.map(({ method }) => method),
			frequencies: cadences.map(({ frequency }) => frequency)
		},
		ticked: {
			paymentMethods: rows.filter(({ on }) => on).map(({ method }) => method),
			frequencies: cadences.filter(({ on }) => on).map(({ frequency }) => frequency)
		}
	};
}

/**
 * `rows` with `method` where `at` stands. a row a screen holds and does not draw goes along with the
 * drawn one above it, so a row moved and moved back leaves every one where it was.
 */
function moved(
	rows: HeldChoice['rows'],
	drawn: DrawnChoice['rows'],
	method: ChoosableMethod | undefined,
	at: ChoosableMethod | undefined
): HeldChoice['rows'] {
	const groups: ChoiceRow[][] = [];
	for (const row of rows) {
		const above = groups.at(-1);
		if (above === undefined || drawn.some((one) => one.method === row.method)) groups.push([row]);
		else above.push(row);
	}
	const from = groups.findIndex(([row]) => row?.method === method);
	const to = groups.findIndex(([row]) => row?.method === at);
	groups.splice(to, 0, ...groups.splice(from, 1));
	return groups.flat();
}

type ListProps = {
	readonly id: string;
	readonly labelledBy: string;
	readonly drawn: DrawnChoice;
	/** told how the choice moves on from what it is by then. */
	readonly onChange: (next: (now: HeldChoice) => HeldChoice) => void;
	/** the ticks a refusal names, and the id of the one under this list, where there is one. */
	readonly refused: readonly string[];
	readonly errorId: string | undefined;
	/** the names the boxes submit under, on a screen that posts them. */
	readonly names?: { readonly ticked: string; readonly shown: string; readonly order?: string };
};

const andList = new Intl.ListFormat('en-GB', { type: 'conjunction' });

export function MethodChecks({
	wallets,
	id,
	labelledBy,
	drawn,
	onChange,
	refused,
	errorId,
	names
}: ListProps & { readonly wallets: readonly Wallet[] }) {
	const cardNote =
		wallets.length === 0
			? undefined
			: `with ${andList.format(wallets.map((wallet) => PAYMENT_METHOD_LABELS[wallet]))}`;
	return (
		<>
			{names === undefined
				? null
				: drawn.rows.map(({ method }) => (
						<input key={method} type="hidden" name={names.shown} value={method} />
					))}
			{names?.order === undefined
				? null
				: drawn.order.map((method) => (
						<input key={method} type="hidden" name={names.order} value={method} />
					))}
			<div className="adm-ways__list">
				<SortableChecks
					id={id}
					labelledBy={labelledBy}
					name={names?.ticked}
					errorId={errorId}
					rows={drawn.rows.map(({ method, on }) => ({
						value: method,
						label: PAYMENT_METHOD_LABELS[method],
						note: method === 'card' ? cardNote : undefined,
						checked: on,
						invalid: refused.includes(method)
					}))}
					onCheck={(value, on) =>
						onChange((now) => ({
							...now,
							rows: now.rows.map((row) => (row.method === value ? { ...row, on } : row))
						}))
					}
					onMove={(from, to) =>
						onChange((now) => ({
							...now,
							rows: moved(now.rows, drawn.rows, drawn.rows[from]?.method, drawn.rows[to]?.method)
						}))
					}
				/>
			</div>
		</>
	);
}

export function CadenceChecks({
	labelledBy,
	drawn,
	onChange,
	refused,
	errorId,
	names
}: Omit<ListProps, 'id'>) {
	return (
		<>
			{names === undefined
				? null
				: drawn.cadences.map(({ frequency }) => (
						<input key={frequency} type="hidden" name={names.shown} value={frequency} />
					))}
			<InlineChoices
				type="checkbox"
				labelledBy={labelledBy}
				name={names?.ticked}
				errorId={errorId}
				items={drawn.cadences.map(({ frequency, on }) => ({
					value: frequency,
					label: FREQUENCY_LABELS[frequency],
					checked: on,
					invalid: refused.includes(frequency)
				}))}
				onCheck={(value, on) =>
					onChange((now) => ({
						...now,
						cadences: now.cadences.map((cadence) =>
							cadence.frequency === value ? { ...cadence, on } : cadence
						)
					}))
				}
			/>
		</>
	);
}

/** what a refused list is told: what is wrong, how to put it right, and `standing` under both. */
export function Refusal({
	id,
	message,
	fix,
	standing
}: {
	readonly id: string;
	readonly message: string;
	readonly fix?: ReactNode;
	readonly standing?: string;
}) {
	return (
		<div className="adm-refusal" id={id} role="alert">
			<p className="adm-refusal__what">{message}</p>
			{fix === undefined ? null : <p>{fix}</p>}
			{standing === undefined ? null : <p className="adm-refusal__standing">{standing}</p>}
		</div>
	);
}
