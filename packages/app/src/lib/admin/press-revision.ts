import { type FormEvent, useState } from 'react';

// a count that moves on every press of a form, a press that passes included. a group's refusal is
// keyed on it, and the line a cleared refusal leaves goes when it moves
// (packages/operator/src/components/forms/GroupRefusal.jsx).
//
// a live region announces what changes in it, so the same words left in the same node after a
// second press are heard by nobody; keyed on this count, they are a new node each time.
//
// a box conform re-checks as it is fixed also goes through the form's submit event, sent by a button
// conform made for it and names `__intent__`. nobody pressed that one, so it is not counted.

/**
 * the count, and the submit handler that feeds it: `conformSubmit` is the one `getFormProps` hands
 * the form.
 */
export function usePressRevision(conformSubmit: (event: FormEvent<HTMLFormElement>) => void): {
	readonly revision: number;
	readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
} {
	const [revision, setRevision] = useState(0);
	return {
		revision,
		onSubmit(event) {
			conformSubmit(event);
			const pressed = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('name');
			if (pressed !== '__intent__') setRevision((n) => n + 1);
		}
	};
}
