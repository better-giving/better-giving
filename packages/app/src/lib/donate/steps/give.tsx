import type { ContributionView } from '@better-giving/form/connect';
import type { ContributionRefusal } from '@better-giving/form/machine';
import { currencySymbol, formatMinor } from '@better-giving/form/money';
import { part, partWhen, REGISTRY_CLASS } from '@better-giving/form/parts';
import {
	FREQUENCY_LABELS,
	MAX_CONTRIBUTION_MINOR,
	NO_PROGRAM_LABEL,
	type FormConfig
} from '@better-giving/form/v1';
import { type ReactNode, type RefObject, useRef } from 'react';
import * as copy from '../copy';
import type { GroupProps, ReactApi } from '../normalize';
import { ChallengeBox } from '../challenge';
import { PaymentBox } from '../payment';
import { Glyph } from '../sections/glyph';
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
 * @better-giving/form/connect): a choice on the review step, and the summary's sponsor row wherever
 * one counts. whether it stands, which rates it offers and what it refuses are the flow's; this is
 * those answers worded.
 */
export type ContributionReading = {
	/** the line's label, which names the chips' group too. */
	readonly label: string;
	/** the sponsor row's label, under the gift's. */
	readonly sponsorLabel: string;
	/** what the row adds to the charge, in minor units: 0 while nothing counts. */
	readonly minor: number;
	/** the sponsor row's figure, `$10.00`. */
	readonly figure: string;
	/** the sponsor's short name, which the platform's line under the group names. */
	readonly sponsor: string;
	/**
	 * whether the line before a pick may say the sponsor charges no platform fees
	 * (`ContributionView.noPlatformFee` in @better-giving/form/connect).
	 */
	readonly noPlatformFee: boolean;
	/** the sentence under a refused box, `''` where none is refused. */
	readonly refusal: string;
	/** the currency's mark in front of the box, or `null` where the locale writes none. */
	readonly lead: string | null;
	/** the currency's code behind the box, where no mark stands in front. */
	readonly trail: string | null;
};

/** the sentence a refused contribution box shows under the row, and the region says. */
export function contributionRefusalWords(
	refusal: ContributionRefusal,
	money: (minor: number) => string
): string {
	return copy.contributionRefusal(
		refusal,
		money(refusal === 'missing' ? 1 : MAX_CONTRIBUTION_MINOR)
	);
}

function readContribution(
	view: ContributionView | null,
	config: FormConfig,
	money: (minor: number) => string
): ContributionReading | null {
	if (view === null) return null;
	const { shortName } = view.sponsor;
	const symbol = currencySymbol(config.locale, config.currency);
	const code = config.currency.toUpperCase();
	return {
		label: copy.CONTRIBUTION_LABEL,
		sponsorLabel: copy.donationFor(shortName),
		minor: view.minor,
		figure: money(view.minor),
		sponsor: shortName,
		noPlatformFee: view.noPlatformFee,
		refusal: view.refusal === null ? '' : contributionRefusalWords(view.refusal, money),
		lead: symbol === code ? null : symbol,
		trail: symbol === code ? code : null
	};
}

/** what the receipt is stating, once there is a gift to state. */
export type ReceiptReading = {
	/** the gift row's label, or the words before `giftRecipient` while one stands. */
	readonly giftLabel: string;
	/**
	 * the organisation's name after `giftLabel` beside a contribution, set a step heavier than the
	 * words around it; `null` where the label is whole.
	 */
	readonly giftRecipient: string | null;
	readonly giftFigure: string;
	/** the cause this gift is credited to, or `null` on a form carrying none. */
	readonly programName: string | null;
	/** the contribution row, or `null` where none is drawn. */
	readonly contribution: ContributionReading | null;
	/**
	 * whether a press is held on the review step for the challenge token (`held` in
	 * @better-giving/form/connect), whether or not a puzzle is showing. the flow takes no
	 * contribution event in `holding` (packages/form/src/checkout.machine.ts), so the row is inert
	 * until the hold ends and the decision stands as made.
	 */
	readonly held: boolean;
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
			// the sponsor row alone from here, the group hidden, and neither where it added nothing.
			contribution:
				last.contribution !== null && last.contribution.minor > 0 ? last.contribution : null,
			held: false,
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
			giftRecipient: null,
			giftFigure: coin.gift,
			programName,
			contribution: null,
			held: false,
			feeRowShown: true,
			feeSwitch: coin.feeSwitch,
			feeFigure: coin.fee ?? '',
			changeable: true,
			covering,
			// the projection words a declined coin fee too (`coinReview` in @better-giving/form/unit);
			// a declined fee is said by nothing here, as on every other rail.
			consequence: covering ? (coin.feeLine ?? '') : '',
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

	// the column holds what the donor pays. a declined fee adds nothing to that and so states nothing,
	// and the line under the switch says nothing of it either: a sentence saying the nonprofit pays
	// the fee out of the gift reads as the nonprofit charging one. the covered reading is blank where
	// the rail prices no fee: "receives the full $25.00" beside a total of $25.00 reads as false.
	//
	// a contribution beside the gift is priced in the same sentence, the switch covering both, so the
	// sponsor receives the whole of it too.
	const consequence =
		!covering || !feeShown
			? ''
			: contribution !== null && contributed > 0
				? copy.feeCoveredWithContribution(
						org,
						money(feeMinor),
						money(fv.amountMinor),
						contribution.sponsor,
						money(contributed)
					)
				: copy.feeCovered(org, money(feeMinor), money(fv.amountMinor));

	const totalLabel = screen.totalLabel === '' ? copy.TOTAL_TODAY : screen.totalLabel;
	// the repeat sentence is owed on the review step too, and that is a correctness requirement
	// rather than a preference: a monthly donor whose only sight of the figure was the Donate button
	// would be charged having never been told the gift repeats.
	const receiptNote =
		state.step === 'give'
			? copy.recurringNote(money(totalMinor), fv.frequency)
			: screen.receiptNote;

	return {
		// beside a contribution the account holds two gifts, so each names who receives it.
		giftLabel: contributed > 0 ? copy.DONATION_FOR : copy.giftRow(FREQUENCY_LABELS[fv.frequency]),
		giftRecipient: contributed > 0 ? org : null,
		giftFigure: money(fv.amountMinor),
		programName,
		contribution,
		held: state.step === 'give' && state.held,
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

/** what the contribution row's controls are handed by the card, which decides what each says. */
export type ContributionControls = {
	/** the chips: a rate per option the projection offers, then `'custom'` (`contributionGroup`). */
	readonly group: GroupProps;
	/** a chip picked; `pressed` where a press made the pick rather than an arrow key. */
	readonly onPick: (index: number, pressed: boolean) => void;
	/** every click on a chip, which is how the picked one pressed again is seen: it fires no change. */
	readonly onPress: (index: number) => void;
	/** the box's text: the donor's own while they type, the flow's amount otherwise. */
	readonly text: string;
	readonly onText: (text: string) => void;
	/** the box left; `forChip` where a pointer went down on a chip, whose click is on its way. */
	readonly onLeave: (forChip: boolean) => void;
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
				<span className="row-label">
					{reading.giftLabel}
					{reading.giftRecipient === null ? null : (
						<>
							{' '}
							<span className="recipient">{reading.giftRecipient}</span>
						</>
					)}
				</span>
				<span className="figure">{reading.giftFigure}</span>
			</div>
			{/* what the contribution comes to, under the gift and named like it, while one counts. */}
			{reading.contribution === null ? null : (
				<div className="row sponsor" hidden={reading.contribution.minor === 0}>
					<span className="row-label">{reading.contribution.sponsorLabel}</span>
					<span className="figure">{reading.contribution.figure}</span>
				</div>
			)}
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
					held={reading.held}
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
 * the contribution to the sponsor, in the nodes and class names of the element's `contributionRow`
 * (packages/form/src/views.ts), which packages/form/src/styles/parts.css draws for both surfaces. on
 * the review step alone, between hairlines of its own: one line with the label at its start and the
 * percent chips and the pencil chip at its end, the custom box under it while the pencil chip is
 * picked, then the refusal and the platform's line. what a pick comes to is the summary's sponsor
 * row.
 */
function ContributionRow({
	row,
	deciding,
	held,
	controls
}: {
	readonly row: ContributionReading;
	readonly deciding: boolean;
	readonly held: boolean;
	readonly controls: ContributionControls;
}) {
	/** whether the key or pointer on its way to a chip is a press rather than an arrow key. */
	const pressing = useRef(false);
	const spaceOnPicked = useRef(false);
	/**
	 * whether a pointer went down on a chip since the box last took the caret. read as the box is left
	 * rather than asking where the caret went: Safari on macOS and Firefox focus no radio on a click.
	 */
	const pointerOnChip = useRef(false);
	const { group } = controls;
	const open =
		deciding && group.options.some((option) => option.value === 'custom' && option.checked);
	const refused = open && row.refusal !== '';
	const picked = group.options.some((option) => option.checked);
	return (
		<div className="row contribution" hidden={!deciding} inert={held}>
			<div className="contribution-line">
				<span className="row-label" id="contribution-label">
					{row.label}
				</span>
				{/*
				 * a radio family named by the line's label, so the arrow keys move and pick within it and
				 * Tab passes it as one stop.
				 */}
				<div
					className="contribution-chips"
					role="radiogroup"
					aria-labelledby="contribution-label"
					aria-describedby="contribution-note"
				>
					{group.options.map((option, index) => {
						const custom = option.value === 'custom';
						return (
							<label
								key={String(option.value)}
								part={partWhen('amount-option', { selected: option.checked })}
								onPointerDown={() => {
									pressing.current = true;
									pointerOnChip.current = true;
								}}
								// a touch the browser takes for a scroll lands no click and leaves the box the caret,
								// so its next blur is no press on a chip.
								onPointerCancel={() => {
									pressing.current = false;
									pointerOnChip.current = false;
								}}
							>
								<input
									type="radio"
									name={group.name}
									value={String(option.value)}
									checked={option.checked}
									aria-label={custom ? option.label : undefined}
									// Enter presses a chip as Space does, rather than reaching the button that
									// spends the money: on this step it is the form's default button.
									onKeyDown={(event) => {
										pressing.current = event.key === ' ' || event.key === 'Enter';
										spaceOnPicked.current = event.key === ' ' && event.currentTarget.checked;
										if (event.key !== 'Enter') return;
										event.preventDefault();
										// a held Enter is one press, not one per key repeat that picks and takes back in turn.
										if (event.repeat) return;
										event.currentTarget.click();
									}}
									// Space on the picked chip is pressed here, on its keyup, as a pointer press on it
									// is. the keyup is cancelled: the press unchecks the radio, and firefox's own Space
									// click, which runs after this listener, would pick it again.
									onKeyUp={(event) => {
										if (event.key !== ' ' || !spaceOnPicked.current) return;
										spaceOnPicked.current = false;
										event.preventDefault();
										event.currentTarget.click();
									}}
									onClick={() => controls.onPress(index)}
									onChange={() => {
										const pressed = pressing.current;
										pressing.current = false;
										controls.onPick(index, pressed);
									}}
								/>
								{custom ? (
									<Glyph name="pencil" className="contribution-glyph" />
								) : (
									<span>{option.label}</span>
								)}
							</label>
						);
					})}
				</div>
			</div>
			{/* a bare tray around the box, so it takes the free entry's edge, refusal and ring. */}
			<div className="bare contribution-entry" hidden={!open}>
				<div part={partWhen('amount-input', { invalid: refused })}>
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
						placeholder={copy.CONTRIBUTION_PLACEHOLDER}
						value={controls.text}
						aria-invalid={refused ? true : undefined}
						// the platform's line, and the refusal first while one stands: both are on screen.
						aria-describedby={
							refused ? 'contribution-problem contribution-note' : 'contribution-note'
						}
						onChange={(event) => controls.onText(event.currentTarget.value)}
						onFocus={() => {
							pointerOnChip.current = false;
						}}
						onBlur={() => {
							const forChip = pointerOnChip.current;
							pointerOnChip.current = false;
							controls.onLeave(forChip);
						}}
					/>
					{row.trail === null ? null : (
						<span className="adorn-trail" aria-hidden="true">
							{row.trail}
						</span>
					)}
				</div>
				<label part={part('label')} className="vh" htmlFor="contribution-entry">
					{copy.CONTRIBUTION_AMOUNT}
				</label>
			</div>
			<div className="contribution-notes">
				<p className="message" id="contribution-problem" hidden={!refused}>
					{refused ? row.refusal : ''}
				</p>
				<p className="fee-note" id="contribution-note">
					<PlatformLine sponsor={row.sponsor} picked={picked} noPlatformFee={row.noPlatformFee} />
				</p>
			</div>
		</div>
	);
}

/**
 * the platform's line under the contribution group (`contributionLine` in
 * packages/form/src/views.ts), the sponsor's name and "501(c)(3)" set bold as words.
 */
function PlatformLine({
	sponsor,
	picked,
	noPlatformFee
}: {
	readonly sponsor: string;
	readonly picked: boolean;
	readonly noPlatformFee: boolean;
}) {
	const name = <span className="contribution-sponsor">{copy.contributionSponsor(sponsor)}</span>;
	if (picked) {
		return (
			<>
				{copy.CONTRIBUTION_THANKS_LEAD}
				{name}
				{copy.CONTRIBUTION_THANKS}
			</>
		);
	}
	if (!noPlatformFee) return copy.CONTRIBUTION_ASK;
	return (
		<>
			{name}
			{copy.CONTRIBUTION_NO_FEES}
			{copy.CONTRIBUTION_ASK}
		</>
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
