import { FREQUENCIES, type Frequency, PAYMENT_METHOD_LABELS } from '@better-giving/form/v1';
import { InlineChoices } from '@better-giving/operator/components/forms/InlineChoices';
import { SortableChecks } from '@better-giving/operator/components/forms/SortableChecks';
import type { ReactNode } from 'react';
import {
	type ChoiceRow,
	type ChoosableMethod,
	choiceRows,
	type GivingChoice,
	type SubmittedChoice,
	type Wallet
} from '$lib/forms/giving-choice';
import { FREQUENCY_LABELS } from '$lib/forms/giving-choice-input';

// the two lists staff choose the ways to give in: the methods, ticked and put in the order donors
// get them, and how often a gift may repeat. one set of parts for the whole site's
// (./payments/site-ways-to-give.tsx) and for one form's own (./forms/form-ways-to-give.tsx), which
// differ in when they save and in how a heading ranks.

/** what is on the screen: every row in the order it stands, and each cadence drawn. */
export type HeldChoice = {
	readonly rows: readonly ChoiceRow[];
	readonly cadences: readonly { readonly frequency: Frequency; readonly on: boolean }[];
};

/** the rows for `available` as `choice` left them, every one ticked where it left none out. */
export function heldChoice(
	available: {
		readonly methods: GivingChoice['paymentMethods'];
		readonly frequencies: readonly Frequency[];
	},
	choice: GivingChoice | null
): HeldChoice {
	return {
		rows: choiceRows(available.methods, choice),
		cadences: available.frequencies.map((frequency) => ({
			frequency,
			on: choice === null || choice.frequencies.includes(frequency)
		}))
	};
}

/** what is held, as a save submits it. */
export function asSubmitted({ rows, cadences }: HeldChoice): SubmittedChoice {
	return {
		shown: {
			paymentMethods: rows.map(({ method }) => method),
			frequencies: cadences.map(({ frequency }) => frequency)
		},
		ticked: {
			paymentMethods: rows.filter(({ on }) => on).map(({ method }) => method),
			frequencies: FREQUENCIES.filter((frequency) =>
				cadences.some((cadence) => cadence.on && cadence.frequency === frequency)
			)
		}
	};
}

/** `rows` with `method` where `at` stands. by name, since a list may hold rows it does not draw. */
function moved(
	rows: HeldChoice['rows'],
	method: ChoosableMethod | undefined,
	at: ChoosableMethod | undefined
): HeldChoice['rows'] {
	const next = [...rows];
	const from = next.findIndex((row) => row.method === method);
	const to = next.findIndex((row) => row.method === at);
	next.splice(to, 0, ...next.splice(from, 1));
	return next;
}

type ListProps = {
	readonly id: string;
	readonly labelledBy: string;
	readonly held: HeldChoice;
	/** told how the choice moves on from what it is by then. */
	readonly onChange: (next: (now: HeldChoice) => HeldChoice) => void;
	/** the ticks a refusal names, and the id of the one under this list, where there is one. */
	readonly refused: readonly string[];
	readonly errorId: string | undefined;
	/** the names the boxes submit under, on a screen that posts them. */
	readonly names?: { readonly ticked: string; readonly shown: string };
};

const andList = new Intl.ListFormat('en-GB', { type: 'conjunction' });

export function MethodChecks({
	wallets,
	id,
	labelledBy,
	held,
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
				: held.rows.map(({ method }) => (
						<input key={method} type="hidden" name={names.shown} value={method} />
					))}
			<div className="adm-ways__list">
				<SortableChecks
					id={id}
					labelledBy={labelledBy}
					name={names?.ticked}
					errorId={errorId}
					rows={held.rows.map(({ method, on }) => ({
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
							rows: moved(now.rows, held.rows[from]?.method, held.rows[to]?.method)
						}))
					}
				/>
			</div>
		</>
	);
}

export function CadenceChecks({
	labelledBy,
	held,
	onChange,
	refused,
	errorId,
	names
}: Omit<ListProps, 'id'>) {
	return (
		<>
			{names === undefined
				? null
				: held.cadences.map(({ frequency }) => (
						<input key={frequency} type="hidden" name={names.shown} value={frequency} />
					))}
			<InlineChoices
				type="checkbox"
				labelledBy={labelledBy}
				name={names?.ticked}
				errorId={errorId}
				items={held.cadences.map(({ frequency, on }) => ({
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
