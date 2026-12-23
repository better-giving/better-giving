import { type FormEvent, useState } from 'react';
import { useNavigation } from 'react-router';
import { WHICH_FORM } from '$lib/forms/definition';
import { usePressOnce } from '$lib/supporter/area/use-press-once';
import { type AdminActionData, resultFor } from './use-admin-form';

/**
 * a dialog's post, sent once however often its submit is pressed.
 *
 * `sending` holds from the press to a refusal, or through the load that follows a post that landed,
 * so the dialog closes over a screen that already shows what it wrote.
 */
export function useSending(form: { readonly id: string }, actionData: AdminActionData) {
	const navigation = useNavigation();
	const [atPress, setAtPress] = useState<{ readonly answer: AdminActionData } | null>(null);
	const posting = navigation.formData?.get(WHICH_FORM) === form.id;
	const answered =
		atPress !== null && actionData !== atPress.answer && resultFor(form, actionData) !== undefined;
	// the load after an answer still carries that post, and a dialog opened during it has sent nothing.
	const sending = posting && atPress !== null && !answered;
	const press = usePressOnce(sending, actionData);
	return {
		sending,
		postingOnce<P extends { readonly onSubmit?: (event: FormEvent<HTMLFormElement>) => void }>(
			props: P
		): P {
			return {
				...props,
				onSubmit: (event: FormEvent<HTMLFormElement>) => {
					if (!press.claim()) {
						event.preventDefault();
						return;
					}
					props.onSubmit?.(event);
					// a submit the form stops posts nothing: a refused press, or the check of a box as it
					// is typed in, which conform raises as a submit of its own.
					if (event.defaultPrevented) press.release();
					else setAtPress({ answer: actionData });
				}
			};
		}
	};
}
