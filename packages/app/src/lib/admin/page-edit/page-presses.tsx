import { Button } from '@better-giving/operator/components/controls/Button';
import { Section } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { useState } from 'react';
import { useSubmit } from 'react-router';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import {
	DELETE_FORM_ID,
	DISCARD_FORM_ID,
	END_FORM_ID,
	RESET_FORM_ID
} from '$lib/page/publish-form';
import { DeleteConfirm, DiscardConfirm, EndConfirm, ResetConfirm } from './confirms';
import { formRefusal, useScreenAnswer, useScreenWrite } from './section-card';

// the presses on a whole page that ask first: Discard changes, which puts the draft back to the
// live page, the Donation page's Reset to default, and a campaign's End and Delete. each posts to
// the screen's action under its form id ($lib/page/publish-form.ts) against the version the screen
// was drawn at, from its card.

/**
 * a press posting `id` and nothing else, against `version`, and the question it asks first. the
 * screen keeps its last answer until the next navigation, so the question holds the answer it opened
 * or was last pressed over, and says a refusal only from a later one.
 */
function usePagePress(id: string, version: number) {
	const submit = useSubmit();
	const { posted } = useScreenWrite();
	const answer = useScreenAnswer();
	const [question, setQuestion] = useState<{ readonly over: typeof answer } | null>(null);
	return {
		asking: question !== null,
		ask: () => setQuestion({ over: answer }),
		cancel: () => setQuestion(null),
		busy: posted === id,
		refusal: question === null || question.over === answer ? null : formRefusal({ id }, answer),
		press: () => {
			setQuestion({ over: answer });
			const body = new FormData();
			body.set(WHICH_FORM, id);
			body.set(RECORD_VERSION, String(version));
			submit(body, { method: 'post' });
		}
	};
}

/**
 * the notice in the cards' place over a draft the read rule refuses ($lib/server/pages/document.ts),
 * with Discard changes where the live page reads.
 */
export function UnreadableDraft({
	version,
	discardable,
	noun
}: {
	readonly version: number;
	readonly discardable: boolean;
	readonly noun: 'campaign' | 'Home page';
}) {
	const discard = usePagePress(DISCARD_FORM_ID, version);
	return (
		<>
			<Banner
				tone="blocker"
				word="This draft can’t be read"
				actions={
					discardable ? (
						<Button type="button" variant="danger" onClick={discard.ask}>
							Discard changes
						</Button>
					) : undefined
				}
			>
				{discardable
					? `It has content the ${noun} no longer supports. Discard changes to go back to the live page.`
					: `It has content the ${noun} no longer supports, and there is no live page to go back to.`}
			</Banner>
			{discard.asking ? (
				<DiscardConfirm
					discarding={discard.busy}
					onDiscard={discard.press}
					onCancel={discard.cancel}
					refusal={discard.refusal}
				/>
			) : null}
		</>
	);
}

/** the Donation page's Reset to default, offered while it holds edits to reset. */
export function ResetCard({ version }: { readonly version: number }) {
	const reset = usePagePress(RESET_FORM_ID, version);
	return (
		<Section card>
			<h2>Reset to default</h2>
			<p className="adm-prose">Resets the draft and the live page to the default.</p>
			<div className="adm-actions">
				<Button type="button" variant="danger" onClick={reset.ask}>
					Reset to default
				</Button>
			</div>
			{reset.asking ? (
				<ResetConfirm
					resetting={reset.busy}
					onReset={reset.press}
					onCancel={reset.cancel}
					refusal={reset.refusal}
				/>
			) : null}
		</Section>
	);
}

/** End campaign, offered while the campaign is live or unpublished. */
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
	const end = usePagePress(END_FORM_ID, version);
	return (
		<Section card>
			<div className="adm-rowcard">
				<div>
					<h2>End campaign</h2>
					<p className="adm-hint">
						{isPublic
							? 'Its page shows it has ended and takes no more gifts. Gifts already made are kept.'
							: 'It stays off your site and gives up its address. Gifts already made are kept.'}
					</p>
				</div>
				<Button type="button" variant="danger" onClick={end.ask}>
					End campaign
				</Button>
			</div>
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
		</Section>
	);
}

/** Delete campaign, offered while it was never published. */
export function DeleteCard({ name, version }: { readonly name: string; readonly version: number }) {
	const remove = usePagePress(DELETE_FORM_ID, version);
	return (
		<Section card>
			<div className="adm-rowcard">
				<h2>Delete campaign</h2>
				<Button type="button" variant="danger" onClick={remove.ask}>
					Delete campaign
				</Button>
			</div>
			{remove.asking ? (
				<DeleteConfirm
					name={name}
					deleting={remove.busy}
					onDelete={remove.press}
					onCancel={remove.cancel}
					refusal={remove.refusal}
				/>
			) : null}
		</Section>
	);
}
