import { type Frequency, PAYMENT_METHOD_LABELS } from '@better-giving/form/v1';
import { Button } from '@better-giving/operator/components/controls/Button';
import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { useEffect, useId, useState } from 'react';
import {
	type ChoosableMethod,
	drawsChoice,
	type GivingChoice,
	narrowed,
	takesWithBenefit,
	type Wallet
} from '$lib/forms/giving-choice';
import type { ChoiceSource } from '$lib/forms/giving-choice-input';
import { drawnOf, type HeldBox, heldChoice, submittedBoxes, WaysToGiveList } from '../ways-to-give';

// the payment methods and how often on one donation form, chosen from what the site offers. a group
// of the form's settings, saved by their Save: a form left on the site's choice stores none of its
// own, so what changes under Payments reaches it.

export type FormGiving = {
	/** what the site's choice leaves this form to pick from. */
	readonly offered: GivingChoice;
	readonly wallets: readonly Wallet[];
	/** what the form picked, or null while it follows the site. */
	readonly own: GivingChoice | null;
};

export type FormWaysToGiveProps = {
	readonly giving: FormGiving;
	/** whether the form gives something back, as its boxes stand on the screen. */
	readonly givesBack: boolean;
	/** what the settings form refused the choice with. */
	readonly error: string | undefined;
	/** told whether what is on the screen differs from what is saved. */
	readonly onChanged: (changed: boolean) => void;
};

/** drawn afresh on what a save stored, as the settings' other boxes are reset onto it. */
export function FormWaysToGive(props: FormWaysToGiveProps) {
	const { offered, own } = props.giving;
	if (offered.length === 0 || (own === null && !drawsChoice(offered, null))) {
		return <input type="hidden" name="giving_choice" value={own === null ? 'site' : 'kept'} />;
	}
	return <Choice key={JSON.stringify([offered, own])} {...props} />;
}

function Choice({ giving, givesBack, error, onChanged }: FormWaysToGiveProps) {
	const { offered, wallets, own } = giving;
	const id = useId();
	const siteOrder = offered.map(({ method }) => method);
	const [seed] = useState(() => heldChoice(own, siteOrder));
	const [held, setHeld] = useState(seed);
	const [placed, setPlaced] = useState(0);

	/** what decides whether Org default is drawn pressed, which leaves out a box a benefit holds. */
	const stated = (choice: GivingChoice) =>
		JSON.stringify(
			givesBack ? narrowed(drawnOf(choice, offered), takesWithBenefit) : drawnOf(choice, offered)
		);
	const onSite = stated(held) === stated(offered);
	const boxes = JSON.stringify(drawnOf(held, offered));
	const changed = boxes !== JSON.stringify(drawnOf(seed, offered));
	// a box a benefit holds counts here: a choice of the form's own that differs from the site's only
	// there is what donors get back once the benefit is off.
	const matches = boxes === JSON.stringify(drawnOf(offered, offered));
	const source: ChoiceSource = !changed
		? own === null
			? 'site'
			: 'kept'
		: matches
			? 'site'
			: 'own';
	useEffect(() => {
		onChanged(changed);
		return () => onChanged(false);
	}, [changed, onChanged]);

	const holds = (method: ChoosableMethod, frequency: Frequency): HeldBox | null =>
		!givesBack || takesWithBenefit(method, frequency)
			? null
			: { why: withBenefit(method, frequency), off: true };

	const errorId = `${id}-refusal`;
	const submitted = submittedBoxes(held, offered);
	return (
		<div className="adm-ways">
			<div className="adm-ways__head">
				<p className="adm-fieldset__legend" id={`${id}-name`}>
					Ways to give
				</p>
				<Button
					type="button"
					size="sm"
					mark={onSite ? 'check' : undefined}
					aria-pressed={onSite}
					onClick={() => {
						if (onSite) return;
						setHeld(heldChoice(null, siteOrder));
						setPlaced((times) => times + 1);
					}}
				>
					Org default
				</Button>
			</div>
			<input type="hidden" name="giving_choice" value={source} />
			{Object.entries(submitted).flatMap(([name, values]) =>
				values.map((value) => (
					<input key={`${name} ${value}`} type="hidden" name={name} value={value} />
				))
			)}
			<WaysToGiveList
				id={id}
				labelledBy={`${id}-name`}
				errorId={error === undefined ? undefined : errorId}
				held={held}
				available={offered}
				wallets={wallets}
				placed={placed}
				holds={holds}
				onChange={setHeld}
			/>
			{error === undefined ? null : <FieldMessage id={errorId}>{error}</FieldMessage>}
		</div>
	);
}

/** a method in the middle of a sentence, where it is one a benefit rules out. */
const IN_A_SENTENCE: Readonly<Partial<Record<ChoosableMethod, string>>> = {
	daf: 'a donor-advised fund',
	crypto: 'crypto',
	stock: 'stocks',
	ira_qcd: 'an IRA'
};

/** why a form with a benefit does not take a gift by `method` at `frequency`. */
function withBenefit(method: ChoosableMethod, frequency: Frequency): string {
	if (frequency !== 'one_time') return 'Gifts with a benefit are one-time only';
	return `Gifts with a benefit can’t be made with ${IN_A_SENTENCE[method] ?? PAYMENT_METHOD_LABELS[method]}`;
}
