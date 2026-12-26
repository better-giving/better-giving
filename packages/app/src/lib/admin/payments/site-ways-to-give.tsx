import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { useEffect, useId, useRef, useState } from 'react';
import { href, Link, useFetcher, useFetchers } from 'react-router';
import type { FormRejection } from '$lib/forms/definition';
import {
	drawsChoice,
	type GivingChoice,
	type SubmittedChoice,
	type Wallet
} from '$lib/forms/giving-choice';
import {
	type ChoiceRefusal,
	SITE_CHOICE_FORM_ID,
	submittedProblem,
	ticksRefused
} from '$lib/forms/giving-choice-input';
import { resultFor, whichForm } from '../use-admin-form';
import {
	asSubmitted,
	CadenceChecks,
	drawnOf,
	heldChoice,
	MethodChecks,
	Refusal
} from '../ways-to-give';

// the payment methods, their order and how often a gift may repeat, for the whole site, at the top of
// /admin/payments (../../../routes/_app.admin.payments.tsx, whose action answers each save).
//
// there is no Save: each change is on the screen at once and is saved behind it, one at a time, so
// the last one made is the last one stored. a refused choice stays as it was ticked, with what is
// wrong under it, until it is put right.

export type SiteOfferDrawn = {
	readonly methods: GivingChoice['paymentMethods'];
	readonly frequencies: GivingChoice['frequencies'];
	readonly choice: GivingChoice | null;
	readonly wallets: readonly Wallet[];
};

/** what a save answers, or the refusal of one that never reached the server. */
type ChoiceAnswer = {
	readonly form?: FormRejection;
	readonly choice?: 'saved';
	/** the form the site's choice would leave with no way to give. */
	readonly stopped?: {
		readonly id: string;
		readonly name: string;
		readonly campaignId: string | null;
	};
};

export function SiteWaysToGive({ offer }: { readonly offer: SiteOfferDrawn }) {
	return drawsChoice(takenBy(offer), offer.choice) ? <Choice offer={offer} /> : null;
}

/** what the site can take today, whatever staff chose. */
const takenBy = ({ methods, frequencies }: SiteOfferDrawn): GivingChoice => ({
	paymentMethods: methods,
	frequencies
});

function Choice({ offer }: { readonly offer: SiteOfferDrawn }) {
	const id = useId();
	const save = useFetcher<ChoiceAnswer>({ key: SITE_CHOICE_FORM_ID });
	const pressed = useFetchers().some(({ key }) => key !== SITE_CHOICE_FORM_ID);
	const [held, setHeld] = useState(() => heldChoice(offer.choice));
	// the last choice the server stored, and the one the last save sent.
	const [stored, setStored] = useState(held);
	const sent = useRef(held);
	const answered = useRef<ChoiceAnswer | undefined>(undefined);

	const drawn = drawnOf(held, takenBy(offer), offer.choice);
	const submitted = asSubmitted(drawn);
	// a choice stored before a method lapsed can be one that no longer stands, and is not the
	// screen's to refuse until it is changed.
	const problem = held === stored ? null : submittedProblem(submitted);
	const waiting = save.state === 'submitting';
	// the last answer stands while the next save is out, so a refusal does not blink away and back.
	const errors = resultFor({ id: SITE_CHOICE_FORM_ID }, save.data)?.error;
	const unreached = errors?.['']?.[0];
	const refusal = problem ?? refusalIn(errors);
	const stopped = problem === null ? save.data?.stopped : undefined;

	useEffect(() => {
		if (waiting) return;
		if (save.data !== answered.current) {
			answered.current = save.data;
			if (save.data?.choice === 'saved') setStored(sent.current);
			// a save that never got there puts back what is stored, unless a later change is waiting to go.
			if (unreached !== undefined && held === sent.current) {
				sent.current = stored;
				setHeld(stored);
				return;
			}
		}
		if (problem !== null || held === sent.current) return;
		sent.current = held;
		// the screen reads every processor's account again after a save. this one changes nothing on
		// them, so it skips that read, except while another press on the screen is out: landing after
		// that press, it would end the read the press asked for, so it asks for its own.
		save.submit(choiceBody(submitted), { method: 'post', defaultShouldRevalidate: pressed });
	});

	const refusedBox = refusal?.box;
	const refused =
		refusedBox === undefined
			? []
			: stopped === undefined
				? ticksRefused(refusedBox, submitted)
				: untickedSince(asSubmitted(drawnOf(stored, takenBy(offer), offer.choice)), submitted)[
						LISTS[refusedBox]
					];
	const errorId = `${id}-refusal`;
	const list = (box: ChoiceRefusal['box']) => ({
		drawn,
		onChange: setHeld,
		refused,
		errorId: refusedBox === box ? errorId : undefined
	});
	const refusalUnder = (box: ChoiceRefusal['box']) =>
		refusal === null || refusal.box !== box ? null : (
			<Refusal
				id={errorId}
				message={refusal.message}
				fix={stopped === undefined ? refusal.fix : <Stopped by={stopped} />}
				standing="Not saved"
			/>
		);

	return (
		<section className="adm-ways adm-ways--site" aria-labelledby={`${id}-heading`}>
			<h2 id={`${id}-heading`}>Ways to give</h2>
			<div className="adm-ways__group">
				<h3 id={`${id}-methods-name`}>Payment methods</h3>
				<MethodChecks
					id={`${id}-method`}
					labelledBy={`${id}-methods-name`}
					wallets={offer.wallets}
					{...list('payment_methods')}
				/>
				{refusalUnder('payment_methods')}
			</div>
			{drawn.cadences.length === 0 ? null : (
				<div className="adm-ways__group">
					<h3 id={`${id}-often-name`}>How often</h3>
					<CadenceChecks labelledBy={`${id}-often-name`} {...list('frequencies')} />
					{refusalUnder('frequencies')}
				</div>
			)}
			{unreached === undefined || problem !== null ? null : (
				<FieldMessage>{unreached}</FieldMessage>
			)}
		</section>
	);
}

/** the way on from a choice that would stop a form: to the form, or the campaign whose form it is. */
function Stopped({ by }: { readonly by: NonNullable<ChoiceAnswer['stopped']> }) {
	return by.campaignId === null ? (
		<Link to={href('/admin/forms/:id', { id: by.id })}>Change that form first</Link>
	) : (
		<Link to={href('/admin/campaigns/:pageId', { pageId: by.campaignId })}>
			Change that campaign first
		</Link>
	);
}

/** the refusal an answer keyed to one of the two lists, or null. */
function refusalIn(
	errors: Readonly<Record<string, string[] | null>> | null | undefined
): ChoiceRefusal | null {
	for (const box of ['payment_methods', 'frequencies'] as const) {
		const [message, fix] = errors?.[box] ?? [];
		if (message !== undefined) return { box, message, ...(fix === undefined ? {} : { fix }) };
	}
	return null;
}

const LISTS = { payment_methods: 'paymentMethods', frequencies: 'frequencies' } as const;

/** what `stored` ticked and `now` does not: the change that would stop a form. */
function untickedSince(stored: SubmittedChoice, now: SubmittedChoice): GivingChoice {
	return {
		paymentMethods: stored.ticked.paymentMethods.filter(
			(method) => !now.ticked.paymentMethods.includes(method)
		),
		frequencies: stored.ticked.frequencies.filter(
			(frequency) => !now.ticked.frequencies.includes(frequency)
		)
	};
}

/** the choice as SITE_CHOICE_INPUT reads it. */
function choiceBody({ shown, ticked, order }: SubmittedChoice): FormData {
	const body = new FormData();
	const which = whichForm(SITE_CHOICE_FORM_ID);
	body.set(which.name, which.value);
	for (const [name, values] of [
		['payment_methods_shown', shown.paymentMethods],
		['payment_methods', ticked.paymentMethods],
		['payment_methods_order', order],
		['frequencies_shown', shown.frequencies],
		['frequencies', ticked.frequencies]
	] as const) {
		for (const value of values) body.append(name, value);
	}
	return body;
}
