import { type RefObject, useId, useRef } from 'react';
import { Form } from 'react-router';
import { Modal } from '$lib/modal';
import { INTENT, INTENTS } from '../area/forms';
import { usePressOnce } from '../area/use-press-once';

// focus starts on Cancel, so Enter never ends a page, or withdraws a request that can't be sent
// again now, by accident.
// a refusal is said inside the card, which stays up, and while the post is in flight the destructive
// press reads busy and takes no second press.

export const WITHDRAW_FAILED =
	'Couldn’t withdraw this request. This page now shows its latest status.';

type CampaignDialogProps = {
	readonly title: string;
	/** the last action was refused; said in the card. */
	readonly refused: boolean;
	readonly sending: boolean;
	readonly onCancel: () => void;
	/** where focus goes when the card comes down and no control opened it. */
	readonly fallbackFocus: RefObject<HTMLElement | null>;
} & (
	| { raised: string; waiting: boolean; hidden: boolean }
	| { reviewId: string; live: boolean; warning: string }
);

export function CampaignDialog(props: CampaignDialogProps) {
	const withdraw = 'reviewId' in props;
	const consequence = withdraw
		? `${props.warning} ${props.live ? 'Your page stays the same.' : 'Your page will stay hidden.'}`
		: `It stops taking new gifts and can’t be reopened. Recurring gifts started on it keep charging until they’re stopped.${props.hidden ? '' : ' Anyone with the link can still see it.'}${props.waiting ? ' Your pending changes will be withdrawn.' : ''}`;
	const { title, refused, sending, onCancel, fallbackFocus } = props;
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
				{withdraw ? 'Withdraw this request?' : 'End this campaign?'}
			</h2>
			<p className="adm-ownquote">
				<b>{title}</b>
				{!withdraw && <span>{props.raised}</span>}
			</p>
			<p className="adm-owntext" id={`${id}-body`}>
				{consequence}
			</p>
			<div className="ds-dialog-foot adm-ownanswer">
				{refused && !sending ? (
					<p className="ds-block-note ds-block-note-error" id={`${id}-refusal`} role="alert">
						{withdraw ? WITHDRAW_FAILED : 'Couldn’t end it. Try again.'}
					</p>
				) : null}
				<Form
					method="post"
					className="ds-dialog-actions"
					onSubmit={(event) => {
						if (!press.claim()) event.preventDefault();
					}}
				>
					<input type="hidden" name={INTENT} value={withdraw ? INTENTS.withdraw : INTENTS.end} />
					{withdraw && <input type="hidden" name="review_id" value={props.reviewId} />}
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
						{withdraw ? 'Withdraw request' : 'End campaign'}
					</button>
				</Form>
			</div>
		</Modal>
	);
}
