import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Refusal } from '$lib/admin/refusal';

// the edit screens' questions, each a card over the screen that the caller puts up and takes down.
//
// each stops or destroys something, so each is the danger card: Reset to default says what the press replaces, End campaign and Delete campaign say what follows. the act
// stands first, and Escape or a press on the ground is the way out the card names.
//
// the act holds its focus while it is in flight — `aria-disabled` and the press turned away, never
// `disabled` — and a refusal it comes back with is said inside the card, over the act: the card is a
// modal, so anything said behind it is behind an inert page.

/** a pressed act's props, held while its write is in flight. */
function held(busy: boolean, act: () => void) {
	return {
		type: 'button' as const,
		'aria-busy': busy,
		'aria-disabled': busy || undefined,
		onClick: () => {
			if (!busy) act();
		}
	};
}

type ResetConfirmProps = {
	readonly resetting: boolean;
	readonly onReset: () => void;
	readonly onCancel: () => void;
	readonly refusal?: string | null | undefined;
};

/**
 * the screen's own heading, for a press whose card is gone once it lands: End and Reset take
 * themselves off the editor, so there is no press left for focus to go back to.
 */
export const SCREEN_HEADING = {
	get current() {
		return document.querySelector<HTMLElement>('h1');
	}
};

export function ResetConfirm({ resetting, onReset, onCancel, refusal }: ResetConfirmProps) {
	return (
		<Modal
			title="Reset the Home page to default?"
			danger="Reset to default"
			dangerProps={held(resetting, onReset)}
			refusal={<Refusal>{refusal}</Refusal>}
			cancel="Cancel"
			cancelProps={{ type: 'button', onClick: onCancel }}
			fallbackFocus={SCREEN_HEADING}
			onDismiss={onCancel}
		>
			<p className="adm-prose">Donors see the default page at once. This can’t be undone.</p>
		</Modal>
	);
}

type EndConfirmProps = {
	readonly name: string;
	/** where donors reach the campaign, `/winter-coats`. */
	readonly address: string | null;
	/** whether donors reach it there now. */
	readonly isPublic: boolean;
	readonly ending: boolean;
	readonly onEnd: () => void;
	readonly onCancel: () => void;
	readonly refusal?: string | null | undefined;
};

/** End campaign: what becomes of its address, and what it does not stop. */
export function EndConfirm({
	name,
	address,
	isPublic,
	ending,
	onEnd,
	onCancel,
	refusal
}: EndConfirmProps) {
	return (
		<Modal
			title={`End ${name}?`}
			danger="End campaign"
			dangerProps={held(ending, onEnd)}
			refusal={<Refusal>{refusal}</Refusal>}
			cancel="Cancel"
			cancelProps={{ type: 'button', onClick: onCancel }}
			fallbackFocus={SCREEN_HEADING}
			onDismiss={onCancel}
		>
			<p className="adm-prose">
				{isPublic ? (
					<>
						<code className="adm-chip">{address}</code> will say the campaign has ended.
					</>
				) : (
					'Its page stays closed.'
				)}{' '}
				Recurring gifts started on it keep charging until they’re stopped.
			</p>
		</Modal>
	);
}

type DeleteConfirmProps = {
	readonly name: string;
	readonly deleting: boolean;
	readonly onDelete: () => void;
	readonly onCancel: () => void;
	readonly refusal?: string | null | undefined;
};

/** Delete campaign, for one never published: that it is final. */
export function DeleteConfirm({ name, deleting, onDelete, onCancel, refusal }: DeleteConfirmProps) {
	return (
		<Modal
			title={`Delete ${name}?`}
			danger="Delete campaign"
			dangerProps={held(deleting, onDelete)}
			refusal={<Refusal>{refusal}</Refusal>}
			cancel="Cancel"
			cancelProps={{ type: 'button', onClick: onCancel }}
			onDismiss={onCancel}
		>
			<p className="adm-prose">It was never published. This can’t be undone.</p>
		</Modal>
	);
}
