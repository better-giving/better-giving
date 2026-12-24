import { Button } from '@better-giving/operator/components/controls/Button';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { useState } from 'react';
import { useSubmit } from 'react-router';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import { DELETE_FORM_ID, END_FORM_ID, END_ZONE, RESET_FORM_ID } from '$lib/page/publish-form';
import { DeleteConfirm, EndConfirm, ResetConfirm } from './confirms';
import { formRefusal, useScreenAnswer, useScreenWrite } from './section-card';

// the presses on a whole page that ask first: the Donation page's Reset to default, and a campaign's
// End and Delete. each posts to the screen's action under its form id ($lib/page/publish-form.ts)
// against the version the screen was drawn at, from its card.

/**
 * a press posting `id` against `version`, with `boxes` as they read at the press, and the question
 * it asks first. the
 * screen keeps its last answer until the next navigation, so the question holds the answer it opened
 * or was last pressed over, and says a refusal only from a later one.
 */
function usePagePress(
	id: string,
	version: number,
	boxes: () => Readonly<Record<string, string>> = () => ({})
) {
	const submit = useSubmit();
	const { posted, writing } = useScreenWrite();
	const answer = useScreenAnswer();
	const [question, setQuestion] = useState<{ readonly over: typeof answer } | null>(null);
	return {
		asking: question !== null,
		held: writing,
		ask: () => setQuestion({ over: answer }),
		cancel: () => setQuestion(null),
		busy: posted === id,
		refusal: question === null || question.over === answer ? null : formRefusal({ id }, answer),
		press: () => {
			setQuestion({ over: answer });
			const body = new FormData();
			body.set(WHICH_FORM, id);
			body.set(RECORD_VERSION, String(version));
			for (const [name, value] of Object.entries(boxes())) body.set(name, value);
			submit(body, { method: 'post' });
		}
	};
}

/**
 * the notice in the cards' place over a page the read rule refuses ($lib/server/pages/document.ts).
 * `repair` is the way out the screen offers, where it offers one.
 */
export function UnreadablePage({
	noun,
	repair
}: {
	readonly noun: 'campaign' | 'Home page';
	readonly repair?: string;
}) {
	return (
		<Banner tone="blocker" word={`This ${noun} can’t be read`}>
			{`It has content the ${noun} no longer supports, so it can’t be edited here.`}
			{repair === undefined ? null : ` ${repair}`}
		</Banner>
	);
}

/** the Donation page's Reset to default, offered while it holds edits to reset. */
export function ResetCard({ version }: { readonly version: number }) {
	const reset = usePagePress(RESET_FORM_ID, version);
	return (
		<div className="adm-actions adm-edit-final">
			<Button
				type="button"
				variant="quiet"
				aria-disabled={reset.held || undefined}
				onClick={() => {
					if (!reset.held) reset.ask();
				}}
			>
				Reset to default
			</Button>
			{reset.asking ? (
				<ResetConfirm
					resetting={reset.busy}
					onReset={reset.press}
					onCancel={reset.cancel}
					refusal={reset.refusal}
				/>
			) : null}
		</div>
	);
}

/** End campaign, offered while a campaign that has been published has not ended. */
export function EndCard({
	name,
	address,
	isPublic,
	version
}: {
	readonly name: string;
	readonly address: string | null;
	readonly isPublic: boolean;
	readonly version: number;
}) {
	const end = usePagePress(END_FORM_ID, version, () => ({
		[END_ZONE]: Intl.DateTimeFormat().resolvedOptions().timeZone
	}));
	return (
		<div className="adm-actions adm-edit-final">
			<Button
				type="button"
				variant="quiet"
				aria-disabled={end.held || undefined}
				onClick={() => {
					if (!end.held) end.ask();
				}}
			>
				End campaign
			</Button>
			{end.asking ? (
				<EndConfirm
					name={name}
					address={address}
					isPublic={isPublic}
					ending={end.busy}
					onEnd={end.press}
					onCancel={end.cancel}
					refusal={end.refusal}
				/>
			) : null}
		</div>
	);
}

/** Delete campaign, offered while it was never published. */
export function DeleteCard({ name, version }: { readonly name: string; readonly version: number }) {
	const remove = usePagePress(DELETE_FORM_ID, version);
	return (
		<div className="adm-actions adm-edit-final">
			<Button
				type="button"
				variant="quiet"
				aria-disabled={remove.held || undefined}
				onClick={() => {
					if (!remove.held) remove.ask();
				}}
			>
				Delete campaign
			</Button>
			{remove.asking ? (
				<DeleteConfirm
					name={name}
					deleting={remove.busy}
					onDelete={remove.press}
					onCancel={remove.cancel}
					refusal={remove.refusal}
				/>
			) : null}
		</div>
	);
}
