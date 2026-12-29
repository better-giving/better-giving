import { type RefObject, useId, useRef } from 'react';
import { Form } from 'react-router';
import { Modal } from '$lib/modal';
import { INTENT, INTENTS } from '../area/forms';
import { usePressOnce } from '../area/use-press-once';

// "End this campaign?": the question End campaign asks before it posts `intent=end`. Cancel
// takes focus, so Enter never ends a page by accident; Escape and Cancel close it with nothing sent.
// a refusal is said inside the card, which stays up, and while the post is in flight the destructive
// press reads busy and takes no second press.

const CANT_REOPEN = 'You can’t reopen it.';

/** what an end does: to a page visitors see, `shown`, and to one hidden or never published. */
export const endConsequence = (shown: boolean): string =>
	shown
		? `Your page shows that it has ended and takes no more gifts. The total stays on the page. ${CANT_REOPEN}`
		: CANT_REOPEN;

export type EndDialogProps = {
	readonly title: string;
	/** `$3,240 from 41 gifts`. */
	readonly raised: string;
	/** `endConsequence` for the page. */
	readonly consequence: string;
	/** the last end was refused; said in the card. */
	readonly refused: boolean;
	readonly sending: boolean;
	readonly onCancel: () => void;
	/** where focus goes when the card comes down and no control opened it: End campaign. */
	readonly fallbackFocus: RefObject<HTMLElement | null>;
};

export function EndDialog({
	title,
	raised,
	consequence,
	refused,
	sending,
	onCancel,
	fallbackFocus
}: EndDialogProps) {
	const id = useId();
	const cancel = useRef<HTMLButtonElement>(null);
	const press = usePressOnce(sending, refused);
	return (
		<Modal
			role="alertdialog"
			labelledBy={`${id}-title`}
			describedBy={`${id}-body`}
			onDismiss={onCancel}
			held={sending}
			initialFocus={cancel}
			fallbackFocus={[fallbackFocus]}
			className="ds-dialog-panel adm-owndialog"
		>
			<h2 className="ds-dialog-title" id={`${id}-title`}>
				End this campaign?
			</h2>
			<p className="adm-ownquote">
				<b>{title}</b>
				<span>{raised}</span>
			</p>
			<p className="adm-owntext" id={`${id}-body`}>
				{consequence}
			</p>
			<div className="ds-dialog-foot adm-ownanswer">
				{refused && !sending ? (
					<p className="ds-block-note ds-block-note-error" id={`${id}-refusal`} role="alert">
						Couldn’t end it. Try again.
					</p>
				) : null}
				<Form
					method="post"
					className="ds-dialog-actions"
					onSubmit={(event) => {
						if (!press.claim()) event.preventDefault();
					}}
				>
					<input type="hidden" name={INTENT} value={INTENTS.end} />
					<button
						ref={cancel}
						type="button"
						className="ds-btn ds-btn-secondary adm-btn"
						aria-disabled={sending || undefined}
						onClick={() => {
							if (!sending) onCancel();
						}}
					>
						Cancel
					</button>
					<button
						type="submit"
						className="ds-btn ds-btn-destructive adm-btn"
						aria-busy={sending || undefined}
						aria-describedby={refused && !sending ? `${id}-refusal` : undefined}
					>
						End campaign
					</button>
				</Form>
			</div>
		</Modal>
	);
}
