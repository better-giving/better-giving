import { Banner } from '@better-giving/operator/components/status/Banner';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { useNavigation } from 'react-router';
import { WHICH_FORM } from '$lib/forms/definition';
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

/** a box bound for `Field`, its message read as the marked text the org rules write it in. */
export function marked(box: Box) {
	const bound = boxProps(box);
	return {
		...bound,
		error: bound.error === undefined ? undefined : <MarkedText text={bound.error} />
	};
}
