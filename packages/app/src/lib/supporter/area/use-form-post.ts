import { type FormEvent, type FormEventHandler, useEffect, useState } from 'react';
import type { PhotoProgress } from './photo-field';
import { usePressOnce } from './use-press-once';

/**
 * the posts of a form that holds a photo: one per press (./use-press-once.ts), and none while the
 * photo is on its way. a press made then is kept and made again once the photo is in, and let go
 * where the photo was turned down, which its field says.
 */
export function useFormPost(sending: boolean, answer: unknown) {
	const press = usePressOnce(sending, answer);
	const [photo, setPhoto] = useState<PhotoProgress>('still');
	const [waiting, setWaiting] = useState<{
		readonly form: HTMLFormElement;
		readonly submitter: HTMLElement | null;
	} | null>(null);
	useEffect(() => {
		if (waiting === null || photo === 'working') return;
		setWaiting(null);
		if (photo === 'added') waiting.form.requestSubmit(waiting.submitter);
	}, [photo, waiting]);
	return {
		/** what the form's photo field tells of the photo. */
		onProgress: setPhoto,
		/** the name of the press that waits for the photo, as its button carries `value`; null for none. */
		waiting: waiting === null ? null : (waiting.submitter?.getAttribute('value') ?? ''),
		/** the form's `onSubmit`, in front of the form's own. */
		guarded:
			(own: FormEventHandler<HTMLFormElement>) =>
			(event: FormEvent<HTMLFormElement>): void => {
				if (photo === 'working') {
					event.preventDefault();
					const { submitter } = event.nativeEvent as SubmitEvent;
					setWaiting({ form: event.currentTarget, submitter });
					return;
				}
				if (!press.claim()) {
					event.preventDefault();
					return;
				}
				own(event);
				if (event.defaultPrevented) press.release();
			}
	};
}
