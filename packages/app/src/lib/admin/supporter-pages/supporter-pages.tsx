import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Field } from '@better-giving/operator/components/forms/Field';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { type ChangeEvent, type ReactNode, useId, useRef, useState } from 'react';
import { SCREEN_HEADING } from '$lib/admin/page-edit/confirms';
import { Refusal } from '$lib/admin/refusal';
import { type AdminActionData, resultFor, whichForm } from '$lib/admin/use-admin-form';
import { defineForm } from '$lib/forms/definition';
import {
	SUPPORTER_END_INPUT,
	SUPPORTER_SETTING_FORM_ID,
	SUPPORTER_SETTING_INPUT
} from '$lib/supporters/input';
import { type ReviewState, SUPPORTER_PAGE_STATUS_WORDS } from '$lib/supporters/page-status';
import {
	APPROVE_SCHEMA,
	BULK_SCHEMA,
	DECLINE_SCHEMA,
	END_SCHEMA,
	SUPPORTER_PAGES_FORMS,
	UNBLOCK_SCHEMA
} from '$lib/supporters/pages-forms';

export type ReviewAction = {
	readonly pending: boolean;
	/** which form is being sent, while one is: every press on a screen shares this one action. */
	readonly sending: FormDataEntryValue | null;
	readonly answer: AdminActionData;
	readonly submit: (body: FormData) => void;
};

export const APPROVE = defineForm({ id: SUPPORTER_PAGES_FORMS.approve, schema: APPROVE_SCHEMA });
export const DECLINE = defineForm({ id: SUPPORTER_PAGES_FORMS.decline, schema: DECLINE_SCHEMA });
export const END = defineForm({ id: SUPPORTER_PAGES_FORMS.end, schema: END_SCHEMA });
export const BULK = defineForm({ id: SUPPORTER_PAGES_FORMS.bulk, schema: BULK_SCHEMA });
export const UNBLOCK = defineForm({ id: SUPPORTER_PAGES_FORMS.unblock, schema: UNBLOCK_SCHEMA });
export const SETTING = defineForm({
	id: SUPPORTER_SETTING_FORM_ID,
	schema: SUPPORTER_SETTING_INPUT
});

export function reviewBody(form: { id: string }, fields: Record<string, string>) {
	const body = new FormData();
	const { name, value } = whichForm(form.id);
	body.set(name, value);
	for (const [key, entry] of Object.entries(fields)) body.set(key, entry);
	return body;
}

export function refusalOf(form: { id: string }, action: ReviewAction) {
	if (action.pending) return;
	const error = resultFor(form, action.answer)?.error;
	return Object.values(error ?? {})
		.flat()
		.find((entry) => typeof entry === 'string');
}

export function ReviewStatus({ state, detail = false }: { state: ReviewState; detail?: boolean }) {
	const tone =
		state === 'live' ? 'done' : state === 'declined' || state === 'ended' ? 'note' : 'attention';
	return (
		<StatusWord tone={tone}>
			{detail && state === 'waiting' ? 'Waiting for approval' : SUPPORTER_PAGE_STATUS_WORDS[state]}
		</StatusWord>
	);
}

type DecisionProps = {
	readonly reviewAction: ReviewAction;
	readonly title: string;
	readonly confirm: string;
	readonly messageLabel: string;
	readonly id: string;
	readonly children: ReactNode;
	readonly onCancel: () => void;
	readonly blockEmail?: string;
	readonly eligibility?: string;
	readonly waiting?: number;
	/** nothing is left to do: once a refusal has said why, the press is held. */
	readonly over?: boolean;
};

export function Decision({
	reviewAction,
	title,
	confirm,
	messageLabel,
	id,
	children,
	onCancel,
	blockEmail,
	eligibility,
	waiting,
	over = false
}: DecisionProps) {
	const cancel = useRef<HTMLButtonElement>(null);
	const messageId = useId();
	const [message, setMessage] = useState('');
	const [blocking, setBlocking] = useState(false);
	const [declining, setDeclining] = useState(false);
	const [checked, setChecked] = useState(false);
	const [openingAnswer] = useState(reviewAction.answer);
	const { pending, answer } = reviewAction;
	const refusal = openingAnswer !== answer ? refusalOf({ id }, reviewAction) : null;
	if (!pending && answer !== openingAnswer && answer?.landed) return null;
	const held = over && Boolean(refusal);
	const showMessage = waiting === undefined || declining;
	const read = SUPPORTER_END_INPUT.safeParse({ message: showMessage ? message : '' });
	const error = read.success ? null : read.error.issues[0]?.message;
	function dismiss() {
		if (!pending) onCancel();
	}
	const submitProps = {
		type: 'submit',
		'aria-busy': pending || undefined,
		'aria-disabled': pending || held || undefined
	} as const;
	return (
		<form
			method="post"
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				if (pending || held) return;
				setChecked(true);
				if (error) {
					document.getElementById(messageId)?.focus();
					return;
				}
				reviewAction.submit(new FormData(event.currentTarget));
			}}
		>
			<input {...whichForm(id)} />
			<Modal
				alert
				busy={pending}
				title={title}
				{...(showMessage
					? { danger: confirm, dangerProps: submitProps }
					: { commit: confirm, commitProps: submitProps })}
				refusal={<Refusal className="adm-dialog__refusal--ink">{refusal}</Refusal>}
				cancel="Cancel"
				cancelProps={{
					type: 'button',
					ref: cancel,
					'aria-disabled': pending || undefined,
					onClick: dismiss
				}}
				initialFocus={cancel}
				fallbackFocus={SCREEN_HEADING}
				onDismiss={dismiss}
			>
				{children}
				{waiting !== undefined && waiting > 0 && (
					<label className="adm-review-check">
						<input
							type="checkbox"
							name="decline"
							className="ds-checkbox"
							checked={declining}
							disabled={pending}
							onChange={(event) => setDeclining(event.currentTarget.checked)}
						/>
						{waiting === 1
							? 'Also decline the waiting request'
							: `Also decline all ${waiting} waiting requests`}
					</label>
				)}
				{showMessage ? (
					<Field
						as="textarea"
						id={messageId}
						name="message"
						label={messageLabel}
						optional
						value={message}
						readOnly={pending}
						error={checked ? error : null}
						onChange={(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
							setMessage(event.currentTarget.value)
						}
					/>
				) : (
					<input type="hidden" name="message" value="" />
				)}
				{blockEmail && (
					<label className="adm-review-check">
						<input
							type="checkbox"
							name="block"
							checked={blocking}
							onChange={(e) => setBlocking(e.target.checked)}
							className="ds-checkbox"
							disabled={pending}
						/>
						Block campaign requests from {blockEmail}
					</label>
				)}
				{blockEmail && (
					<p className="adm-review-note">
						{blocking
							? 'They won’t be able to send new campaigns or changes until you unblock this address.'
							: eligibility}
					</p>
				)}
			</Modal>
		</form>
	);
}
