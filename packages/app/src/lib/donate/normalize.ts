import {
	createListCollection,
	type ListCollection,
	type SelectValueChangeDetails
} from '@ark-ui/react/select';
import type { CheckoutApi, PropTypes } from '@better-giving/form/connect';
import type { DeductedFee } from '@better-giving/form/fee';
import type { ChangeEvent } from 'react';

// the react half of the adapter: the four prop shapes this page's views read, and the `normalize`
// that turns the flow's generic records into them.
//
// `connect` in @better-giving/form/connect builds plain records and hands them to a `normalize` a
// consumer supplies, so a framework adapter is this file plus the components that read it. what
// this one does that the element's own does not is real work in two directions:
//
//   - a box is handed back as one record that is legal to spread onto a native control. the flow
//     states `onChange(value)` and react states `onChange(event)`, so the conversion is here and a
//     view writes `<input {...api.emailField.box} />` — the name, the value, the platform's own
//     `required`/`pattern`/`maxlength` rule and the handler in one, with nothing to unpack and
//     nothing to forget. a closed choice is the same move onto `@ark-ui/react`'s `Select.Root`
//     (`<Select.Root {...api.programSelect.root}>`): the options as its collection, the one value as
//     the array it keys by, and its `onValueChange` into the flow's `onChange`.
//   - what is not legal to spread is kept out of that record. a select's options are nodes to
//     render rather than attributes to set, and a field's raw setter is the door a *press* writes a
//     box through — the tribute's notify press empties both of its boxes, and it does that through
//     the projection rather than at the actor, because that is where the flow's own answer to what
//     an empty pair means is already written.
//
// no `disabled`, on any shape below. double submission is prevented by the flow's shape — `quoting`
// has no `SUBMIT` handler — and connect.spec.ts in the form package asserts no getter emits the
// prop at all, so there is nothing here that could set it.
//
// no flow logic either. which cadences exist, which amounts, whether the fee is covered and whether
// a press would be taken are all answered by `connect`; a type here that invited a view to work one
// out again would be the same predicate held twice.

/** one member of a native radio family, as the flow states it. */
export type Option = {
	readonly value: string | number;
	readonly label?: string;
	readonly checked: boolean;
	/** a cadence the flow does not take now, on the cadence group alone; its press is refused. */
	readonly unavailable?: boolean;
	readonly onChange: () => void;
};

export type GroupProps = {
	readonly name: string;
	readonly options: readonly Option[];
	/**
	 * a figure typed into the group's own entry, where a group has one. `null` is the box emptied
	 * rather than a figure.
	 */
	readonly onTyped?: (amountMinor: number | null) => void;
};

/** what the flow states about a text box, in the shape a native control takes. */
export type FieldBox = {
	readonly name: string;
	readonly type?: string;
	/** the platform's own rule for this field, set as the attribute and read back off `validity`. */
	readonly required?: boolean;
	/** the second half of that rule, where `required` alone would pass on a space. */
	readonly pattern?: string;
	/** the cap the endpoint holds this box to, which the platform enforces as it is typed. */
	readonly maxLength?: number;
	readonly value: string;
	readonly onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
};

export type FieldProps = {
	readonly box: FieldBox;
	/** the same door the box's own handler goes through, for a press that writes a box. */
	readonly set: (value: string) => void;
	/**
	 * the box being left, where the flow settles something then (`contributionField` in
	 * @better-giving/form/connect); kept off `box` because a view decides what leaving also says.
	 */
	readonly commit?: () => void;
};

/** one option of a closed choice, as the flow states it. */
export type SelectOption = {
	readonly value: string;
	readonly label: string;
	/** the coin's name, on a coin of the unit choice alone, shown after its ticker. */
	readonly name?: string;
	/** whether the account refused this coin on this card, on a coin of the unit choice alone. */
	readonly refused?: boolean;
};

export type SelectProps = {
	/** the option the flow holds, `''` where it holds none. */
	readonly value: string;
	readonly options: readonly SelectOption[];
	/** the search box's placeholder and hidden label, on the unit choice alone. */
	readonly search?: string;
	/** whether a ticker search stands under the list, on the unit choice alone. */
	readonly stocks?: boolean;
	/** what `Select.Root` takes, legal to spread onto it whole. */
	readonly root: {
		readonly collection: ListCollection<SelectOption>;
		readonly value: string[];
		readonly onValueChange: (details: SelectValueChangeDetails<SelectOption>) => void;
	};
	/** the same door the root's own handler goes through, for a control that is not ark's select. */
	readonly set: (value: string) => void;
};

export type ButtonProps = {
	readonly 'aria-busy': boolean;
	readonly onClick: () => void;
	readonly totalMinor?: number | null;
	/** what the rail would take out of the gift, for the reading of the fee row that declines it. */
	readonly declinedFee?: DeductedFee | null;
	readonly pressed?: boolean;
	/** whether the flow would take a press on a mark on the step head. */
	readonly available?: boolean;
	/** whether the thank-you's employer box holds an answer the flow would send. */
	readonly given?: boolean;
};

type Shapes = {
	button: ButtonProps;
	group: GroupProps;
	field: FieldProps;
	select: SelectProps;
};

/** the contribution box, whose leaving is where the flow settles it, so `commit` is never absent. */
export type ContributionFieldProps = FieldProps & { readonly commit: () => void };

/** the whole surface this page's card renders from. */
export type ReactApi = Omit<CheckoutApi<Shapes>, 'contributionField'> & {
	readonly contributionField: ContributionFieldProps;
};

/**
 * `connect`'s answer as the card reads it. the flow hands `field` untyped props, so no type carries
 * `onCommit` from `contributionField` in @better-giving/form/connect to here: a projection without it
 * throws on the card's first render rather than leaving the box settling nothing.
 */
export function toReactApi(api: CheckoutApi<Shapes>): ReactApi {
	const field = api.contributionField;
	const { commit } = field;
	if (commit === undefined) {
		throw new Error('the contribution field carries no `onCommit` from connect');
	}
	return { ...api, contributionField: { ...field, commit } };
}

type CollectionOf = (
	name: string,
	options: readonly SelectOption[]
) => ListCollection<SelectOption>;

function propTypesWith(collectionOf: CollectionOf): PropTypes<Shapes> {
	return {
		button: (props) => props as unknown as ButtonProps,
		group: (props) => props as unknown as GroupProps,
		field: (props) => {
			const { onChange, onCommit, ...rest } = props as unknown as Omit<FieldBox, 'onChange'> & {
				onChange: (value: string) => void;
				onCommit?: () => void;
			};
			return {
				box: { ...rest, onChange: (event) => onChange(event.currentTarget.value) },
				set: onChange,
				...(onCommit === undefined ? {} : { commit: onCommit })
			};
		},
		select: (props) => {
			const { name, value, options, onChange, search, stocks } = props as unknown as {
				name: string;
				value: string;
				options: readonly SelectOption[];
				onChange: (value: string) => void;
				search?: string;
				stocks?: boolean;
			};
			return {
				value,
				options,
				...(search === undefined ? {} : { search }),
				...(stocks === undefined ? {} : { stocks }),
				root: {
					collection: collectionOf(name, options),
					value: [value],
					// a select that cannot be emptied reports one value per pick, and never a pick of the
					// value it already holds.
					onValueChange: ({ value: picked }) => {
						const next = picked[0];
						if (next !== undefined) onChange(next);
					}
				},
				set: onChange
			};
		}
	};
}

const freshCollection: CollectionOf = (_name, options) =>
	createListCollection({ items: [...options] });

/** whether two option lists say the same thing, field for field; every field is a primitive. */
function sameOptions(held: readonly SelectOption[], next: readonly SelectOption[]): boolean {
	return (
		held.length === next.length &&
		held.every((option, at) => {
			const other = next[at];
			const keys = Object.keys(option) as (keyof SelectOption)[];
			return (
				other !== undefined &&
				keys.length === Object.keys(other).length &&
				keys.every((key) => Object.is(option[key], other[key]))
			);
		})
	);
}

/**
 * the prop types for one mounted card, holding each choice's last collection by the choice's name.
 * `connect` builds the options afresh on every projection, so identity says nothing; an option is
 * the whole of what its fields say, so the same fields are the same collection and ark is handed the
 * one it holds. made per mount and never at module scope: the page is server-rendered in an isolate
 * that serves request after request, and a held collection there is one donor's handed to the next.
 */
export function createReactPropTypes(): PropTypes<Shapes> {
	const held = new Map<
		string,
		{ readonly options: readonly SelectOption[]; readonly collection: ListCollection<SelectOption> }
	>();
	return propTypesWith((name, options) => {
		const last = held.get(name);
		if (last !== undefined && sameOptions(last.options, options)) return last.collection;
		const collection = freshCollection(name, options);
		held.set(name, { options, collection });
		return collection;
	});
}
