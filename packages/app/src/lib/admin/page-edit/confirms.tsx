import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { SettingRow } from '@better-giving/operator/components/data/SettingRow';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { useId } from 'react';

// the edit screens' questions, each a card over the screen that the caller puts up and takes down.
//
// each stops or destroys something, so each is the danger card: Reset to default and Discard changes
// list only what the press replaces, End campaign and Delete campaign say what follows. the act
// stands first, and Escape or a press on the ground is the way out the card names.
//
// the act holds its focus while it is in flight — `aria-disabled` and the press turned away, never
// `disabled` — and a refusal it comes back with is said inside the card, in a region that is there
// before it speaks and that the act is described by: the card is a modal, so anything said behind it
// is behind an inert page.

/** a pressed act's props, held while its write is in flight. */
function held(busy: boolean, act: () => void, describedBy: string | undefined) {
	return {
		type: 'button' as const,
		'aria-busy': busy,
		'aria-disabled': busy || undefined,
		'aria-describedby': describedBy,
		onClick: () => {
			if (!busy) act();
		}
	};
}

/** the refusal an act came back with, in the region that was waiting for it. */
function Refusal({ id, text }: { readonly id: string; readonly text: string | null | undefined }) {
	return (
		<p className="adm-dialog__refusal" id={id} role="status">
			{text ? (
				<StatusWord register="momentary" blocked mark="circle-alert">
					{text}
				</StatusWord>
			) : null}
		</p>
	);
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
const SCREEN_HEADING = {
	get current() {
		return document.querySelector<HTMLElement>('h1');
	}
};

/** the Home page's Reset to default: what it replaces, one row each, and that it is final. */
export function ResetConfirm({ resetting, onReset, onCancel, refusal }: ResetConfirmProps) {
	const refusalId = useId();
	return (
		<Modal
			title="Reset the Home page to default?"
			danger="Reset to default"
			dangerProps={held(resetting, onReset, refusal ? refusalId : undefined)}
			cancel="Cancel"
			cancelProps={{ type: 'button', onClick: onCancel }}
			fallbackFocus={SCREEN_HEADING}
			onDismiss={onCancel}
		>
			<div>
				<SettingRow label="Your draft" value="Replaced" />
				<SettingRow label="The published page" value="Replaced" />
			</div>
			<p className="adm-prose">This can’t be undone.</p>
			<Refusal id={refusalId} text={refusal} />
		</Modal>
	);
}

type DiscardConfirmProps = {
	readonly discarding: boolean;
	readonly onDiscard: () => void;
	readonly onCancel: () => void;
	readonly refusal?: string | null | undefined;
};

/** Discard changes: the draft goes back to what is live. */
export function DiscardConfirm({ discarding, onDiscard, onCancel, refusal }: DiscardConfirmProps) {
	const refusalId = useId();
	return (
		<Modal
			title="Discard changes?"
			danger="Discard changes"
			dangerProps={held(discarding, onDiscard, refusal ? refusalId : undefined)}
			cancel="Cancel"
			cancelProps={{ type: 'button', onClick: onCancel }}
			onDismiss={onCancel}
		>
			<div>
				<SettingRow label="Your draft" value="Back to the live page" />
			</div>
			<Refusal id={refusalId} text={refusal} />
		</Modal>
	);
}

type EndConfirmProps = {
	readonly name: string;
	/** where donors reach the campaign, `/winter-coats`. */
	readonly address: string | null;
	/** whether donors reach it there now; an unpublished campaign gives the address up on End. */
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
	const refusalId = useId();
	return (
		<Modal
			title={`End ${name}?`}
			danger="End campaign"
			dangerProps={held(ending, onEnd, refusal ? refusalId : undefined)}
			cancel="Cancel"
			cancelProps={{ type: 'button', onClick: onCancel }}
			fallbackFocus={SCREEN_HEADING}
			onDismiss={onCancel}
		>
			<p className="adm-prose">
				{isPublic ? (
					<>
						<code className="adm-chip">{address}</code> will say the campaign has ended and link to{' '}
						<code className="adm-chip">/</code>.
					</>
				) : (
					<>
						It stays off your site. Another campaign can then take{' '}
						<code className="adm-chip">{address}</code>.
					</>
				)}{' '}
				Monthly gifts started on it keep charging until they’re stopped.
			</p>
			<Refusal id={refusalId} text={refusal} />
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
	const refusalId = useId();
	return (
		<Modal
			title={`Delete ${name}?`}
			danger="Delete campaign"
			dangerProps={held(deleting, onDelete, refusal ? refusalId : undefined)}
			cancel="Cancel"
			cancelProps={{ type: 'button', onClick: onCancel }}
			onDismiss={onCancel}
		>
			<p className="adm-prose">It was never published. This can’t be undone.</p>
			<Refusal id={refusalId} text={refusal} />
		</Modal>
	);
}
