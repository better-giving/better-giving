import { type Frequency, PAYMENT_METHOD_LABELS } from '@better-giving/form/v1';
import { Button } from '@better-giving/operator/components/controls/Button';
import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { useEffect, useRef, useState } from 'react';
import {
	type ChoosableMethod,
	drawsChoice,
	type GivingChoice,
	leavesNoGift,
	narrowed,
	takesWithBenefit
} from '$lib/forms/giving-choice';
import type { ChoiceSource, FormGiving } from '$lib/forms/giving-choice-input';
import { drawnOf, type HeldBox, heldChoice, submittedBoxes, WaysToGiveList } from '../ways-to-give';

// the payment methods and how often on one donation form, chosen from what the site offers. a group
// of the form's settings or of its campaign's donation box, saved by their Save: a form left on the
// site's choice stores none of its own, so what changes under Payments reaches it.

/** what the list's elements are named from. a screen draws one list. */
const LIST_ID = 'ways-to-give';

/** brings the reader to the first One-time box in the list among `methods`. */
export function focusOneTime(methods: readonly ChoosableMethod[]) {
	const box = document.querySelector<HTMLElement>(
		methods.map((method) => `#${LIST_ID}-${method}-one_time`).join()
	);
	box?.scrollIntoView({ block: 'center' });
	// the ring is drawn after a mouse press too: it is all that marks the box the press led to.
	box?.focus({ preventScroll: true, focusVisible: true });
}

export type FormWaysToGiveProps = {
	readonly giving: FormGiving;
	/**
	 * whether the form gives something back: as its boxes stand on its own screen, and as saved on its
	 * campaign's, where the benefit is another card's.
	 */
	readonly givesBack: boolean;
	/** what the settings form refused the choice with. */
	readonly error: string | undefined;
	/** what the last save was refused with, a new one each time, and undefined where it was not. */
	readonly answer: object | undefined;
	/** told whether a save would store something else than what is saved. */
	readonly onChanged: (changed: boolean) => void;
	/** told whether a Monthly box is ticked, one a benefit holds included, and true as the list goes. */
	readonly onMonthly?: ((taken: boolean) => void) | undefined;
	/**
	 * told whether a One-time box a benefit can go with is ticked, and true once the list is taken away.
	 */
	readonly onTakesBenefit?: ((takes: boolean) => void) | undefined;
	/** told of a change to a refused choice, which the refusal is no longer about. */
	readonly onAnswered: () => void;
};

/** drawn afresh on what a save stored, as the settings' other boxes are reset onto it. */
export function FormWaysToGive(props: FormWaysToGiveProps) {
	const { offered, own } = props.giving;
	if (offered.length === 0 || (own === null && !drawsChoice(offered, null))) {
		return <input type="hidden" name="giving_choice" value={own === null ? 'site' : 'kept'} />;
	}
	return <Choice key={JSON.stringify([offered, own])} {...props} />;
}

function Choice({
	giving,
	givesBack,
	error,
	answer,
	onChanged,
	onMonthly,
	onTakesBenefit,
	onAnswered
}: FormWaysToGiveProps) {
	const { offered, wallets, own } = giving;
	const id = LIST_ID;
	const siteOrder = offered.map(({ method }) => method);
	const [seed] = useState(() => heldChoice(own, siteOrder));
	const [held, setHeld] = useState(seed);
	const [placed, setPlaced] = useState(0);
	/** whether the list stands as a press on Org default left it. */
	const [put, setPut] = useState(false);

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
	const source: ChoiceSource = put
		? 'site'
		: !changed
			? own === null
				? 'site'
				: 'kept'
			: matches
				? 'site'
				: 'own';
	// a choice of the form's own can stand just as the site's does, so a press on Org default is a
	// change to save even where every box is back as it was.
	const unsaved = changed || (put && own !== null);
	useEffect(() => {
		onChanged(unsaved);
		return () => onChanged(false);
	}, [unsaved, onChanged]);
	const monthly = drawnOf(held, offered).some(({ frequencies }) => frequencies.includes('monthly'));
	useEffect(() => {
		onMonthly?.(monthly);
		return () => onMonthly?.(true);
	}, [monthly, onMonthly]);
	const takesBenefit = !leavesNoGift(drawnOf(held, offered), true);
	useEffect(() => {
		onTakesBenefit?.(takesBenefit);
		return () => onTakesBenefit?.(true);
	}, [takesBenefit, onTakesBenefit]);

	const holds = (method: ChoosableMethod, frequency: Frequency): HeldBox | null =>
		!givesBack || takesWithBenefit(method, frequency)
			? null
			: { why: withBenefit(method, frequency), off: true };

	// a changed choice always has a tick here, so it is refused only for what the form gives back.
	const refused = givesBack ? error : undefined;
	const errorId = `${id}-refusal`;
	const group = useRef<HTMLDivElement>(null);
	// conform moves focus to a refused box by its name, and the boxes named here are hidden. a save is
	// pressed well below the list, so the reader is brought back to it, the message in view: to the
	// first box they can change, or the first where a benefit holds every one.
	useEffect(() => {
		if (refused === undefined || answer === undefined) return;
		const all = [...(group.current?.querySelectorAll<HTMLElement>('input[type="checkbox"]') ?? [])];
		(all.find((box) => box.getAttribute('aria-disabled') !== 'true') ?? all[0])?.focus();
		document.getElementById(errorId)?.scrollIntoView({ block: 'nearest' });
	}, [refused, answer, errorId]);

	const edited = () => {
		if (error !== undefined) onAnswered();
	};
	const submitted = submittedBoxes(held, offered);
	return (
		<div className="adm-ways" ref={group}>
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
						setPut(true);
						edited();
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
				errorId={refused === undefined ? undefined : errorId}
				held={held}
				available={offered}
				wallets={wallets}
				placed={placed}
				holds={holds}
				onChange={(next) => {
					setHeld(next);
					setPut(false);
					edited();
				}}
			/>
			{refused === undefined ? null : <FieldMessage id={errorId}>{refused}</FieldMessage>}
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
