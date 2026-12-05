import { contributionFigure, type ContributionView } from '@better-giving/form/connect';
import type { ContributionRefusal } from '@better-giving/form/machine';
import { currencySymbol, formatMinor } from '@better-giving/form/money';
import { part, partWhen, REGISTRY_CLASS } from '@better-giving/form/parts';
import {
	FREQUENCY_LABELS,
	MAX_CONTRIBUTION_MINOR,
	MIN_CONTRIBUTION_MINOR,
	NO_PROGRAM_LABEL,
	type FormConfig
} from '@better-giving/form/v1';
import type { ReactNode, RefObject } from 'react';
import * as copy from '../copy';
import type { ReactApi } from '../normalize';
import { ChallengeBox } from '../challenge';
import { PaymentBox } from '../payment';
import type { Takeover } from '../takeover';

// the third numbered step: the receipt, the provider's own fields, and the control that spends the
// money. on a coin gift it is the receipt and the press that mints the address, and no fields.
//
// this step shows nothing the donor typed. what closes that gap is the line standing over the
// control that spends the money (`receiptTo` in ../copy.ts), with the step head's mark for the
// details step as the way to change the address — a control here would be a second way to edit an
// address the step behind this one owns. the sheet both surfaces share closes the gap on that pair
// by adjacency (`.aside:has(+ [part~='submit'])` in packages/form/src/styles/layout.css), so the
// order below is what that rule is written against and nothing may stand between the two.
//
// the receipt block itself travels: it is the same reading on this step, on the correction screen
// and on every ending, which is what makes the total a donor authorizes recognisably the one they
// were shown. so it is built here, beside the step that first states it, and rendered wherever the
// card puts it.
//
// no figure in this file is computed twice. the total is `submitButton.totalMinor` or the quote's,
// the contribution is `contribution.minor`, and the fee is what the total holds past the gift and
// the contribution — all off the projection, so the receipt row and the control that spends the
// money cannot state amounts a unit apart.

/**
 * the contribution to the sponsor, where the projection draws one (`contribution` in
 * @better-giving/form/connect): a decision on the review step, an entry past it. whether it stands,
 * what it suggests and what it refuses are the flow's; this is those answers worded.
 */
export type ContributionReading = {
	/** the switch's words, while the row is a decision. */
	readonly decision: string;
	/** the row's name as an entry past the review step. */
	readonly entry: string;
	readonly on: boolean;
	/** what the row adds to the charge, in minor units: 0 while the box is empty or refused. */
	readonly minor: number;
	/** the entry's figure, `+ $10.00`. */
	readonly figure: string;
	readonly recipient: string;
	/** the sentence under a refused box, `''` where none is refused. */
	readonly refusal: string;
	/** the currency's mark in front of the box, or `null` where the locale writes none. */
	readonly lead: string | null;
	/** the currency's code behind the box, where no mark stands in front. */
	readonly trail: string | null;
	/** a zero at the box's own precision, which is what an empty box counts as in the total. */
	readonly placeholder: string;
};

/** the sentence a refused contribution box shows under the row, and the region says. */
export function contributionRefusalWords(
	refusal: ContributionRefusal,
	money: (minor: number) => string
): string {
	return copy.contributionRefusal(
		refusal,
		money(refusal === 'too_small' ? MIN_CONTRIBUTION_MINOR : MAX_CONTRIBUTION_MINOR)
	);
}

function readContribution(
	view: ContributionView | null,
	config: FormConfig,
	money: (minor: number) => string
): ContributionReading | null {
	if (view === null) return null;
	const { shortName, legalName } = view.sponsor;
	const symbol = currencySymbol(config.locale, config.currency);
	const code = config.currency.toUpperCase();
	return {
		decision: copy.contributeLabel(shortName),
		entry: copy.contributionEntry(shortName),
		on: view.on,
		minor: view.minor,
		figure: `+ ${money(view.minor)}`,
		recipient: copy.contributionRecipient(legalName, config.orgLegalName),
		refusal: view.refusal === null ? '' : contributionRefusalWords(view.refusal, money),
		lead: symbol === code ? null : symbol,
		trail: symbol === code ? code : null,
		placeholder: contributionFigure(0, config)
	};
}

/** what the receipt is stating, once there is a gift to state. */
export type ReceiptReading = {
	readonly giftLabel: string;
	readonly giftFigure: string;
	/** the cause this gift is credited to, or `null` on a form carrying none. */
	readonly programName: string | null;
	/** the contribution row, or `null` where none is drawn. */
	readonly contribution: ContributionReading | null;
	/**
	 * whether a press is held on the review step while the donor solves the challenge (`solving` in
	 * @better-giving/form/connect). the flow takes no contribution event in `holding`
	 * (packages/form/src/checkout.machine.ts), so the row is inert and the decision stands as made.
	 */
	readonly solving: boolean;
	readonly feeRowShown: boolean;
	/** the fee switch's label, while the row is a decision. */
	readonly feeSwitch: string;
	readonly feeFigure: string;
	/** whether this screen is the one whose press the flow answers a fee decision on. */
	readonly changeable: boolean;
	readonly covering: boolean;
	readonly consequence: string;
	readonly totalLabel: string;
	readonly totalFigure: string;
	/** whether the total row is drawn, which it is not under an IRA (QCD) pledge: nothing is totalled today. */
	readonly totalShown: boolean;
	readonly receiptNote: string;
	/** whether the total on screen is not the one the donor pressed Donate on. */
	readonly corrected: boolean;
	/** the sentence this total would be read out as. */
	readonly words: string;
	readonly submitLabel: string;
	readonly receiptTo: string;
};

/**
 * the receipt, read off the projection and the screen it is being drawn on.
 *
 * `last` is what the receipt was given the time before, and it is the whole of what a resume needs:
 * past the point a gift is decided the projection carries no value at all, so those screens keep the
 * figures they were last shown and only the words around them change. a card that has never had
 * figures returns nothing rather than an empty ledger block under a thank-you.
 */
export function readReceipt(
	api: ReactApi,
	config: FormConfig,
	screen: Takeover,
	last: ReceiptReading | null
): ReceiptReading | null {
	const { state } = api;
	const money = (minor: number) => formatMinor(minor, config.locale, config.currency);
	const receiptTo = copy.receiptTo(api.emailField.box.value.trim(), config.receipts === true);

	const fv = 'fv' in state ? state.fv : undefined;
	if (fv === undefined) {
		if (last === null) return null;
		// the one ending that restates its figures rather than keeping them: a fund may grant a
		// different amount from the one the review step showed, and the grant is what was made.
		const granted =
			state.step === 'processing' && state.granted !== undefined
				? {
						giftFigure: money(state.granted.giftMinor),
						feeRowShown: state.granted.feeMinor > 0,
						feeFigure: state.granted.feeMinor > 0 ? `+ ${money(state.granted.feeMinor)}` : '',
						totalFigure: money(state.granted.totalMinor)
					}
				: {};
		return {
			...last,
			...granted,
			// an entry now whatever it was last time, and none where it added nothing.
			contribution:
				last.contribution !== null && last.contribution.minor > 0 ? last.contribution : null,
			solving: false,
			totalLabel: screen.totalLabel === '' ? last.totalLabel : screen.totalLabel,
			receiptNote: screen.receiptNote,
			// no screen reached without a gift value is one the flow answers a fee decision on, so the
			// row is the ledger reading here whatever it was last time.
			changeable: false,
			consequence: '',
			corrected: false,
			words: '',
			receiptTo
		};
	}

	// the total the takeover states is authority's, never the estimate: the correction screen and the
	// mandate are where the server's own figure is consented to.
	const authoritative =
		state.step === 'confirm' || state.step === 'mandate' ? api.confirmButton.totalMinor : null;
	const totalMinor = authoritative ?? api.submitButton.totalMinor ?? fv.amountMinor;
	const contribution = readContribution(api.contribution, config, money);
	const contributed = contribution?.minor ?? 0;
	// one switch covers the fee on the gift and the contribution together, so the fee figure is both.
	const feeMinor = totalMinor - fv.amountMinor - contributed;
	const feeShown = feeMinor > 0;
	// an IRA (QCD) gift is pledged rather than charged: no processor, a fee of nothing, and nothing
	// totalled today. the receipt states the gift alone, the fee decision is not offered, the press
	// saves the pledge and says Continue, and the line promising a receipt now is not drawn — the
	// thank-you after the donor's told press says when one is sent. the save in flight is `working`
	// on the same rail, with the review step still on screen.
	const pledging =
		(state.step === 'give' || state.step === 'working') && state.method === 'ira_qcd';
	const changeable = state.step === 'give' && !pledging;
	const covering = api.feeToggle.pressed === true;
	const declined = api.feeToggle.declinedFee ?? null;
	const org = config.orgLegalName;

	// only a choice moves this line — a pinned name is the configuration's and cannot change — and a
	// donor who chose none is told where the gift goes rather than shown a blank, because choosing
	// none is an answer.
	const programName =
		config.program === undefined
			? null
			: config.program.mode === 'pinned'
				? config.program.name
				: (config.program.options.find((option) => option.id === fv.programId)?.name ??
					NO_PROGRAM_LABEL);

	// a coin gift's review step is worded whole by the projection, every figure "about" because the
	// coin is valued when it arrives. it promises no receipt now (the address screen says where one
	// goes), and its press mints the address.
	const coin = state.step === 'give' ? state.coinReview : undefined;
	if (coin !== undefined) {
		return {
			giftLabel: coin.giftLabel,
			giftFigure: coin.gift,
			programName,
			contribution: null,
			solving: false,
			feeRowShown: true,
			feeSwitch: coin.feeSwitch,
			feeFigure: coin.fee ?? '',
			changeable: true,
			covering,
			consequence: coin.feeLine ?? '',
			totalLabel: coin.totalLabel,
			totalFigure: coin.total,
			totalShown: true,
			receiptNote: '',
			corrected: false,
			words: `${coin.totalLabel} is ${coin.total}.`,
			submitLabel: coin.action,
			receiptTo: ''
		};
	}

	// the column holds what the donor pays. a declined fee adds nothing to that and so states nothing
	// — the switch beside it is what says the decision was made, and the line under it prices both
	// sides. the covered reading is blank on the same rule for the opposite cause: the rail prices the
	// fee, and a configuration that publishes no rule for it leaves nothing to add either.
	//
	// a contribution beside the gift is priced in the same sentence: covered, the sponsor receives the
	// whole of it too; declined, it is named with what it nets where the rail can say, and as paying
	// its share of the fee where it cannot.
	const sponsor = api.contribution?.sponsor.shortName ?? '';
	const sponsorNet = api.contribution?.declinedFee ?? null;
	const giftDeclined =
		declined === null
			? null
			: copy.feeDeclined(org, money(declined.feeMinor), money(declined.netMinor));
	const declinedLine =
		giftDeclined === null
			? contributed > 0
				? copy.feeDeclinedUnpricedWithContribution(
						org,
						money(fv.amountMinor),
						sponsor,
						money(contributed)
					)
				: copy.feeDeclinedUnpriced(org, money(fv.amountMinor))
			: contributed > 0 && sponsorNet !== null
				? `${giftDeclined} ${copy.sponsorReceives(sponsor, money(sponsorNet.netMinor))}`
				: giftDeclined;
	const consequence = covering
		? !feeShown
			? ''
			: contributed > 0
				? copy.feeCoveredWithContribution(
						org,
						money(feeMinor),
						money(fv.amountMinor),
						sponsor,
						money(contributed)
					)
				: copy.feeCovered(org, money(feeMinor), money(fv.amountMinor))
		: declinedLine;

	const totalLabel = screen.totalLabel === '' ? copy.TOTAL_TODAY : screen.totalLabel;
	// the repeat sentence is owed on the review step too, and that is a correctness requirement
	// rather than a preference: a monthly donor whose only sight of the figure was the Donate button
	// would be charged having never been told the gift repeats.
	const receiptNote =
		state.step === 'give'
			? copy.recurringNote(money(totalMinor), fv.frequency)
			: screen.receiptNote;

	return {
		giftLabel: copy.giftRow(FREQUENCY_LABELS[fv.frequency]),
		giftFigure: money(fv.amountMinor),
		programName,
		contribution,
		solving: state.step === 'give' && state.solving,
		feeRowShown: !pledging && (feeShown || changeable),
		feeSwitch: copy.FEE_TOGGLE_LABEL,
		feeFigure: feeShown ? `+ ${money(feeMinor)}` : '',
		changeable,
		covering,
		consequence: changeable ? consequence : '',
		totalLabel,
		totalFigure: money(totalMinor),
		totalShown: !pledging,
		receiptNote,
		corrected: state.step === 'confirm',
		words: `${totalLabel} is ${money(totalMinor)}.`,
		submitLabel: pledging ? copy.CONTINUE : copy.donateLabel(money(totalMinor)),
		receiptTo: pledging ? '' : receiptTo
	};
}

/** what the contribution row's two controls are handed by the card, which decides what each says. */
export type ContributionControls = {
	/** the box's text: the donor's own while they type, the flow's amount otherwise. */
	readonly text: string;
	readonly onToggle: () => void;
	readonly onText: (text: string) => void;
	/** the box left, handed where the caret went. */
	readonly onLeave: (to: EventTarget | null) => void;
	/** Enter in the box, which the row has already kept from submitting the form. */
	readonly onEnter: () => void;
	readonly boxRef: RefObject<HTMLInputElement | null>;
};

export type ReceiptProps = {
	readonly reading: ReceiptReading;
	readonly onFee: () => void;
	readonly feeRef: RefObject<HTMLInputElement | null>;
	readonly contribution: ContributionControls;
};

export function Receipt({ reading, onFee, feeRef, contribution }: ReceiptProps) {
	return (
		<div part={part('summary')}>
			<div className="row">
				<span className="row-label">{reading.giftLabel}</span>
				<span className="figure">{reading.giftFigure}</span>
			</div>
			{reading.programName === null ? null : (
				<div className="row program">
					<span className="row-label">{copy.PROGRAM}</span>
					<span className="program-name">{reading.programName}</span>
				</div>
			)}
			{reading.contribution === null ? null : (
				<ContributionRow
					row={reading.contribution}
					deciding={reading.changeable}
					solving={reading.solving}
					controls={contribution}
				/>
			)}
			<div className="row fee" hidden={!reading.feeRowShown}>
				{/*
				 * the same row read as an account rather than operated as a decision, which is every
				 * screen past the review step. two nodes rather than one relabelled: the ledger reading is
				 * a label beside a figure where the other is a label, a switch and a sentence under both,
				 * and a relabelled control is one a screen reader hears change identity under it.
				 */}
				<span className="row-label" hidden={reading.changeable}>
					{copy.FEE_ROW_LABEL}
				</span>
				<label className="fee-decision" hidden={!reading.changeable}>
					<span className="row-label">{reading.feeSwitch}</span>
					<span className="switch">
						{/*
						 * Enter here submits the form the box sits in, and on this step the form's default
						 * button is Donate: a donor reaching for the fee decision with the keyboard would
						 * spend the money instead. a checkbox is operated with Space, so the keystroke has
						 * nothing to do on this control and everything to do on the one it would reach.
						 */}
						<input
							part={part('checkbox')}
							type="checkbox"
							ref={feeRef}
							checked={reading.covering}
							aria-describedby={reading.consequence === '' ? undefined : 'fee-note'}
							onKeyDown={(event) => {
								if (event.key === 'Enter') event.preventDefault();
							}}
							onChange={onFee}
						/>
						<span className="switch-thumb" />
					</span>
				</label>
				{/*
				 * what the decision does, on the card rather than only in the box's accessible name: a
				 * sighted donor never reads a name, and the fee is the one line of the receipt where the
				 * figure alone does not say what was decided.
				 */}
				<p className="fee-note" id="fee-note" hidden={reading.consequence === ''}>
					{reading.consequence}
				</p>
				{/*
				 * the figure's own name, for the reading order alone. while the row is a decision the
				 * label beside it names the control rather than the money, and the figure would otherwise
				 * be a bare number in a list of named ones.
				 */}
				<span className="vh" hidden={!reading.changeable || reading.feeFigure === ''}>
					{copy.FEE_ROW_LABEL}
				</span>
				<span className="figure">{reading.feeFigure}</span>
			</div>
			<div className="row total" hidden={!reading.totalShown}>
				<span className="row-label">{reading.totalLabel}</span>
				{/*
				 * an `<output>`, for what it is — the result of the decisions above it — and never a
				 * second channel: its implicit `role="status"` is turned off on every commit. a live
				 * attribute flipped in the same commit as the figure is read by nobody reliably, and the
				 * card says out loud on one region, decided in one place (`words` in ../card.tsx), which
				 * is where a fee decision, a rail pick and the correction all say the total.
				 */}
				<output
					className="figure"
					data-changed={reading.corrected ? '' : undefined}
					aria-live="off"
				>
					{reading.totalFigure}
				</output>
			</div>
			{/*
			 * inside the block rather than under it: the ongoing obligation, and "nothing has been
			 * charged yet", are statements about the total, so a donor reading the figure reads them
			 * with it.
			 */}
			<p className="receipt-note" hidden={reading.receiptNote === ''}>
				{reading.receiptNote}
			</p>
		</div>
	);
}

/**
 * the contribution to the sponsor: the fee row's twin, in the nodes and class names of the element's
 * `contributionRow` (packages/form/src/views.ts), which packages/form/src/styles/parts.css draws for
 * both surfaces. the words, then the switch held to their last word (`.fee-tail`); in the figure
 * column the amount box rather than a figure; the refusal and the recipient line across the row.
 * past the review step it is an entry like the gift's: two nodes, for the reason the fee row in
 * `Receipt` gives.
 */
function ContributionRow({
	row,
	deciding,
	solving,
	controls
}: {
	readonly row: ContributionReading;
	readonly deciding: boolean;
	readonly solving: boolean;
	readonly controls: ContributionControls;
}) {
	const open = deciding && row.on;
	const refused = open && row.refusal !== '';
	const tailAt = row.decision.lastIndexOf(' ') + 1;
	return (
		<div className="row contribution" inert={solving}>
			<span className="row-label" hidden={deciding}>
				{row.entry}
			</span>
			<label className="fee-decision" hidden={!deciding}>
				<span className="row-label">
					{row.decision.slice(0, tailAt)}
					<span className="fee-tail">
						{row.decision.slice(tailAt)}
						<span className="switch">
							<input
								part={part('checkbox')}
								type="checkbox"
								checked={row.on}
								// Enter does nothing here, for the reason the fee switch in `Receipt` gives.
								onKeyDown={(event) => {
									if (event.key === 'Enter') event.preventDefault();
								}}
								onChange={controls.onToggle}
							/>
							<span className="switch-thumb" />
						</span>
					</span>
				</span>
			</label>
			{/* a bare tray, so the box takes the free entry's edge, refusal and ring. */}
			<div className="bare contribution-tray" hidden={!open}>
				<div part={partWhen('amount-input', { invalid: refused })} className="contribution-amount">
					{row.lead === null ? null : (
						<span className="adorn-lead" aria-hidden="true">
							{row.lead}
						</span>
					)}
					<input
						id="contribution-entry"
						ref={controls.boxRef}
						type="text"
						inputMode="decimal"
						autoComplete="off"
						placeholder={row.placeholder}
						value={controls.text}
						aria-invalid={refused ? true : undefined}
						// the recipient line, and the refusal first while one stands: both are on screen.
						aria-describedby={
							refused ? 'contribution-problem contribution-note' : 'contribution-note'
						}
						onChange={(event) => controls.onText(event.currentTarget.value)}
						// Enter settles the amount as leaving the box does and spends nothing: the form's
						// default button on this step is Donate, and a donor confirming a figure they typed
						// has not asked to pay it.
						onKeyDown={(event) => {
							if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
							event.preventDefault();
							controls.onEnter();
						}}
						onBlur={(event) => controls.onLeave(event.relatedTarget)}
					/>
					{row.trail === null ? null : (
						<span className="adorn-trail" aria-hidden="true">
							{row.trail}
						</span>
					)}
				</div>
			</div>
			<label part={part('label')} className="vh" htmlFor="contribution-entry" hidden={!open}>
				{copy.CONTRIBUTION_AMOUNT}
			</label>
			<p className="message" id="contribution-problem" hidden={!refused}>
				{refused ? row.refusal : ''}
			</p>
			<p className="fee-note" id="contribution-note" hidden={!open}>
				{row.recipient}
			</p>
			<span className="figure" hidden={deciding}>
				{deciding ? '' : row.figure}
			</span>
		</div>
	);
}

export type GiveStepProps = {
	readonly api: ReactApi;
	readonly head: ReactNode;
	readonly hidden: boolean;
	/** the receipt block, built by the card so one reading travels every screen that states it. */
	readonly receipt: ReactNode;
	readonly receiptTo: string;
	/** the served config's deductibility statement as it came, `''` where it carries none. */
	readonly statement: string;
	readonly submitLabel: string;
	readonly paymentMount: RefObject<HTMLDivElement | null>;
	/** the box a challenge asking for the donor is drawn into while a press is held on it. */
	readonly heldChallengeMount: RefObject<HTMLDivElement | null>;
	readonly paymentPrepared: boolean;
	readonly paymentRows: number;
	readonly paymentWords: string;
	/**
	 * the offer of a one-time gift, or `''` where none stands. while one does it stands in place of
	 * the payment box and the control that spends the money: the box would be empty and the press
	 * refused, and taking the offer is the one thing on the step that moves the gift on.
	 */
	readonly oneTimeOffer: string;
	readonly onMakeOneTime: () => void;
	readonly onSubmit: () => void;
	readonly submitRef: RefObject<HTMLButtonElement | null>;
	readonly submits: boolean;
};

export function GiveStep({
	api,
	head,
	hidden,
	receipt,
	receiptTo,
	statement,
	submitLabel,
	paymentMount,
	heldChallengeMount,
	paymentPrepared,
	paymentRows,
	paymentWords,
	oneTimeOffer,
	onMakeOneTime,
	onSubmit,
	submitRef,
	submits
}: GiveStepProps) {
	const busy = api.submitButton['aria-busy'];
	const offered = oneTimeOffer !== '';
	// a coin gift's rail is its coin, so the box and its method rows stand aside for it too.
	const reviewsCoin = api.state.step === 'give' && api.state.coinReview !== undefined;
	return (
		<section className="step step-give" hidden={hidden}>
			{head}
			{receipt}
			<PaymentBox
				mount={paymentMount}
				prepared={paymentPrepared}
				rows={paymentRows}
				words={paymentWords}
				aside={offered || reviewsCoin}
			/>
			{/* `attention` rather than `message`: nothing went wrong with anything the donor did, and
			    the sentence is a task — the markup `oneTimeGroup` in @better-giving/form's views.ts draws. */}
			<div className="group" hidden={!offered}>
				<p className="attention">{oneTimeOffer}</p>
				<button
					part={part('action')}
					className={REGISTRY_CLASS.action}
					type="button"
					onClick={onMakeOneTime}
				>
					{copy.MAKE_ONE_TIME}
				</button>
			</div>
			{/* it stands above the receipt line because that line and the press are adjacent by rule
			    (`.aside:has(+ [part~='submit'])` in @better-giving/form's layout.css), and the embed
			    draws the same node in `giveStep`. */}
			{statement === '' ? null : <p className="ds-block-note">{statement}</p>}
			<p className="aside" hidden={receiptTo === ''}>
				{receiptTo}
			</p>
			<button
				ref={submitRef}
				part={partWhen('action', { submit: true, busy })}
				className={REGISTRY_CLASS.action}
				type={submits && !offered ? 'submit' : 'button'}
				aria-busy={busy}
				hidden={offered}
				onClick={onSubmit}
			>
				<span className="action-label">{submitLabel}</span>
				<span className="ds-spinner" aria-hidden="true" />
			</button>
			{/* after the press rather than before it: what it holds is what that press is waiting on. */}
			<ChallengeBox mount={heldChallengeMount} />
		</section>
	);
}
