import { FREQUENCIES, PAYMENT_METHOD_LABELS } from '@better-giving/form/v1';
import { InlineChoices } from '@better-giving/operator/components/forms/InlineChoices';
import { useEffect, useId, useState } from 'react';
import {
	drawsChoice,
	drawsFrequencies,
	type GivingChoice,
	type Wallet
} from '$lib/forms/giving-choice';
import {
	type ChoiceRefusal,
	type ChoiceSource,
	FREQUENCY_LABELS,
	ticksRefused
} from '$lib/forms/giving-choice-input';
import {
	asSubmitted,
	CadenceChecks,
	type DrawnChoice,
	drawnOf,
	type HeldChoice,
	heldChoice,
	MethodChecks,
	Refusal
} from '../ways-to-give';

// the payment methods and how often on one donation form: the site's, stated, or the form's own,
// chosen from what the site offers. a group of the form's settings, saved by their Save.

export type FormGiving = {
	/** what the site's choice leaves this form to pick from. */
	readonly offered: GivingChoice;
	readonly wallets: readonly Wallet[];
	/** what the form picked, or null while it follows the site. */
	readonly own: GivingChoice | null;
};

export type FormWaysToGiveProps = {
	readonly giving: FormGiving;
	/** the settings form's errors for the two lists, what is wrong first and how to fix it next. */
	readonly errors: Readonly<Record<ChoiceRefusal['box'], string[] | undefined>>;
	/** told whether what is on the screen differs from what is saved. */
	readonly onChanged: (changed: boolean) => void;
};

/** drawn afresh on what a save stored, as the settings' other boxes are reset onto it. */
export function FormWaysToGive(props: FormWaysToGiveProps) {
	const { offered, own } = props.giving;
	const key = JSON.stringify([offered, own]);
	if (offered.paymentMethods.length === 0 || (own === null && !drawsChoice(offered, null))) {
		return <input type="hidden" name="giving_choice" value={own === null ? 'site' : 'kept'} />;
	}
	return <Choice key={key} {...props} />;
}

const NAMES = {
	methods: {
		ticked: 'payment_methods',
		shown: 'payment_methods_shown',
		order: 'payment_methods_order'
	},
	cadences: { ticked: 'frequencies', shown: 'frequencies_shown' }
} as const;

function Choice({ giving: { offered, wallets, own }, errors, onChanged }: FormWaysToGiveProps) {
	const id = useId();
	const [source, setSource] = useState<'site' | 'own'>(own === null ? 'site' : 'own');
	const [seed] = useState(() => heldChoice(own, offered.paymentMethods));
	const [held, setHeld] = useState(seed);
	const drawn = drawnOf(held, offered, own);

	const saved = own === null ? 'site' : 'own';
	const changed =
		source !== saved || (source === 'own' && !sameTicks(drawn, drawnOf(seed, offered, own)));
	const submitted: ChoiceSource = source === 'own' && !changed ? 'kept' : source;
	useEffect(() => {
		onChanged(changed);
		return () => onChanged(false);
	}, [changed, onChanged]);

	const errorId = `${id}-refusal`;
	const list = (box: ChoiceRefusal['box']) => ({
		drawn,
		onChange: (next: (now: HeldChoice) => HeldChoice) => setHeld(next),
		refused: errors[box] === undefined ? [] : ticksRefused(box, asSubmitted(drawn)),
		errorId: errors[box] === undefined ? undefined : `${errorId}-${box}`
	});
	const refusalUnder = (box: ChoiceRefusal['box']) => {
		const [message, fix] = errors[box] ?? [];
		return message === undefined ? null : (
			<Refusal id={`${errorId}-${box}`} message={message} fix={fix} />
		);
	};

	return (
		<div className="adm-ways">
			<div className="adm-ways__group">
				<p className="adm-fieldset__legend" id={`${id}-name`}>
					Ways to give
				</p>
				<input type="hidden" name="giving_choice" value={submitted} />
				<InlineChoices
					type="radio"
					labelledBy={`${id}-name`}
					name="giving_choice_source"
					items={[
						{ value: 'site', label: 'Same as the site', checked: source === 'site' },
						{ value: 'own', label: 'Just for this form', checked: source === 'own' }
					]}
					onCheck={(value) => setSource(value === 'own' ? 'own' : 'site')}
				/>
			</div>
			{source === 'site' ? (
				<dl className="adm-ways__stated">
					<div>
						<dt>Payment methods</dt>
						<dd>
							{offered.paymentMethods.map((method) => PAYMENT_METHOD_LABELS[method]).join(', ')}
						</dd>
					</div>
					{drawsFrequencies(offered.frequencies, null) ? (
						<div>
							<dt>How often</dt>
							<dd>
								{FREQUENCIES.filter((frequency) => offered.frequencies.includes(frequency))
									.map((frequency) => FREQUENCY_LABELS[frequency])
									.join(', ')}
							</dd>
						</div>
					) : null}
				</dl>
			) : (
				<>
					<div className="adm-ways__group">
						<p className="ds-label" id={`${id}-methods-name`}>
							Payment methods
						</p>
						<MethodChecks
							id={`${id}-method`}
							labelledBy={`${id}-methods-name`}
							wallets={wallets}
							names={NAMES.methods}
							{...list('payment_methods')}
						/>
						{refusalUnder('payment_methods')}
					</div>
					{drawn.cadences.length === 0 ? null : (
						<div className="adm-ways__group">
							<p className="ds-label" id={`${id}-often-name`}>
								How often
							</p>
							<CadenceChecks
								labelledBy={`${id}-often-name`}
								names={NAMES.cadences}
								{...list('frequencies')}
							/>
							{refusalUnder('frequencies')}
						</div>
					)}
				</>
			)}
		</div>
	);
}

/** whether two choices tick the same methods in the same order, and the same cadences. */
function sameTicks(left: DrawnChoice, right: DrawnChoice): boolean {
	return JSON.stringify(asSubmitted(left).ticked) === JSON.stringify(asSubmitted(right).ticked);
}
