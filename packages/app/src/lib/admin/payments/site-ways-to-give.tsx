import type { Frequency } from '@better-giving/form/v1';
import { useEffect, useId, useRef, useState } from 'react';
import { useFetcher, useFetchers } from 'react-router';
import type { FormRejection } from '$lib/forms/definition';
import {
	type ChoosableMethod,
	choiceTakes,
	drawsChoice,
	type GivingChoice,
	type SubmittedChoice,
	type Wallet,
	waysHere,
	withUndrawn
} from '$lib/forms/giving-choice';
import {
	allFormTakes,
	type FormOnSite,
	formStopped,
	type GivingChoiceBoxes,
	SITE_CHOICE_FORM_ID,
	submittedChoice
} from '$lib/forms/giving-choice-input';
import { resultFor, whichForm } from '../use-admin-form';
import { type HeldBox, heldChoice, submittedBoxes, ticked, WaysToGiveList } from '../ways-to-give';

// the payment methods, their order and how often a gift by each may be made, for the whole site,
// under the cards of /admin/payments (../../../routes/_app.admin.payments._index.tsx, whose action
// answers each save).
//
// there is no Save: each change is on the screen at once and is saved behind it, one at a time, so
// the last one made is the last one stored. one that is not stored is taken back, with why under the
// list.

export type SiteOfferDrawn = {
	readonly methods: readonly ChoosableMethod[];
	readonly frequencies: readonly Frequency[];
	readonly choice: GivingChoice | null;
	readonly wallets: readonly Wallet[];
};

/** what a save answers, or the refusal of one that never reached the server. */
type ChoiceAnswer = { readonly form?: FormRejection; readonly choice?: 'saved' };

type SiteWaysToGiveProps = {
	readonly offer: SiteOfferDrawn;
	/** the forms a change here can leave with no way to give. */
	readonly forms: readonly FormOnSite[];
	/** the list is the only group on its screen: no outer box, and no visible sub-heading repeating the page title. */
	readonly plain?: boolean | undefined;
};

export function SiteWaysToGive({ offer, forms, plain = false }: SiteWaysToGiveProps) {
	return drawsChoice(waysHere(offer), offer.choice) ? (
		<Choice offer={offer} forms={forms} plain={plain} />
	) : null;
}

function Choice({ offer, forms, plain = false }: SiteWaysToGiveProps) {
	const id = useId();
	const save = useFetcher<ChoiceAnswer>({ key: SITE_CHOICE_FORM_ID });
	const pressed = useFetchers().some(({ key }) => key !== SITE_CHOICE_FORM_ID);
	const [held, setHeld] = useState(() => heldChoice(offer.choice));
	// the last choice the server stored, the one the last save sent, and how that save put it.
	const [stored, setStored] = useState(held);
	const sent = useRef(held);
	const asked = useRef<SubmittedChoice | null>(null);
	const answered = useRef<ChoiceAnswer | undefined>(undefined);

	const available = waysHere(offer);
	const errors = resultFor({ id: SITE_CHOICE_FORM_ID }, save.data)?.error;
	// gone while the next save is out, so the same refusal twice is told twice.
	const refused =
		save.state === 'submitting' ? undefined : (errors?.ways_to_give?.[0] ?? errors?.['']?.[0]);

	useEffect(() => {
		if (save.state === 'submitting') return;
		if (save.data !== answered.current) {
			answered.current = save.data;
			// the action's own rule, so a box this screen did not draw stands here as it was stored.
			const now =
				save.data?.choice === 'saved' && asked.current !== null
					? withUndrawn(stored, asked.current)
					: stored;
			setStored(now);
			// a later change waiting to go is sent as it stands, and answered for itself.
			if (held === sent.current) {
				sent.current = now;
				// a press can land before this runs and be drawn after it: that change stands, and is
				// sent next.
				setHeld((drawn) => (drawn === held ? now : drawn));
				return;
			}
		}
		if (held === sent.current) return;
		sent.current = held;
		const boxes = submittedBoxes(held, available);
		asked.current = submittedChoice(boxes);
		// the screen reads every processor's account again after a save. this one changes nothing on
		// them, so it skips that read, except while a press made on a service's own page is still out:
		// landing after that press, it would end the read the press asked for, so it asks for its own.
		save.submit(choiceBody(boxes), {
			method: 'post',
			defaultShouldRevalidate: pressed
		});
	});

	/** a tick that is all a form or a campaign takes stays while it is. */
	const holds = (
		method: ChoosableMethod,
		frequency: Frequency,
		drawn: GivingChoice
	): HeldBox | null => {
		if (!choiceTakes(drawn, method, frequency)) return null;
		const without = ticked(drawn, method, frequency, false);
		const stopped = formStopped(drawn, without, { forms, shown: available });
		return stopped === null ? null : { why: allFormTakes(stopped, method, frequency) };
	};

	const errorId = `${id}-refusal`;
	return (
		<section className="adm-ways" aria-labelledby={`${id}-heading`}>
			{plain ? (
				<h2 id={`${id}-heading`} className="adm-vh">
					Ways to give
				</h2>
			) : (
				<hgroup>
					<h2 id={`${id}-heading`}>Order and how often</h2>
					<p>Only payment methods set up above show here.</p>
				</hgroup>
			)}
			<WaysToGiveList
				plain={plain}
				id={id}
				labelledBy={`${id}-heading`}
				errorId={errorId}
				refused={refused}
				held={held}
				available={available}
				wallets={offer.wallets}
				holds={holds}
				onChange={setHeld}
			/>
		</section>
	);
}

/** the choice as SITE_CHOICE_INPUT reads it. */
function choiceBody(boxes: GivingChoiceBoxes): FormData {
	const body = new FormData();
	const which = whichForm(SITE_CHOICE_FORM_ID);
	body.set(which.name, which.value);
	for (const [name, values] of Object.entries(boxes)) {
		for (const value of values) body.append(name, value);
	}
	return body;
}
