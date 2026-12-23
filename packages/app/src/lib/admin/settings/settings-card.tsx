import { Button } from '@better-giving/operator/components/controls/Button';
import { SaveButton } from '@better-giving/operator/components/controls/SaveButton';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { useSaveState } from '@better-giving/operator/save-state.react';
import { useNavigation } from 'react-router';
import { WHICH_FORM } from '$lib/forms/definition';
import { buttonState } from '../save-button-state';
import { type Box, boxProps } from '../use-admin-form';

// what the Settings sections share: the sentences a refused save is told, and the parts of a
// card's form (../../../routes/_app.admin.settings_.*.tsx).

/** what a save from a page drawn before another save of the profile is told. */
export const STALE_SAVE =
	'The organization’s details changed since this page was opened. Reload it and save again.';

/** what a save the database refused is told. nothing an operator types changes that. */
export const WRITE_FAILED = 'Saving this failed and nothing was changed. Try again.';

/**
 * whether `form`'s own submission is the one the router is carrying, through the reads after it:
 * a submission from anywhere else would otherwise mark this press busy.
 */
export function useSubmitting(form: { readonly id: string }): boolean {
	const navigation = useNavigation();
	return navigation.formData?.get(WHICH_FORM) === form.id;
}

/**
 * a refusal no box carries — a stale page, a write the database refused — at the foot of the card
 * it came from, beside the press it answers.
 */
export function FormRefusal({ errors }: { readonly errors: readonly string[] | undefined }) {
	const said = errors?.[0];
	if (said === undefined) return null;
	return (
		<Banner tone="blocker" word="Not saved">
			<MarkedText text={said} />
		</Banner>
	);
}

/** the end of a card's form: both presses closed until it changes. a landed save is told in a toast. */
export function SaveRow({
	form,
	pending
}: {
	readonly form: { readonly dirty: boolean; readonly reset: () => void };
	readonly pending: boolean;
}) {
	const state = buttonState(useSaveState({ landed: false, changed: form.dirty, pending }));
	const closed = state !== 'idle';
	return (
		<div className="adm-saverow">
			{/* `aria-disabled` rather than `disabled`, so a press that closes itself keeps the keyboard. */}
			<Button
				type="button"
				aria-disabled={closed || undefined}
				onClick={() => {
					if (!closed) form.reset();
				}}
			>
				Reset changes
			</Button>
			<SaveButton state={state} label="Submit changes" />
		</div>
	);
}

/** a box bound for `Field`, its message read as the marked text the org rules write it in. */
export function marked(box: Box) {
	const bound = boxProps(box);
	return {
		...bound,
		error: bound.error === undefined ? undefined : <MarkedText text={bound.error} />
	};
}
