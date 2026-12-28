import { Button } from '@better-giving/operator/components/controls/Button';
import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import type { getFormProps } from '@conform-to/react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type FetcherWithComponents, useFetcher } from 'react-router';
import type { FormRejection } from '$lib/forms/definition';
import type { PledgeRailStanding } from '$lib/payments/pledge-rail-forms';
import { ScreenHeading } from '../crumbs';
import { PressAnswer } from '../refusal';
import { resultFor, whichForm } from '../use-admin-form';

// the page of a gift no processor settles, Stocks or IRA (QCD)
// (../../../routes/_app.admin.payments.stocks.tsx, ../../../routes/_app.admin.payments.ira.tsx): the
// details a donor is shown, and whether donors are offered it.
//
// enabling is the form's own submit, so nothing is live until every box is filled. Disable posts
// through its own fetcher, never as a submit of that form, and keeps the details saved.

/** what a press on the page answers, or the refusal of one that never reached the server. */
export type PledgeRailAnswer = {
	readonly form?: FormRejection;
	readonly outcome?: 'saved' | 'disabled';
};

/** the word beside the page's name, and beside the rail's on the list of them, while it is not on. */
export const PLEDGE_RAIL_WORDS = { off: 'Off', not_set_up: 'Not set up' } as const;

type PledgeRailPageProps = {
	readonly title: string;
	readonly intro: string;
	/** the sentence the intro gains once the rail is on. */
	readonly live: string;
	/** the sentence that ends the intro whether or not the rail is on, after `live` where it shows. */
	readonly closing?: string;
	readonly enable: string;
	readonly disable: string;
	/** the Disable press's form, which states no box. */
	readonly offForm: { readonly id: string };
	readonly standing: PledgeRailStanding;
	readonly save: FetcherWithComponents<PledgeRailAnswer>;
	/** conform's form props (`getFormProps`), for the form the page mounted. */
	readonly form: ReturnType<typeof getFormProps>;
	/** the form-level refusal: a press that never reached the server. */
	readonly refusal: string | undefined;
	readonly children: ReactNode;
};

export function PledgeRailPage({
	title,
	intro,
	live,
	closing,
	enable,
	disable,
	offForm,
	standing,
	save,
	form,
	refusal,
	children
}: PledgeRailPageProps) {
	const enabled = standing === 'on';
	const off = useFetcher<PledgeRailAnswer>();
	// each fetcher's answer as the last press of either kind found it: what it says is about the rail
	// before that press, and a refusal standing over a later press that landed asks for one already
	// made. each returns only with its fetcher's next answer.
	const [spent, setSpent] = useState<{
		readonly save: PledgeRailAnswer | undefined;
		readonly off: PledgeRailAnswer | undefined;
	}>({ save: undefined, off: undefined });
	const spendAnswers = () => setSpent({ save: save.data, off: off.data });
	// the boxes as the last save sent them, and whether they still read so: a Saved standing over a
	// box edited since, during the save included, is a claim the edit is stored.
	const sent = useRef<Boxes | null>(null);
	// the boxes as the last keystroke or save left them, read before a reset puts them back.
	const typed = useRef<Boxes | null>(null);
	const [edited, setEdited] = useState(false);

	const busy = save.state !== 'idle';
	const disabling = off.state !== 'idle';
	const answer = busy ? undefined : save.data;
	const saved = enabled && answer?.outcome === 'saved' && spent.save !== answer && !edited;
	const saveRefused = spent.save === save.data ? undefined : refusal;
	const disableRefused =
		disabling || spent.off === off.data
			? undefined
			: resultFor(offForm, off.data)?.error?.['']?.[0];

	// a rail turned off shows what is saved, with no box flagged. conform's marks are cleared by the
	// form element's reset (`onReset` in @conform-to/dom's form.js).
	const wasEnabled = useRef(enabled);
	useLayoutEffect(() => {
		const disabled = wasEnabled.current && !enabled;
		wasEnabled.current = enabled;
		if (!disabled) return;
		sent.current = null;
		typed.current = null;
		document.forms.namedItem(form.id)?.reset();
	}, [enabled, form.id]);

	// the press the reader was on goes with the state it drew.
	useHeadingFocusWhenGone(!saved);
	useHeadingFocusWhenGone(enabled);

	return (
		<Column>
			<ScreenHeading
				title={title}
				status={
					standing === 'on' ? undefined : (
						<StatusWord secondary>{PLEDGE_RAIL_WORDS[standing]}</StatusWord>
					)
				}
				description={[intro, enabled ? live : null, closing]
					.filter((sentence) => sentence != null)
					.join(' ')}
			/>
			<save.Form
				method="post"
				className="adm-stack"
				{...form}
				onSubmit={(event) => {
					form.onSubmit(event);
					// conform's own validation passes are submits it cancels; only one it lets through posts.
					if (event.defaultPrevented) return;
					// Enter in a box submits with the button unmounted under Saved, or held while a save is
					// out: neither has anything new to send.
					if (busy || saved) {
						event.preventDefault();
						return;
					}
					sent.current = boxesOf(event.currentTarget);
					typed.current = sent.current;
					setEdited(false);
					spendAnswers();
				}}
				onInput={(event) => {
					const now = boxesOf(event.currentTarget);
					typed.current = now;
					setEdited(!sameBoxes(now, sent.current));
				}}
				// a landed save that moved the record resets the boxes onto it (`useAdminForm`); a box
				// edited since the press is put back as it was typed, and the rest keep the stored value.
				onReset={(event) => {
					const kept = editedSince(typed.current, sent.current);
					typed.current = null;
					setEdited(false);
					if (kept.length === 0) return;
					const saveForm = event.currentTarget;
					// after the reset itself, which a browser runs once this event is dispatched.
					queueMicrotask(() => retype(saveForm, kept));
				}}
			>
				<input {...whichForm(form.id)} />
				{children}
				<PressAnswer
					id={`${form.id}-refusal`}
					refusal={saveRefused === undefined ? null : <FieldMessage>{saveRefused}</FieldMessage>}
				>
					<div className="adm-actions">
						{saved ? null : (
							<Button
								type="submit"
								variant="primary"
								aria-busy={busy || undefined}
								aria-disabled={busy || undefined}
								aria-describedby={saveRefused === undefined ? undefined : `${form.id}-refusal`}
							>
								{enabled ? 'Save' : enable}
							</Button>
						)}
						{/* mounted in every state, so the word arriving in it is a change a reader is told. */}
						<p role="status">
							{saved ? <StatusWord register="momentary">Saved</StatusWord> : null}
						</p>
					</div>
				</PressAnswer>
			</save.Form>
			{enabled ? (
				<off.Form
					method="post"
					className="adm-lastpress"
					onSubmit={(event) => {
						if (disabling) event.preventDefault();
						else spendAnswers();
					}}
				>
					<input {...whichForm(offForm.id)} />
					<PressAnswer
						id={`${offForm.id}-refusal`}
						refusal={
							disableRefused === undefined ? null : <FieldMessage>{disableRefused}</FieldMessage>
						}
					>
						<div className="adm-actions">
							<button
								type="submit"
								className="ds-text-btn ds-text-btn-sm"
								aria-busy={disabling || undefined}
								aria-disabled={disabling || undefined}
								aria-describedby={
									disableRefused === undefined ? undefined : `${offForm.id}-refusal`
								}
							>
								{disable}
							</button>
						</div>
					</PressAnswer>
				</off.Form>
			) : null}
		</Column>
	);
}

/** what the form's boxes hold, by name. */
type Boxes = Readonly<Record<string, string>>;

function boxesOf(form: HTMLFormElement): Boxes {
	return Object.fromEntries([...new FormData(form)].map(([name, value]) => [name, String(value)]));
}

function sameBoxes(left: Boxes, right: Boxes | null): boolean {
	return right !== null && Object.entries(left).every(([name, value]) => right[name] === value);
}

/** each box holding something other than the save sent, as its name and what it holds. */
function editedSince(typed: Boxes | null, sent: Boxes | null): [string, string][] {
	if (typed === null || sent === null) return [];
	return Object.entries(typed).filter(([name, value]) => sent[name] !== value);
}

/**
 * each box written back as it was typed, with the `input` a keystroke fires, so conform's value and
 * the form's own `onInput` read it as typed.
 */
function retype(form: HTMLFormElement, boxes: readonly [string, string][]): void {
	for (const [name, value] of boxes) {
		const box = form.elements.namedItem(name);
		if (!(box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement)) continue;
		box.value = value;
		box.dispatchEvent(new Event('input', { bubbles: true }));
	}
}

/**
 * focus moved to the page's heading on the render `present` turns false, where the reader was left on
 * the document. keyed on the change, so a page opened in that state takes no focus.
 */
function useHeadingFocusWhenGone(present: boolean) {
	const was = useRef(present);
	useEffect(() => {
		const went = was.current && !present;
		was.current = present;
		if (!went) return;
		const active = document.activeElement;
		if (active === null || active === document.body) {
			document.querySelector<HTMLElement>('main h1')?.focus();
		}
	}, [present]);
}
