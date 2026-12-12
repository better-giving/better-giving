import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { PLEDGE_RAILS } from '@better-giving/form/embed/rails';
import {
	estimateDeductedFee,
	estimateFee,
	estimateWithContribution,
	feeRuleIn
} from '@better-giving/form/fee';
import {
	type ApiErrorCode,
	type Deposit,
	type FormConfig,
	type Frequency,
	PAYMENT_METHOD_LABELS,
	type Pledge,
	type Quote
} from '@better-giving/form/v1';
import { LOGS_SAY_WHY } from '../../deployment-logs';
import { formatMinor } from '../../donations/money';
import { sharesText } from '../../donations/shares';
import { majorText } from '../../forms/amounts';
import { type ChallengeCheck, type ChallengeResult, challengeKind } from '../api/challenge';
import type { Db } from '../db/client';
import { donation, mintGiftMatchToken, payment, type PledgeMethod } from '../db/schema';
import { mailDelivers } from '../email/delivers';
import type { EmailProvider } from '../email/provider';
import type { FormRecord } from '../forms/form-input';
import { cachedCadences } from '../forms/cadence-cache';
import { cachedCoins } from '../forms/coin-cache';
import { formNotFound, readPublishedConfig } from '../forms/published-config';
import { cachedRails } from '../forms/rail-cache';
import { readProgram } from '../programs/queries';
import { isDonationPageForm } from '../pages/donation-page';
import { giftLinkOrigin, giftPageUrl } from '../matching/links';
import { processorSetupFix, type Processors } from '../payments/factory';
import {
	type IraQcdDetails,
	type PledgeRails,
	readPledgeRails,
	type StockDetails
} from '../payments/pledge-rails';
import {
	commitmentMetadata,
	type DepositInstructions,
	type Intent,
	type PaymentFailure,
	type ProcessorName,
	DONATION_METADATA_KEY,
	FEE_COVERED_METADATA_KEY,
	FEE_RAIL_METADATA_KEY,
	GIFT_MINOR_METADATA_KEY,
	PROCESSOR_LABELS,
	type QuotedRail,
	type RecurringInterval,
	type SponsoredGift
} from '../payments/provider';
import { clientIp } from '../runtime/client-ip';
import { alert } from './delivery';
import { depositQr } from './deposit-qr';
import { commitDonor } from './donor';
import { sendCryptoPending } from './crypto-pending';
import { sendGrantRequested } from './grant-requested';
import { mintPledgeReference, orgInitials } from './pledge-reference';
import { type SavedPledge, savePledge } from './pledges';
import {
	type DafAuthorization,
	type Giver,
	type ParsedQuoteRequest,
	type PledgedInput,
	type PledgeField,
	parsePledgeRequest,
	parseQuoteRequest
} from './quote-input';
import { recordAuthorizedGift, recordDonation } from './record';
import { tickerListed } from './tickers';

// one donation attempt, from a posted body to a payment token, or to a saved stock or IRA (QCD)
// pledge — the server half of `POST /api/v1/forms/:id/donations`.
//
// a pledge (`mintPledge` below) runs the same config ladder and the same challenge, then saves the
// pledge and its donor: no processor is asked and no gift is written, so the intent, the write
// order and the two cadence branches below are the processor rails' alone.
//
// it is a module rather than the route's body for the reason ../forms/published-config.ts is one:
// every refusal below is a decision, and a decision made inside a `RequestHandler` can only be
// tested through a `Response`. what stays on the route is which status each refusal answers with
// and which callers may read the answer; what lives here is the order things are checked in and
// what each check says.
//
// ---------------------------------------------------------------------------
// the order is the design, and three parts of it are load-bearing.
//
// the config ladder runs first, whole. `readPublishedConfig` is the same function the config
// endpoint answers with, so a form this deployment will not serve a config for cannot take a gift
// either — one ladder, one vocabulary, and no second copy to drift. it also hands back exactly what
// the rest of this needs: the bounds to re-check the amount against, the rails and frequencies the
// form offers, the fee rules, and the row carrying `revenue_account_id` and `allowed_origins`.
//
// the challenge runs before the intent. a token is what stands between a public,
// payment-initiating endpoint and a script pointed at it (CLAUDE.md), so it is checked before
// anything is minted at the processor — a refusal after `createIntent` would leave a live intent
// behind for every rejected submission.
//
// the write runs last, and it is the only step that is not undone by returning early. the intent
// exists at the processor by then; if the write fails, the donor is refused and an intent nobody
// confirmed is left to expire, which is the right way round — the alternative is a gift recorded
// against a payment that was never minted.
//
// ---------------------------------------------------------------------------
// how often the gift repeats is the last thing decided, and the two branches order themselves
// oppositely on purpose.
//
// everything above the branch is shared and every refusal in it is shared, which is the point of
// deciding this late: the challenge, the bounds and the fee are the same checks whichever kind of
// gift this is, and a second copy of them under the second branch is how one of them quietly stops
// running for repeating gifts.
//
// both branches mint at the processor and then write the gift, and both record it before anything
// has been collected: an unfinished gift is a gift the organisation can see and contact, whichever
// cadence the donor picked. what separates them is one step in front. a repeating gift commits the
// donor first, because the gift row it writes afterwards names that donor and `donation.contact_id`
// is a foreign key — and that row is the whole of what every later charge is attributed through
// (`commitmentMetadata` in ../payments/provider.ts). a single gift's intent needs no such row in
// front of it.
//
// what neither branch writes is the ledger and the `recurring_plan` row. no money has moved, so
// nothing is in the books (./record.ts), and a commitment exists from its first charge that settles
// (./collect.ts) — which is also the charge that claims the gift written here.
// ---------------------------------------------------------------------------

/**
 * why a quote was not minted, as a closed set.
 *
 * the members through `payments_not_configured` are `readPublishedConfig`'s own, carried through
 * under their own names so that a caller answering both endpoints answers them the same way. the
 * rest are this path's.
 *
 * not every member is a wire code, and `QUOTE_REFUSAL_CODES` below is the subset that is. the ones
 * that are not name no screen: an integrator's malformed body is fixed in their own code, and an
 * outage or a defect of ours is fixed by nobody reading the response.
 */
export const QUOTE_REFUSALS = [
	'form_not_found',
	'form_not_published',
	'form_retired',
	'form_unservable',
	'org_profile_incomplete',
	'payments_not_configured',
	/** the posted body. see ./quote-input.ts. */
	'invalid_request',
	/**
	 * a repeating gift the processor would not commit to, on a cadence this deployment offered.
	 *
	 * `offeredCadences` in ../forms/offered-cadences.ts narrows the served list to what every
	 * configured processor's account can collect, so the ordinary donor never picks a cadence that
	 * reaches this. what does reach it is a page served while the account still held what a
	 * repeating gift is charged against, posted after it stopped — ../forms/cadence-cache.ts keeps
	 * that answer in the process's cache for minutes, and the donation path deliberately does not gate on the
	 * capability a second time (CLAUDE.md, *Bans* → **Repeating gifts**), so the submission is
	 * carried to the processor and refused there rather than turned away here.
	 *
	 * answered 503 rather than 4xx (src/routes/api.v1.forms.$id.donations.ts): nothing the donor
	 * sent is wrong, and a single gift on the same rail still goes through.
	 */
	'frequency_unsupported',
	/** the token or the proof of work did not clear. a fresh challenge is the answer. */
	'challenge_failed',
	/**
	 * the challenge could not be made at all — Cloudflare refused the Turnstile secret or did not
	 * answer, or ALTCHA's spend store could not say whether a solution was already used.
	 *
	 * separate from `challenge_failed` because no new token fixes either one, and telling a donor to
	 * solve another challenge would put them in a loop. `TurnstileResult`'s own split is what this
	 * carries through (../api/turnstile.ts): its `operatorFix` is written for the deployment's log.
	 */
	'challenge_unavailable',
	/** the processor refused, shed load, or did not answer. */
	'payments_unavailable',
	/**
	 * a donor-advised fund gift whose approval in the fund's window is more than 15 minutes old, so
	 * Chariot no longer holds it and no grant was created. the donor reopens the fund's window.
	 */
	'daf_authorization_expired',
	/**
	 * a donor-advised fund gift the fund will not grant — below its minimum, above the donor's
	 * balance — carrying Chariot's reason. nothing about the deployment is wrong; the donor gives a
	 * different amount. only a refusal Chariot gave its reason for lands here: a 4xx with none is
	 * `internal_error` (`grantRefusal` below).
	 */
	'daf_grant_declined',
	/**
	 * a crypto gift in a coin the account does not take today, so no address was minted. checked
	 * against the account at the moment of the quote, so a coin switched off after the served list
	 * was cached lands here. the donor picks another coin.
	 */
	'coin_not_accepted',
	/**
	 * a crypto gift converting to less of the coin than NOWPayments accepts, so no address was minted
	 * — a deposit under the floor lands failed or part-paid rather than as a gift. where the adapter
	 * read the floor, the message names it in dollars and `minAmountMinor` carries it as a gift.
	 */
	'below_minimum',
	/** a crypto gift NOWPayments refused as more than it takes in the coin. no address was minted. */
	'above_maximum',
	/**
	 * a stock or IRA (QCD) pledge whose ticker, shares or custodian the donor left out or got wrong.
	 * nothing was saved; `field` names the box.
	 */
	'pledge_detail_invalid',
	/** a stock pledge on a ticker the deployment's list does not hold. nothing was saved. */
	'ticker_not_listed',
	/**
	 * a pledge whose id names a gift, or a pledge that is not this one sent again. nothing was saved;
	 * the form mints another id.
	 */
	'pledge_id_taken',
	/** a defect of ours. nothing about the request or the deployment fixes it. */
	'internal_error'
] as const;
export type QuoteRefusal = (typeof QUOTE_REFUSALS)[number];

/**
 * the refusals that are also `API_ERROR_CODES` members, and therefore reach the wire as `error`.
 *
 * declared `satisfies readonly ApiErrorCode[]` so a member added here without being minted in
 * packages/form/src/v1.ts is a compile error — that file is where the add-never-rename rule is stated, so a
 * code is minted there and spent here, never the other way round.
 */
export const QUOTE_REFUSAL_CODES = [
	'form_not_found',
	'form_not_published',
	'form_retired',
	'form_unservable',
	'org_profile_incomplete',
	'payments_not_configured',
	'challenge_failed',
	'payments_unavailable',
	'daf_authorization_expired',
	'daf_grant_declined',
	'coin_not_accepted',
	'below_minimum',
	'above_maximum',
	'pledge_detail_invalid',
	'ticker_not_listed',
	'pledge_id_taken'
] as const satisfies readonly ApiErrorCode[];

/** whether a refusal carries an `error` code on the wire, or only a sentence. */
export function refusalCode(reason: QuoteRefusal): ApiErrorCode | null {
	return (QUOTE_REFUSAL_CODES as readonly string[]).includes(reason)
		? (reason as ApiErrorCode)
		: null;
}

/**
 * a quote, or the reason there is none.
 *
 * the form row is carried on both branches for the reason ../forms/published-config.ts carries it:
 * the CORS headers on every answer, refusals included, are decided from that row's
 * `allowed_origins`, and a refusal a browser cannot read is a refusal that reaches nobody. `null`
 * where there is no row — an id nothing matches — and on `mintQuote`'s unusable `pageProgramId`
 * refusal, which answers as an unknown form id does.
 */
export type QuoteResult =
	| { readonly ok: true; readonly quote: Quote; readonly form: FormRecord }
	| {
			readonly ok: false;
			readonly reason: QuoteRefusal;
			readonly message: string;
			readonly fix: string;
			readonly form: FormRecord | null;
			/**
			 * `below_minimum` only, where the processor named its floor: the least gift the coin takes,
			 * in the minor units and terms of `QuoteRequest.amountMinor` — the donor's own figure, any
			 * covered fee left out.
			 */
			readonly minAmountMinor?: number;
			/** `pledge_detail_invalid` and `ticker_not_listed` only: the wire field refused. */
			readonly field?: PledgeField;
	  };

/** everything this needs that it may not build for itself. */
export type QuoteDeps = {
	readonly db: Db;
	/** the raw platform env, narrowed by the readers that take it. never returned from a loader. */
	readonly env: unknown;
	/**
	 * the processors this deployment can charge on, already sealed by `createPaymentProviders`.
	 *
	 * built by the route from the same env, per request. it arrives as a dependency rather than
	 * being constructed here so that a spec can drive every arm of `PaymentResult` without an
	 * account — the seam ../payments/stripe.spec.ts takes one level lower.
	 *
	 * the set rather than one provider, because the route cannot select: it builds this before the
	 * body is read, and which processor mints the intent is decided by the rail the donor picked
	 * (`Processors.forRail` in ../payments/factory.ts), which is a value on the parsed submission.
	 */
	readonly processors: Processors;
	/**
	 * the challenge check, injected for the same reason and required rather than defaulted.
	 *
	 * a default would make a spec that forgot to pass one reach Cloudflare over the network from
	 * inside the test runner, which is a test that passes or fails on somebody else's uptime.
	 */
	readonly verifyChallenge: (check: ChallengeCheck) => Promise<ChallengeResult>;
	/**
	 * the mail transport, for the donor's notices sent at quote time — that a fund's grant request went
	 * (./grant-requested.ts) and where to send a crypto gift (./crypto-pending.ts) — and the alerts for
	 * a grant that may exist with no gift recorded against it. its failures are reported and never
	 * change the answer.
	 */
	readonly email: EmailProvider;
	/**
	 * work that finishes after the answer: the request's `platform.deferred` (src/context.ts).
	 *
	 * the donor's notices and the operator's alerts go here, since slow mail would otherwise
	 * count against the form's 30-second wait on a gift already recorded or already refused.
	 * required for `verifyChallenge`'s reason.
	 */
	readonly defer: (task: Promise<unknown>) => void;
};

/** the request this is minting a quote for. */
export type QuoteAttempt = {
	/** the form id as the path spelled it. */
	readonly formId: string;
	/** the parsed JSON body, read exactly once by the route that owns it. */
	readonly body: unknown;
	/** the submission itself — for the challenge's client address and the `Origin` header. */
	readonly request: Request;
};

/**
 * what a line item taken through a donation form is called.
 *
 * a donor-facing word rather than the form's staff-facing `name` (CLAUDE.md keeps schema and staff
 * vocabulary off anything a donor reads), and a constant rather than a column because v0 itemizes
 * every gift the same way: one line, the whole amount, to the fund the form names.
 */
const LINE_LABEL = 'Donation';

/**
 * mints one quote: checks everything, then opens an intent and writes the gift, or, on a pledge
 * rail, saves the pledge (`mintPledge`).
 *
 * never throws for a refusal. the payment port is sealed and `recordDonation` returns a result, so
 * the only way out of here is a `QuoteResult` — which is what keeps a public endpoint from
 * answering 500 with no body where it could have named a value.
 */
export async function mintQuote(deps: QuoteDeps, attempt: QuoteAttempt): Promise<QuoteResult> {
	// how often a gift may repeat and which rails a donor is shown are both read off this
	// deployment's processor accounts through the process's cache, and the port is
	// `deps.processors` — the same injected one every other call here uses, so this reaches no
	// network a spec did not ask for. the request's own origin is spent as a cache key — see
	// ../forms/cadence-cache.ts and ../forms/rail-cache.ts — and as the deployment origin an intent is
	// minted with, never the `Origin` header.
	//
	// what comes back narrows what this path *offers* and never what it *accepts*, and two things
	// hold that. `parseQuoteRequest` below reads both vocabularies whole rather than the served
	// lists — `FREQUENCIES` in packages/form/src/v1.ts for the cadence and `OFFERED_PAYMENT_METHODS`,
	// the processor rails alone, for the rail; and `readPublishedConfig` mints no refusal over an
	// empty rail list at all — the one that exists is `renderableConfig` in
	// ../forms/published-config.ts, which only the config route composes. so a donor on a cached
	// page holding a rail this deployment has since stopped offering is charged rather than turned
	// away (CLAUDE.md), and so is every donor mid-checkout on an account whose last capability just
	// went to `pending`.
	//
	// a pledge reads neither: `mintPledge` below takes nothing from the config's cadences or
	// processor rails, so a slow processor is no pledging donor's wait.
	const origin = new URL(attempt.request.url).origin;
	const pledging = postsPledge(attempt.body);
	const served = await readPublishedConfig(
		deps.db,
		attempt.formId,
		deps.env,
		async () => (pledging ? [] : cachedCadences(deps.processors, origin)),
		async () => (pledging ? [] : cachedRails(deps.processors, origin)),
		// the coin list is read for a crypto quote alone, so a slow NOWPayments is no other donor's
		// wait. the method is peeked before the body is parsed, because the parse is handed the config
		// this read builds; `parseQuoteRequest` reads the same field, and the adapter checks a crypto
		// quote's coin against the account whatever the list held.
		async () => (postsCrypto(attempt.body) ? cachedCoins(deps.processors, origin) : [])
	);
	if (!served.ok) {
		return {
			ok: false,
			reason: served.reason,
			message: served.error.message,
			fix: served.error.fix ?? '',
			form: served.form
		};
	}
	const { config, form } = served;

	// a stock or IRA (QCD) gift is a pledge saved rather than a payment minted, and its own branch:
	// the same ladder above it and the same challenge inside it, and no processor anywhere.
	if (pledging) {
		return mintPledge(deps, config, form, attempt, origin).catch((error: unknown) => {
			console.error('a pledge could not be saved:', error);
			return pledgeNotSaved(form);
		});
	}

	const parsed = parseQuoteRequest(attempt.body, config);
	if (!parsed.ok) {
		return refuse(form, 'invalid_request', parsed.message, parsed.fix);
	}
	const submission = parsed.value;

	// a program page's cause is checked before the challenge, as the form id is: `unusablePageProgram`.
	const unusable = await unusablePageProgram(deps.db, form, attempt, submission.pageProgramId);
	if (unusable !== null) return unusable;

	// whether the donor was shown the contribution row: the sponsor takes the gift, the served config
	// carried `contribution` (built from the stored readiness and the form's own switch), and a
	// contribution is taken beside this gift. never read off the request. checked before the
	// challenge, as the body is.
	// never beside a coin: a crypto gift settles at what arrives, and the form asks no contribution on it.
	const sponsorTakes =
		deps.processors.forRail(submission.method).processor === 'sponsor' &&
		submission.method !== 'crypto';
	const offered =
		sponsorTakes && config.contribution !== undefined && takesContributionBeside(submission);
	const contributionRefused = refusedContribution(form, submission, sponsorTakes);
	if (contributionRefused !== null) return contributionRefused;
	// a contribution the sponsor can take but the config no longer serves, because the form's switch
	// went off or the sponsor's stored readiness withdrew it, is one a page opened before then still
	// showed: the gift is charged without it rather than turned away, as a withdrawn rail is above,
	// and the quote names no `contributionMinor`.
	const contributed = offered ? submission : { ...submission, contributionMinor: 0 };

	const challenged = await challengeRefusal(deps, form, submission, attempt, origin);
	if (challenged !== null) return challenged;

	// a donor-advised fund gift has been authorized in the fund's window already, so its figures
	// come from that authorization rather than from the form's amount. after the challenge, like
	// every other mint, and before the fee below, which prices a gift the donor has not yet been
	// charged for.
	if (submission.authorization !== null) {
		return mintGrant(deps, form, config, submission, submission.authorization, attempt, origin);
	}

	// the authoritative numbers, both of them the server's own. the donor's amount is an input that
	// has already been looked up against the form's bounds; nothing they sent is charged.
	const rule = feeRuleIn(config.currencies, submission.currency, submission.method);
	const priced = price(submission, rule);
	const contribution = priceContribution(contributed, rule);
	if (priced === null || contribution === null) {
		return refuse(
			form,
			'internal_error',
			'The processing fee for this gift could not be computed, so nothing was charged.',
			`This is a bug in this app rather than anything about the request or the deployment. ${LOGS_SAY_WHY}`
		);
	}

	// the branch, and everything above it has already run for both kinds of gift. it is here rather
	// than at the top because every check in front of it is shared: put earlier, each of them would
	// need a second copy under the second branch, and a copy is how one of them stops running.
	if (submission.frequency !== 'one_time') {
		return mintCommitment(
			deps,
			form,
			submission,
			submission.frequency,
			submission.currency,
			priced,
			attempt
		);
	}

	// minted before the intent, because the intent is told it. `IntentRequest.metadata` carries the
	// donation id so that a settlement event arriving before the write below is readable can still
	// say which gift it was — reading the id back off the write afterwards would be a second round
	// trip, which is a second commit, with the intent already live.
	const donationId = uuidv7();
	const giftToken = mintGiftMatchToken();

	// the rail the donor was quoted on selects the adapter, and the same value carries the processor
	// onto the row below: `payment_provider_txn_idx` is keyed on the pair, so the name a row is
	// written under has to be the name of whatever minted the id beside it.
	const provider = deps.processors.forRail(submission.method);

	const intent = await provider.createIntent({
		amountMinor: priced.chargeMinor,
		currency: submission.currency,
		method: submission.method,
		// one key per attempt, because one press is one attempt: `CheckoutPorts.quote` in
		// packages/form/src/ports.ts says a donor who backs out of the confirm screen and presses again is
		// minting a second intent on purpose. what the key buys is that a repeat of this exact call
		// resolves to the intent it already made rather than a second one.
		idempotencyKey: donationId,
		deploymentOrigin: origin,
		// checked against the account at this moment by the adapter, never against the served list.
		...(submission.coin === null ? {} : { coin: submission.coin }),
		// the id is the pointer and the other three are what the charge says about itself, so a
		// reconciler reading it in the processor's dashboard is not looking anything up here. the
		// gift is stated rather than the charge because the charge is already the amount above:
		// `chargeMinor` is the grossed-up total, and the donor's own figure is the difference.
		metadata: {
			[DONATION_METADATA_KEY]: donationId,
			[GIFT_MINOR_METADATA_KEY]: String(priced.chargeMinor - priced.feeMinor),
			[FEE_COVERED_METADATA_KEY]: submission.coversFee ? 'true' : 'false',
			[FEE_RAIL_METADATA_KEY]: submission.method
		},
		...(await sponsoredFor(deps, provider.processor, {
			donationId,
			form,
			submission,
			attempt,
			totalMinor: priced.chargeMinor,
			feeMinor: priced.feeMinor,
			contribution,
			offered
		}))
	});
	if (!intent.ok) {
		return paymentRefusal(
			form,
			deps.processors,
			submission.method,
			submission.frequency,
			intent.reason,
			intent.detail,
			intent.minimumMinor === undefined
				? undefined
				: (leastGiftCharging(intent.minimumMinor, submission.coversFee, rule) ?? undefined)
		);
	}

	const deposit = intent.value.deposit;
	// the whole charge and both covers, while the gift recorded below stays the gift and its own cover
	// (`Quote.contributionMinor` in packages/form/src/v1.ts).
	const quote: Quote = {
		paymentToken: intent.value.paymentToken,
		feeMinor: priced.feeMinor + contribution.feeCoverMinor,
		totalMinor: priced.chargeMinor + contribution.minor + contribution.feeCoverMinor,
		...(contribution.minor === 0 ? {} : { contributionMinor: contribution.minor }),
		...(deposit === undefined ? {} : { deposit: wireDeposit(deposit) })
		// `mandate` is absent, and absent is its correct value. the wording that authorizes a bank
		// debit is the provider's and never ours (packages/form/src/v1.ts), and none arrives at intent
		// creation — the Payment Element renders it in the donor's own browser.
	};

	const written = await recordDonation(deps.db, {
		donationId,
		giftToken,
		donor: submission.donor,
		formId: form.id,
		origin: attributedOrigin(attempt.request, form.allowedOrigins),
		currency: submission.currency,
		totalMinor: priced.chargeMinor,
		feeMinor: priced.feeMinor,
		lines: [
			{
				label: LINE_LABEL,
				revenueAccountId: form.revenueAccountId,
				amountMinor: priced.chargeMinor
			}
		],
		method: submission.method,
		processor: provider.processor,
		providerTxnId: intent.value.providerTxnId,
		...(intent.value.reference === undefined ? {} : { providerReference: intent.value.reference }),
		...(deposit === undefined ? {} : { deposit }),
		occurredAt: new Date(),
		consentedToContact: submission.consentedToContact,
		note: submission.note,
		noteOnPage: submission.noteOnPage,
		tribute: submission.tribute,
		programId: creditedProgram(form, submission)
	});

	if (!written.ok) {
		// a duplicate is a success, and it is the one refusal from the writer that is. it means the
		// intent this call was handed already had a payment recorded against it — no processor does
		// that on this path today, because `idempotencyKey` above is a fresh `donationId` per call,
		// but one that did would be handing back a gift an earlier call wrote, and the token above is
		// the token for it. `Quote` carries no donation id, so this
		// answer is complete and true. refusing instead would fail a donation that succeeded.
		if (written.reason === 'duplicate_intent') return { ok: true, quote, form };

		logWriteFailure(written.detail);
		return refuse(
			form,
			'internal_error',
			PROCESSOR_FAILED,
			'This is a bug in this app or a fault in its database rather than anything about the ' +
				`request. ${LOGS_SAY_WHY}`
		);
	}

	// the sponsor mails the donor for a gift it took and watches its address (it sends the receipt, the
	// refund and the tribute notice, and reads the deposit back), so this site's own copy of the
	// instructions would be a second mail for one gift.
	if (deposit !== undefined && provider.processor !== 'sponsor') {
		later(
			deps,
			sendCryptoPending(deps, {
				donationId,
				donorName: submission.donor.displayName,
				donorEmail: submission.donor.primaryEmail,
				...coinAsShown(config, deposit),
				network: deposit.network,
				coinAmount: deposit.coinAmount,
				address: deposit.address,
				memo: deposit.memo,
				validUntil: deposit.validUntil
			})
		);
	}

	return { ok: true, quote: { ...quote, ...giftPageOf(deps, attempt, giftToken) }, form };
}

/**
 * a program page's cause must be an active program row, sent on the Donation page's form, which is
 * the one form a program page serves. anything else is answered as an unknown form, word for word
 * and with no form row, so the route's CORS headers match too: an archived id, an unknown id and
 * another form's id read alike. an active id on the Donation page's form passes on to the
 * challenge, so a caller can still learn which ids are active. the program page reads the answer
 * same-origin, which `corsHeaders` in ../api/cors.ts echoes without the row. it is checked before
 * the challenge, as the form id is, on a payment and on a pledge alike. `null` where the request
 * names no page program or names a usable one.
 */
async function unusablePageProgram(
	db: Db,
	form: FormRecord,
	attempt: QuoteAttempt,
	pageProgramId: string | undefined
): Promise<QuoteResult | null> {
	if (pageProgramId === undefined || (await creditsPageProgram(db, form.id, pageProgramId))) {
		return null;
	}
	const unknown = formNotFound(attempt.formId);
	return refuse(null, 'form_not_found', unknown.message, unknown.fix);
}

/**
 * the anti-abuse challenge on the submission's token, or `null` where it cleared — run before
 * anything is minted or saved, on every rail.
 */
async function challengeRefusal(
	deps: QuoteDeps,
	form: FormRecord,
	presented: Pick<Giver, 'turnstileToken' | 'altchaPayload'>,
	attempt: QuoteAttempt,
	origin: string
): Promise<QuoteResult | null> {
	const challenge = await deps.verifyChallenge({
		secretKey: readTurnstileSecret(deps.env),
		siteKey: readTurnstileSiteKey(deps.env),
		token: presented.turnstileToken,
		altchaPayload: presented.altchaPayload,
		allowedHostnames: acceptableHostnames(form.allowedOrigins, origin),
		request: attempt.request
	});
	if (challenge.ok) return null;
	if (challenge.operatorFix !== null) {
		// the one sentence on this path written for whoever runs the deployment rather than for
		// whoever sent the request. it names a deploy-time variable, so it goes to the log and
		// never into the body — see `TurnstileResult` in ../api/turnstile.ts.
		console.error('a donation was refused by the challenge check:', challenge.operatorFix);
	}
	if (challenge.reason === 'rejected') {
		// the donor's own token, so its words are theirs to read.
		return refuse(
			form,
			'challenge_failed',
			challenge.detail,
			CHALLENGE_RETRY_FIX[challengeKind(readTurnstileKeys(deps.env))]
		);
	}
	// a transport's raw error, a deployment holding no keys, or a spend store's error: staff's to
	// read, not the donor's.
	console.error('a donation could not be checked for a challenge:', challenge.detail);
	return refuse(
		form,
		'challenge_unavailable',
		CHALLENGE_UNAVAILABLE,
		CHALLENGE_UNAVAILABLE_FIX[challengeKind(readTurnstileKeys(deps.env))]
	);
}

/**
 * the pledge half: a stock or IRA (QCD) gift checked, its rail's details read, the challenge
 * cleared, and the pledge and its donor saved — no processor asked, and nothing in the books
 * (`pledge` in ../db/schema.ts). the answer is the pending screen's whole content
 * (`Quote.pledge` in packages/form/src/v1.ts).
 *
 * every refusal a donor can meet without a read runs first, then the three that need one — the rail
 * being on, the ticker being listed and the page's cause being usable — and only then the
 * challenge, so a token is never spent on a refusal those could make. a save refused after it
 * (`pledge_id_taken`, or a write that failed) has spent the token. a database fault in those reads
 * throws, and `mintQuote` answers that as `pledgeNotSaved` below; `savePledge` never throws, and a
 * save that failed is answered the same way here.
 */
async function mintPledge(
	deps: QuoteDeps,
	config: FormConfig,
	form: FormRecord,
	attempt: QuoteAttempt,
	origin: string
): Promise<QuoteResult> {
	const parsed = parsePledgeRequest(attempt.body, config);
	if (!parsed.ok) {
		if (parsed.field === undefined)
			return refuse(form, 'invalid_request', parsed.message, parsed.fix);
		return {
			...refuse(form, 'pledge_detail_invalid', parsed.message, parsed.fix),
			field: parsed.field
		};
	}
	const { pledgeId, pledged, giver } = parsed.value;

	const onRail = railTaking(await readPledgeRails(deps.db), pledged);
	if (onRail === null) return pledgeRailOff(form, pledged.method);
	if (pledged.method === 'stock' && !(await tickerListed(deps.db, pledged.ticker))) {
		return {
			...refuse(
				form,
				'ticker_not_listed',
				'We don’t take gifts of that stock here. Pick a ticker from the list.',
				'Send `ticker` as one `symbol` from `GET /api/v1/forms/{formId}/tickers`. Nothing was saved.'
			),
			field: 'ticker'
		};
	}

	const unusable = await unusablePageProgram(deps.db, form, attempt, giver.pageProgramId);
	if (unusable !== null) return unusable;

	const challenged = await challengeRefusal(deps, form, giver, attempt, origin);
	if (challenged !== null) return challenged;

	const initials = orgInitials(config.orgLegalName);
	const saved = await savePledge(
		deps.db,
		{
			id: pledgeId,
			formId: form.id,
			origin: attributedOrigin(attempt.request, form.allowedOrigins),
			// both pledge rails are valued in dollars: a stock on the SEC's list, and an IRA (QCD)
			// pledge, which `parsePledgeRequest` in ./quote-input.ts takes in USD alone.
			currency: 'USD',
			pledged,
			donor: giver.donor,
			consentedToContact: giver.consentedToContact,
			note: giver.note,
			noteOnPage: giver.noteOnPage,
			tribute: giver.tribute,
			programId: creditedProgram(form, giver)
		},
		() => mintPledgeReference(initials, pledged)
	);
	if (!saved.ok) {
		if (saved.reason === 'id_taken') {
			return refuse(
				form,
				'pledge_id_taken',
				'We couldn’t save this gift. Try again.',
				'`pledgeId` already names a gift or a different pledge, so nothing was saved. Mint a ' +
					'fresh UUID (`crypto.randomUUID()`) and send the request again.'
			);
		}
		logWriteFailure(saved.detail);
		return pledgeNotSaved(form);
	}

	const instructions = pledgeOnWire(saved.value, onRail, config, giver.donor.primaryEmail);
	return {
		ok: true,
		quote: {
			paymentToken: instructions.id,
			feeMinor: 0,
			totalMinor: instructions.method === 'ira_qcd' ? instructions.amountMinor : 0,
			pledge: instructions
		},
		form
	};
}

/** a pledge on a rail the organisation has not turned on, as any rail it cannot take is refused. */
function pledgeRailOff(form: FormRecord, rail: PledgeMethod): QuoteResult {
	return refuse(
		form,
		'payments_not_configured',
		NOT_CONFIGURED,
		`${PAYMENT_METHOD_LABELS[rail]} is turned off under Payments in /admin. Whoever runs this ` +
			'site turns it on there with its transfer details.'
	);
}

/** a pledge the database could not read for or save, already logged. */
function pledgeNotSaved(form: FormRecord): QuoteResult {
	return refuse(
		form,
		'internal_error',
		'We couldn’t save this gift. Try again in a moment.',
		`This is a fault in this deployment rather than anything about the request. ${LOGS_SAY_WHY}`
	);
}

/** a pledge the donor asked for, beside the details of its rail, which is on. */
type PledgeOnRail =
	| {
			readonly method: 'stock';
			readonly pledged: Extract<PledgedInput, { method: 'stock' }>;
			readonly details: StockDetails;
	  }
	| {
			readonly method: 'ira_qcd';
			readonly pledged: Extract<PledgedInput, { method: 'ira_qcd' }>;
			readonly details: IraQcdDetails;
	  };

/** the pledge beside its rail's details, or `null` where that rail is off. */
function railTaking(rails: PledgeRails, pledged: PledgedInput): PledgeOnRail | null {
	const { method } = pledged;
	if (method === 'stock') {
		return rails.stock.enabled ? { method, pledged, details: rails.stock.details } : null;
	}
	return rails.ira_qcd.enabled ? { method, pledged, details: rails.ira_qcd.details } : null;
}

/**
 * the saved pledge with the organisation's transfer details beside it, as `Pledge` in
 * packages/form/src/v1.ts carries it.
 *
 * the figures are the request's: `savePledge` in ./pledges.ts answers a held pledge only where its
 * rail and figures are the request's own, and refuses any other as `id_taken`, so a resend never
 * reaches here naming a rail the check in `mintPledge` did not read as on.
 */
function pledgeOnWire(
	saved: SavedPledge,
	onRail: PledgeOnRail,
	config: FormConfig,
	typedEmail: string | null
): Pledge {
	// no address where this deployment cannot send mail (`FormConfig.receipts`), so neither the
	// pending screen nor the told notice promises a receipt nobody will send.
	const receiptTo = config.receipts ? (saved.receiptTo ?? typedEmail ?? '') : '';
	if (onRail.method === 'stock') {
		const { pledged, details } = onRail;
		return {
			id: saved.id,
			method: 'stock',
			reference: saved.reference,
			receiptTo,
			ticker: pledged.ticker,
			shares: sharesText(pledged.sharesMillionths),
			deliverTo: details.brokerageName,
			dtcNumber: details.dtcNumber,
			accountNumber: details.accountNumber,
			accountName: details.accountName
		};
	}
	const { pledged, details } = onRail;
	return {
		id: saved.id,
		method: 'ira_qcd',
		reference: saved.reference,
		receiptTo,
		amountMinor: pledged.amountMinor,
		custodian: pledged.custodian,
		payeeName: details.payeeName,
		ein: config.ein,
		mailingAddress: details.mailingAddress
	};
}

/**
 * the coin's name and memo rule off the served list, which is the list the donor picked from.
 *
 * the adapter read the account a moment ago and took the coin, so a coin missing from that list is one
 * enabled after the list was cached: it is named by its code, uppercased, and its memo is treated as
 * required exactly where the payment carries one — a memo present is never one a donor may skip.
 */
function coinAsShown(
	config: FormConfig,
	deposit: DepositInstructions
): { readonly coinName: string; readonly memoRequired: boolean } {
	const listed = config.coins?.find((coin) => coin.coin === deposit.coin);
	return listed === undefined
		? { coinName: deposit.coin.toUpperCase(), memoRequired: deposit.memo !== null }
		: { coinName: listed.name, memoRequired: listed.memoRequired };
}

/**
 * the repeating half: the donor written, the commitment created at the processor, then the gift.
 *
 * it answers the same `Quote` the single branch does, the token in the same field — a donation form
 * confirms a repeating gift at the same step it confirms a one-off one, in whichever window the
 * processor's client opens for it (`RecurringGift.paymentToken` in ../payments/provider.ts).
 *
 * both figures are the server's, and the fee is the one the donor was already shown: a repeating
 * gift they chose to cover the fee on collects the grossed-up total every interval, which is the
 * same arithmetic the single branch charges once. `RecurringGiftRequest` states the stake — a wrong
 * amount here is not one charge but every charge.
 *
 * the metadata is one pointer, a cadence and two figures, every one of them this app's own: no name
 * a donor typed is on it, and the map is assembled by `commitmentMetadata` in ../payments/provider.ts
 * rather than here, because what fits the field is that file's argument to make and every rail sends
 * the same four.
 *
 * `donation_id` is the pointer, and the one this branch could not have carried before it wrote a
 * gift. it names the row below, and the first charge that settles claims that row instead of opening
 * a second one for money the donor is already recorded as giving — so the donor, the fund, the
 * dedication, the note and the attributed origin all reach the opening charge and every later one
 * through that row, without any of them being exported to the processor. ./collect.ts refuses a
 * collection whose commitment names no gift, and treats a blank pointer as absent.
 *
 * the split is `gift_minor` and `fee_covered`, carried for the same reason the single branch writes
 * them onto its intent and spent for one more: a collection reads what moved and nothing else, so
 * without them `donation.fee_minor` is zero on every charge under a commitment the donor chose to
 * cover the fee on — the fee is collected every interval and stated on no receipt. `coveredFeeOf` in
 * ./collect.ts is what reads them back.
 *
 * the write runs last, exactly as it does on the single branch and for the same reason: the
 * commitment exists at the processor by then, and a gift recorded against a commitment that was
 * never created is a row nothing can ever collect against.
 */
async function mintCommitment(
	deps: QuoteDeps,
	form: FormRecord,
	submission: ParsedQuoteRequest,
	interval: RecurringInterval,
	currency: string,
	priced: { readonly chargeMinor: number; readonly feeMinor: number },
	attempt: QuoteAttempt
): Promise<QuoteResult> {
	const donor = await commitDonor(deps.db, submission.donor, submission.consentedToContact);
	if (!donor.ok) {
		logWriteFailure(donor.detail);
		return refuse(
			form,
			'internal_error',
			PROCESSOR_FAILED,
			'This is a bug in this app or a fault in its database rather than anything about the ' +
				`request. ${LOGS_SAY_WHY}`
		);
	}

	// minted before the commitment, because the commitment is told it — the same order and the same
	// reason the single branch mints its donation id before `createIntent`. it is spent twice: as the
	// pointer the first collection claims this gift by, and as the key that makes a repeat of this
	// exact call resolve to the commitment it already made rather than a second one. one press is one
	// attempt (`CheckoutPorts.quote` in packages/form/src/ports.ts), so a donor who backs out of the
	// confirm screen and presses again mints a second gift and a second commitment on purpose — a key
	// derived from the donor instead would hand them back the one they already had.
	const donationId = uuidv7();
	const giftToken = mintGiftMatchToken();

	const provider = deps.processors.forRail(submission.method);
	const gift = await provider.createRecurringGift({
		amountMinor: priced.chargeMinor,
		currency,
		interval,
		// the rail the fee above was priced for, carried the same way the single branch carries it.
		// it is the server's decision rather than the processor's: left off the request, what the
		// commitment may be collected on is whatever an operator's dashboard has switched on
		// (`RecurringGiftRequest.method` in ../payments/provider.ts), and this branch charges that
		// choice again every interval rather than once.
		method: submission.method,
		idempotencyKey: donationId,
		// the form's donor page on the address this request arrived on, never the giving page's own:
		// an absolute path resolves against the request url's origin alone.
		donorPageUrl: new URL(`/${form.id}`, attempt.request.url).href,
		metadata: commitmentMetadata({
			donationId,
			interval,
			// the gift stated rather than the charge, exactly as the single branch states it: the
			// charge is `amountMinor` above, and the donor's own figure is the difference.
			giftMinor: priced.chargeMinor - priced.feeMinor,
			coversFee: submission.coversFee
		}),
		// the sponsor is told the donor and the parts; no contribution is taken beside a gift that
		// repeats, so none was offered (`takesContributionBeside`).
		...(await sponsoredFor(deps, provider.processor, {
			donationId,
			form,
			submission,
			attempt,
			totalMinor: priced.chargeMinor,
			feeMinor: priced.feeMinor,
			contribution: NO_CONTRIBUTION,
			offered: false
		}))
	});
	if (!gift.ok) {
		return paymentRefusal(
			form,
			deps.processors,
			submission.method,
			interval,
			gift.reason,
			gift.detail
		);
	}

	const written = await recordAuthorizedGift(deps.db, {
		donationId,
		giftToken,
		contactId: donor.value.contactId,
		formId: form.id,
		origin: attributedOrigin(attempt.request, form.allowedOrigins),
		currency,
		totalMinor: priced.chargeMinor,
		feeMinor: priced.feeMinor,
		lines: [
			{
				label: LINE_LABEL,
				revenueAccountId: form.revenueAccountId,
				amountMinor: priced.chargeMinor
			}
		],
		note: submission.note,
		noteOnPage:
			submission.noteOnPage === undefined
				? undefined
				: { shown: submission.noteOnPage, typedName: submission.donor },
		tribute: submission.tribute,
		programId: creditedProgram(form, submission),
		occurredAt: new Date()
	});
	if (!written.ok) {
		// no duplicate arm, unlike the single branch: this write opens no `payment` row, so there is
		// no transaction id for a second call to collide on and every refusal here is a fault. the
		// commitment is live and nothing has been collected under it. Stripe abandons an unconfirmed
		// one within 23 hours (../payments/stripe.ts), so on Stripe refusing the donor leaves nothing
		// to clean up; PayPal documents no expiry for a subscription awaiting approval, so an
		// unapproved PayPal one stays at PayPal, collecting nothing, with no gift here naming it.
		logWriteFailure(written.detail);
		return refuse(
			form,
			'internal_error',
			PROCESSOR_FAILED,
			'This is a bug in this app or a fault in its database rather than anything about the ' +
				`request. ${LOGS_SAY_WHY}`
		);
	}

	return {
		ok: true,
		quote: {
			paymentToken: gift.value.paymentToken,
			feeMinor: priced.feeMinor,
			totalMinor: priced.chargeMinor,
			// `mandate` is absent for the reason the single branch states it: the wording that
			// authorizes a bank debit is the provider's and arrives in the donor's own browser.
			...giftPageOf(deps, attempt, giftToken)
		},
		form
	};
}

/**
 * the donor-advised fund half: the authorized total split and checked, the grant created from the
 * donor's session, then the gift written against it.
 *
 * the figures are the fund window's rather than the form's. the donor may change the amount there,
 * and what the fund grants is what the gift is recorded as: with the fee covered the fee is
 * Chariot's rate on that total and the gift is the rest, and the form's bounds hold the gift
 * portion rather than the total. a gift portion outside them creates no grant.
 *
 * the grant is created before the write, as the single branch mints before it writes, and for more
 * than its reason: a `payment` row attributed to a processor carries that processor's id
 * (`payment_processor_needs_txn_id_check` in ../db/schema.ts), so the gift and its payment are one
 * `batch()` once the grant id exists. Create Grant answers the grant it already holds for a session,
 * so a second submission of the same session is `duplicate_intent` below and answers that grant.
 *
 * a write that fails against a created grant is told to an operator with the grant id, and a Create
 * Grant whose outcome is unknown with the session id. the grant is a pledge the fund will pay, and
 * the settlement path answers a grant no row names quietly (./settle.ts), so this is the one place
 * its loss is visible.
 */
async function mintGrant(
	deps: QuoteDeps,
	form: FormRecord,
	config: FormConfig,
	submission: ParsedQuoteRequest,
	authorization: DafAuthorization,
	attempt: QuoteAttempt,
	origin: string
): Promise<QuoteResult> {
	// in USD, which `parseQuoteRequest` in ./quote-input.ts holds a `daf` gift to.
	const total = authorization.authorizedMinor;
	const split = splitGrant(
		total,
		submission.coversFee,
		feeRuleIn(config.currencies, submission.currency, 'daf')
	);
	const gift = split === null ? 0 : total - split.feeMinor;
	if (split === null || gift < config.minAmountMinor || gift > config.maxAmountMinor) {
		const range = `$${majorText(config.minAmountMinor, 'USD')} to $${majorText(config.maxAmountMinor, 'USD')}`;
		return refuse(
			form,
			'invalid_request',
			`The fund approved $${majorText(total, 'USD')}, which leaves a gift of ` +
				`$${majorText(gift, 'USD')}, outside this form’s range of ${range}. No grant was created.`,
			`Give again through the fund’s window with an amount whose gift is between ${range}.`
		);
	}

	const donationId = uuidv7();
	const giftToken = mintGiftMatchToken();
	const provider = deps.processors.forRail('daf');
	const created = await provider.createIntent({
		amountMinor: total,
		currency: submission.currency,
		method: 'daf',
		idempotencyKey: donationId,
		deploymentOrigin: origin,
		authorizedSessionId: authorization.id,
		...(await sponsoredFor(deps, provider.processor, {
			donationId,
			form,
			submission,
			attempt,
			totalMinor: total,
			feeMinor: split.feeMinor,
			contribution: NO_CONTRIBUTION,
			// a fund's grant arrives authorized, and the form shows no contribution row beside one.
			offered: false
		}))
	});
	if (!created.ok) {
		// no answer settled whether Chariot created the grant. a donor who tries again records it,
		// since the same session answers the grant it holds; one who leaves does not, and the
		// settlement path answers a grant no row names quietly (./settle.ts).
		if (created.reason === 'unreachable') {
			// the amount and the day as the donations screen's Amount and Received columns print them.
			const amount = formatMinor(total, 'USD');
			const receivedOn = new Date().toISOString().slice(0, 10);
			const { displayName, primaryEmail } = submission.donor;
			const donor = primaryEmail === null ? displayName : `${displayName} (${primaryEmail})`;
			later(
				deps,
				alert(deps, {
					headline: 'A donor-advised fund grant may be missing its gift',
					body:
						'Chariot didn’t confirm whether it created the grant, so the donor was asked to try ' +
						'again. If they did, the gift is recorded and there’s nothing to do. If not, Chariot ' +
						'may still have the grant, and when the fund pays it you won’t be able to tell which ' +
						'gift it’s for.',
					facts: [
						{ label: 'Chariot session', value: authorization.id },
						{ label: 'Amount', value: amount },
						{ label: 'Reason', value: created.detail }
					],
					action:
						'Look for a grant on this session in your Chariot dashboard. If there is one, check ' +
						`Gifts in your dashboard for a donor-advised fund gift of ${amount} from ${donor}, ` +
						`received on or after ${receivedOn}. Gifts shows the newest gifts; use Export for ` +
						'older ones. Record the gift yourself only if it isn’t there.'
				})
			);
		}
		return grantRefusal(form, deps.processors, created);
	}

	const quote: Quote = {
		paymentToken: created.value.paymentToken,
		feeMinor: split.feeMinor,
		totalMinor: total
	};

	const written = await recordDonation(deps.db, {
		donationId,
		giftToken,
		donor: submission.donor,
		formId: form.id,
		origin: attributedOrigin(attempt.request, form.allowedOrigins),
		currency: submission.currency,
		totalMinor: total,
		feeMinor: split.feeMinor,
		lines: [{ label: LINE_LABEL, revenueAccountId: form.revenueAccountId, amountMinor: total }],
		method: 'daf',
		processor: provider.processor,
		providerTxnId: created.value.providerTxnId,
		...(created.value.reference === undefined
			? {}
			: { providerReference: created.value.reference }),
		occurredAt: new Date(),
		consentedToContact: submission.consentedToContact,
		note: submission.note,
		noteOnPage: submission.noteOnPage,
		tribute: submission.tribute,
		programId: creditedProgram(form, submission)
	});
	if (written.ok) {
		later(
			deps,
			sendGrantRequested(deps, {
				donationId,
				donorName: submission.donor.displayName,
				donorEmail: submission.donor.primaryEmail,
				// the gift portion the form's bounds held, never the total with a covered fee in it.
				amountMinor: gift,
				currency: submission.currency,
				tribute: submission.tribute
			})
		);
		return { ok: true, quote: { ...quote, ...giftPageOf(deps, attempt, giftToken) }, form };
	}
	// the session's grant already has its gift, and its donor was told when that gift was written.
	// the answer is that gift's figures: a resend may carry another split of the same total.
	if (written.reason === 'duplicate_intent') {
		const recorded = await recordedQuote(deps.db, provider.processor, created.value);
		if (recorded !== null) return { ok: true, quote: recorded, form };
		return refuse(
			form,
			'internal_error',
			'The gift for this grant is recorded and could not be read back.',
			`This is a fault in this deployment rather than anything about the request. ${LOGS_SAY_WHY}`
		);
	}

	// a donor who saw this refusal has had the fund's approval spent (`keepsFundApproval` in
	// packages/form/src/checkout.machine.ts), so their Try again is a new session and a second grant.
	// one whose answer never arrived keeps it, and their Try again resends this session and can write
	// this grant's gift. the grant's tracking ID is the only match that tells the two apart, and that
	// gift's row carries it (`payment.provider_reference`).
	const trackingId = created.value.reference;
	later(
		deps,
		alert(deps, {
			headline: 'A donor-advised fund grant has no gift recorded',
			body:
				'Chariot created a grant, but the gift couldn’t be saved, and the donor was told so. ' +
				'The fund will still pay the grant, so it may arrive with no gift in your ' +
				'records. If the donor tried again, that made a separate grant with its own gift, which ' +
				'doesn’t cover this one.',
			facts: [
				{ label: 'Chariot grant ID', value: created.value.providerTxnId },
				...(trackingId === undefined ? [] : [{ label: 'Tracking ID', value: trackingId }]),
				{ label: 'Amount', value: formatMinor(total, 'USD') },
				{ label: 'Reason', value: written.detail }
			],
			action:
				(trackingId === undefined
					? 'Find this grant in your Chariot dashboard by the grant ID above and note its ' +
						'tracking ID. If a gift on Gifts in your dashboard shows that tracking ID, it’s ' +
						'already recorded. '
					: `If a gift on Gifts in your dashboard shows tracking ID ${trackingId}, it’s already recorded. `) +
				'Otherwise, record the gift yourself, unless Chariot shows the grant as cancelled.'
		})
	);
	logWriteFailure(written.detail);
	return refuse(
		form,
		'internal_error',
		GRANT_NOT_RECORDED,
		'This is a fault in this deployment rather than anything about the request, and an operator ' +
			`has been told. ${LOGS_SAY_WHY}`
	);
}

/**
 * the gift page's address for the gift this quote wrote, as `Quote.giftUrl` carries it
 * (packages/form/src/v1.ts): present where the deployment delivers mail, because the page and the
 * mail that links it are one feature and a thank-you asking for an employer would promise mail that
 * never comes. written only beside a write that stored `token`, never on a duplicate's answer, whose
 * gift holds another. the page shows nothing until the gift reaches the books
 * (../matching/views.ts).
 */
function giftPageOf(
	deps: QuoteDeps,
	attempt: QuoteAttempt,
	token: string
): { readonly giftUrl?: string } {
	if (!mailDelivers(deps.env)) return {};
	const origin = giftLinkOrigin(deps.env, new URL(attempt.request.url));
	return origin === null ? {} : { giftUrl: giftPageUrl(origin, token) };
}

/** where and how much to send, as `Deposit` in packages/form/src/v1.ts carries it. */
function wireDeposit(deposit: DepositInstructions): Deposit {
	return {
		address: deposit.address,
		memo: deposit.memo,
		coin: deposit.coin,
		network: deposit.network,
		coinAmount: deposit.coinAmount,
		...(deposit.giftCoinAmount === undefined ? {} : { giftCoinAmount: deposit.giftCoinAmount }),
		validUntil: deposit.validUntil.toISOString(),
		qr: depositQr(deposit.address)
	};
}

/** the figures of the gift already recorded against this intent, or `null` where none reads back. */
async function recordedQuote(
	db: Db,
	processor: ProcessorName,
	intent: Intent
): Promise<Quote | null> {
	try {
		const [row] = await db
			.select({ totalMinor: donation.totalMinor, feeMinor: donation.feeMinor })
			.from(payment)
			.innerJoin(donation, eq(payment.donationId, donation.id))
			.where(and(eq(payment.provider, processor), eq(payment.providerTxnId, intent.providerTxnId)))
			.limit(1);
		return row === undefined
			? null
			: { paymentToken: intent.paymentToken, totalMinor: row.totalMinor, feeMinor: row.feeMinor };
	} catch (error) {
		console.error('a recorded gift could not be read back:', error);
		return null;
	}
}

/**
 * an authorized grant total as the gift and the fee in it, or `null` where the fee would be the whole
 * of it.
 *
 * covered, the fee is `estimateDeductedFee` on the total — Chariot's rate rounded up to a whole
 * dollar — which is the inverse of the gross-up the form showed: a total `estimateFee` produced for
 * a gift splits back into that gift and that fee exactly, and a total the donor changed splits at the
 * same rate. not covered, the whole total is the gift and the fee recorded is zero, as `price` below
 * records it.
 */
function splitGrant(
	totalMinor: number,
	coversFee: boolean,
	rule: Parameters<typeof estimateDeductedFee>[1]
): { readonly feeMinor: number } | null {
	if (!coversFee) return { feeMinor: 0 };
	const deducted = estimateDeductedFee(totalMinor, rule);
	return deducted === null ? null : { feeMinor: deducted.feeMinor };
}

/**
 * a Create Grant failure as one of this path's own.
 *
 * the three a donor acts on are the fund's: an approval past its window (`authorization_expired`,
 * from Chariot's 410), an approval Chariot holds nothing for (`not_found`, its 404 — a body naming
 * the wrong session, so `invalid_request` and never a claim that it expired), and an amount the fund
 * will not grant (`invalid_request`, carrying Chariot's reason — the adapter's own local refusals
 * cannot reach it, because the parser and the checks above refuse those figures first). every other
 * Chariot 4xx lands on `invalid_request` too, a 400 caused by this app's own parameters included, and
 * the status that would tell them apart does not reach this port. so the fund is named only where
 * Chariot gave its words (`providerSaid`), which every refusal its API documents carries; a 4xx with
 * none is nothing the fund said, and answers as our defect does — `internal_error`, which mints no
 * code, because `daf_grant_declined` is the fund's own refusal alone (packages/form/src/v1.ts). a
 * 400 of ours that Chariot did word still reads to the donor as the fund's. a call whose outcome is
 * unknown (`unreachable`) is retryable, and its fix never says nothing was given. everything else
 * is what any single gift's processor failure answers.
 */
function grantRefusal(
	form: FormRecord,
	processors: Processors,
	failure: PaymentFailure
): QuoteResult {
	const { reason, detail } = failure;
	if (reason === 'authorization_expired') {
		return refuse(
			form,
			'daf_authorization_expired',
			'The approval in the fund’s window expired before the grant could be created, so nothing ' +
				'was given.',
			'Open the fund’s window again and approve the gift; an approval is good for 15 minutes.'
		);
	}
	if (reason === 'not_found') {
		return refuse(
			form,
			'invalid_request',
			'The fund’s approval for this gift couldn’t be found, so nothing was given.',
			'Approve the gift again in the fund’s window.'
		);
	}
	if (reason === 'unreachable') {
		logProcessorFailure(reason, detail);
		return refuse(
			form,
			'payments_unavailable',
			PROCESSOR_FAILED,
			'Your fund may already have the grant request. Try again in a moment. The same approval ' +
				`sends it at most once. ${LOGGED}.`
		);
	}
	if (reason === 'invalid_request' && failure.providerSaid !== undefined) {
		return refuse(
			form,
			'daf_grant_declined',
			`Your fund didn’t approve this gift: ${failure.providerSaid}`,
			'Give an amount the fund allows, at least its minimum and no more than the balance ' +
				'available, through the fund’s window.'
		);
	}
	if (reason === 'invalid_request') {
		logProcessorFailure(reason, detail);
		return refuse(
			form,
			'internal_error',
			PROCESSOR_FAILED,
			'Nothing was given. Chariot refused the grant request without a reason, which most likely ' +
				`means this app sent a request Chariot couldn’t read. ${LOGGED}.`
		);
	}
	return paymentRefusal(form, processors, 'daf', 'one_time', reason, detail);
}

/**
 * the cause a gift is credited to, decided from the form record and the body together.
 *
 * the two halves are asymmetric on purpose, and it is the asymmetry `Program` in
 * packages/form/src/v1.ts states from the wire's side. a `pinned` form serves the cause's name and
 * no id, so the pin is written from the row and a body carrying one without a `pageProgramId` is
 * refused by `parseQuoteRequest` in ./quote-input.ts before this runs — reading the body here would
 * let a client overwrite a decision it was only told about. a `choice` form serves the ids because
 * the donor picks, so the pick is what is written, already checked against the list this request
 * was served.
 *
 * null on every other shape, which is a gift credited to no cause — the same thing an absent pick
 * means, and what every staff-entered gift says (`donation.program_id` in ../db/schema.ts).
 *
 * it reads `form.programMode` rather than `config.program`, and the two cannot disagree: the config
 * is built from this row a few lines above. the row is the narrower reading — a `choice` whose
 * options are all retired is served as no program at all, and a donor who sent nothing is written
 * null either way.
 *
 * a program page's `pageProgramId` outranks all three modes. it is read only after `mintQuote` has
 * found it an active program row sent on the Donation page's form, so what is written here is
 * never a body's unchecked id.
 */
function creditedProgram(
	form: FormRecord,
	submission: Pick<Giver, 'programId' | 'pageProgramId'>
): string | null {
	if (submission.pageProgramId !== undefined) return submission.pageProgramId;
	if (form.programMode === 'pinned') return form.programId;
	if (form.programMode === 'choice') return submission.programId ?? null;
	return null;
}

async function creditsPageProgram(db: Db, formId: string, programId: string): Promise<boolean> {
	const [onDonationPage, found] = await Promise.all([
		isDonationPageForm(db, formId),
		readProgram(db, programId)
	]);
	return onDonationPage && found !== null && found.archivedAt === null;
}

/**
 * what the donor is charged and what of it is fee, in minor units. `null` when the arithmetic will
 * not produce a figure this app is willing to state.
 *
 * two shapes, decided by whether the donor is covering the fee:
 *
 *   covering     — the charge is grossed up so the organisation nets the gift the donor chose, and
 *                  the fee is the difference. `estimateFee` in packages/form/src/fee.ts does that in fixed
 *                  point, and it is reused rather than re-derived: the element showed the donor a
 *                  number from that same function, and a second implementation here is how the
 *                  confirm screen and the charge end up a minor unit apart.
 *   not covering — the charge is the gift, and the fee recorded is zero. that is not a claim the
 *                  processor takes nothing; it is that the donor agreed to no fee, which is what
 *                  `donation.fee_minor` holds (see `Settlement.feeMinor` in ../payments/provider.ts
 *                  for the figure that does reconcile against a statement, read at settlement).
 */
function price(
	submission: { readonly amountMinor: number; readonly coversFee: boolean },
	rule: Parameters<typeof estimateFee>[1]
): { readonly chargeMinor: number; readonly feeMinor: number } | null {
	if (!submission.coversFee) return { chargeMinor: submission.amountMinor, feeMinor: 0 };
	const estimate = estimateFee(submission.amountMinor, rule);
	if (estimate === null) return null;
	return { chargeMinor: estimate.totalMinor, feeMinor: estimate.feeMinor };
}

/** the contribution charged beside a gift and the fee covered on it, in minor units. */
type PricedContribution = { readonly minor: number; readonly feeCoverMinor: number };

const NO_CONTRIBUTION: PricedContribution = { minor: 0, feeCoverMinor: 0 };

/**
 * the contribution's two parts, or `null` where the rule cannot say. covered, its fee is the rule on
 * gift and contribution together less the gift's own (`estimateWithContribution` in
 * packages/form/src/fee.ts), so `price` above stays the gift's figures untouched; declined, it is
 * charged as chosen with no cover.
 */
function priceContribution(
	submission: {
		readonly amountMinor: number;
		readonly coversFee: boolean;
		readonly contributionMinor: number;
	},
	rule: Parameters<typeof estimateFee>[1]
): PricedContribution | null {
	const minor = submission.contributionMinor;
	if (minor === 0) return NO_CONTRIBUTION;
	if (!submission.coversFee) return { minor, feeCoverMinor: 0 };
	const estimate = estimateWithContribution(submission.amountMinor, minor, rule);
	return estimate === null ? null : { minor, feeCoverMinor: estimate.contributionFeeMinor };
}

/**
 * a contribution the sponsor itself cannot take, refused rather than dropped
 * (`QuoteRequest.contributionMinor` in packages/form/src/v1.ts): one on a rail the sponsor does not
 * process or takes none beside, crypto among them, one beside a gift that repeats, and one beside a
 * donor-advised fund gift, whose grant total the fund's window has already fixed. neither the form's
 * own switch nor a stored readiness that states no contribution refuses anything here: `mintQuote`
 * drops such a contribution after this check, charging the gift without it. `null` where there is
 * none to refuse.
 */
function refusedContribution(
	form: FormRecord,
	submission: ParsedQuoteRequest,
	sponsorTakes: boolean
): QuoteResult | null {
	const minor = submission.contributionMinor;
	if (minor === 0) return null;
	if (!sponsorTakes) {
		return refuse(
			form,
			'invalid_request',
			`\`contributionMinor\` is ${minor}, and this form offers no contribution on \`method\` \`${submission.method}\`.`,
			'Leave `contributionMinor` out or send `0`. A contribution is taken only where this form’s ' +
				'config (`GET /api/v1/forms/:id/config`) serves `contribution`, and never on `method` `crypto`.'
		);
	}
	if (!takesContributionBeside(submission)) {
		return refuse(
			form,
			'invalid_request',
			`\`contributionMinor\` is ${minor}, and a contribution is taken beside a one-time gift alone, never one from a donor-advised fund.`,
			'Leave `contributionMinor` out or send `0` on a gift that repeats and on `method` `daf`.'
		);
	}
	return null;
}

/**
 * whether the sponsor takes a contribution beside this gift at all: a one-time gift alone, and never
 * a donor-advised fund grant. `refusedContribution` refuses one anywhere else, so the sponsor is told
 * no row was offered there either.
 */
function takesContributionBeside(submission: ParsedQuoteRequest): boolean {
	return submission.authorization === null && submission.frequency === 'one_time';
}

/**
 * the least gift `price` charges at least `chargeMinor` for — `price` run backwards, so a floor the
 * processor states on the charge is named in the donor's own terms. with the fee covered that is a
 * gift below the floor by about the fee; uncovered it is the floor itself. searched rather than
 * solved, because `estimateFee` rounds and caps and any closed-form inverse is a second copy of both;
 * its charge never falls as the gift grows, which is what the search leans on. `null` where no gift up
 * to the floor prices at all.
 */
function leastGiftCharging(
	chargeMinor: number,
	coversFee: boolean,
	rule: Parameters<typeof estimateFee>[1]
): number | null {
	const reaches = (gift: number) =>
		(price({ amountMinor: gift, coversFee }, rule)?.chargeMinor ?? -1) >= chargeMinor;
	if (!reaches(chargeMinor)) return null;
	let below = 0;
	let least = chargeMinor;
	while (least - below > 1) {
		const middle = Math.floor((below + least) / 2);
		if (reaches(middle)) least = middle;
		else below = middle;
	}
	return least;
}

/**
 * the bare hostnames a challenge for this form may have been solved on: the sites it is allowed to
 * be embedded on, and this deployment's own host.
 *
 * this deployment's own host is accepted on every form and is not something an operator ticks —
 * every form served here loads on this deployment's own donation page, which is on no `site` row.
 * it comes off the request rather than off anything stored: the host a request arrived on is one
 * this server answers on. so a form ticked onto no site at all still has an acceptable host and can
 * be given to, which is what lets an organisation with no website of its own finish setting up and
 * take a gift, and the list is never empty.
 */
function acceptableHostnames(allowedOrigins: readonly string[], ownOrigin: string): string[] {
	return hostnamesOf([...allowedOrigins, ownOrigin]);
}

/**
 * the bare hostnames a list of whole origins names.
 *
 * the origins a form is allowed to be embedded on are stored whole — `https://example.org`, scheme
 * and all — while Cloudflare reports a bare host. an entry that is not a URL contributes nothing
 * rather than being passed through: the literal `null` an opaque origin sends is the case that
 * actually occurs, and no hostname Cloudflare reports can equal it.
 */
function hostnamesOf(origins: readonly string[]): string[] {
	const hostnames: string[] = [];
	for (const origin of origins) {
		try {
			hostnames.push(new URL(origin).hostname);
		} catch {
			// not a URL, so it names no host. see above.
		}
	}
	return hostnames;
}

/**
 * the `Origin` header, kept only where the form names it.
 *
 * `donation.origin` is documented as the validated header captured server-side, and this is the
 * validation: one form is embedded on several sites, so this rather than `form_id` is the
 * attribution key — and an unchecked header would make that column whatever a caller typed.
 * `Origin` is an attribution signal and never an authorization control (CLAUDE.md), which is
 * exactly what storing it and not gating on it means.
 */
function attributedOrigin(request: Request, allowedOrigins: readonly string[]): string | null {
	const origin = request.headers.get('origin');
	return origin !== null && allowedOrigins.includes(origin) ? origin : null;
}

/**
 * `IntentRequest.sponsored`, spread into the request for the sponsor's adapter and empty for every
 * other: a processor is told a pointer, and the sponsor, which is the donee and mails the receipt,
 * is told the donor and the four parts. `offered` is whether the form showed the contribution row,
 * whatever the donor did with it. a donor with no email address gets no `sponsored` part, and the
 * adapter refuses the payment.
 */
async function sponsoredFor(
	deps: QuoteDeps,
	processor: ProcessorName,
	gift: {
		readonly donationId: string;
		readonly form: FormRecord;
		readonly submission: ParsedQuoteRequest;
		readonly attempt: QuoteAttempt;
		readonly totalMinor: number;
		readonly feeMinor: number;
		readonly contribution: PricedContribution;
		readonly offered: boolean;
	}
): Promise<{ readonly sponsored?: SponsoredGift }> {
	const { donationId, form, submission, attempt } = gift;
	const { primaryEmail, firstName, lastName } = submission.donor;
	if (processor !== 'sponsor' || primaryEmail === null) return {};
	const programId = creditedProgram(form, submission);
	const program = programId === null ? null : await readProgram(deps.db, programId);
	const tribute = submission.tribute;
	const pageOrigin = attributedOrigin(attempt.request, form.allowedOrigins);
	const donorIp = clientIp(attempt.request);
	return {
		sponsored: {
			giftId: donationId,
			amount: {
				gift: gift.totalMinor - gift.feeMinor,
				giftFeeCover: gift.feeMinor,
				contribution: gift.contribution.minor,
				contributionFeeCover: gift.contribution.feeCoverMinor
			},
			contributionOffered: gift.offered,
			donor: {
				email: primaryEmail,
				...(firstName === null ? {} : { firstName }),
				...(lastName === null ? {} : { lastName })
			},
			form: { id: form.id, name: form.name },
			...(program === null ? {} : { program: { id: program.id, name: program.name } }),
			...(tribute === null
				? {}
				: {
						tribute: {
							kind: tribute.kind,
							honoree: tribute.honoree,
							...(tribute.notify === null ? {} : { notify: tribute.notify })
						}
					}),
			...(pageOrigin === null ? {} : { pageOrigin }),
			...(donorIp === null ? {} : { donorIp })
		}
	};
}

/** whether an unparsed body names a pledge rail. */
function postsPledge(body: unknown): boolean {
	if (typeof body !== 'object' || body === null) return false;
	const { method } = body as { method?: unknown };
	return typeof method === 'string' && (PLEDGE_RAILS as readonly string[]).includes(method);
}

/** whether an unparsed body names the crypto rail. */
function postsCrypto(body: unknown): boolean {
	return (
		typeof body === 'object' && body !== null && (body as { method?: unknown }).method === 'crypto'
	);
}

/** what a donor's page does about a refused challenge, by the check that refused it. */
const CHALLENGE_RETRY_FIX = {
	turnstile:
		'Reset the Turnstile widget and send the token it produces next as `turnstileToken`. ' +
		'A token is valid once and for five minutes.',
	altcha:
		'Solve a fresh challenge from `GET /api/v1/forms/{formId}/challenge` and send its payload ' +
		'as `altchaPayload`. A challenge clears one submission.'
} as const;

/** both Turnstile keys off the platform env, for `challengeKind`. */
function readTurnstileKeys(env: unknown) {
	return {
		TURNSTILE_SITE_KEY: readTurnstileSiteKey(env),
		TURNSTILE_SECRET_KEY: readTurnstileSecret(env)
	};
}

/** what a caller does about a check that could not be made, by the check that could not make it. */
const CHALLENGE_UNAVAILABLE_FIX = {
	turnstile:
		'Nothing about the request is wrong and nothing was charged. Try again shortly; if it ' +
		'persists, this deployment’s Turnstile keys need checking, and the cause is in its logs.',
	altcha:
		'Nothing about the request is wrong and nothing was charged. Try again shortly; if it ' +
		'persists, the store this deployment records spent ALTCHA solutions in is not answering, and ' +
		'the cause is in its logs.'
} as const;

/** `TURNSTILE_SECRET_KEY` off the platform env, without narrowing anything else out of it. */
function readTurnstileSecret(env: unknown): string | undefined {
	if (typeof env !== 'object' || env === null) return undefined;
	const value = (env as Record<string, unknown>).TURNSTILE_SECRET_KEY;
	return typeof value === 'string' ? value : undefined;
}

/**
 * `TURNSTILE_SITE_KEY` off the same env, read for the same reason and never sent anywhere.
 *
 * the public half of the pair, and it is handed to the check so that a deployment which serves no
 * widget is told so as `challenge_unavailable` rather than telling a donor their token failed —
 * see `TurnstileCheck.siteKey` in ../api/turnstile.ts. it is the same value
 * ../forms/published-config.ts copies into the served config.
 */
function readTurnstileSiteKey(env: unknown): string | undefined {
	if (typeof env !== 'object' || env === null) return undefined;
	const value = (env as Record<string, unknown>).TURNSTILE_SITE_KEY;
	return typeof value === 'string' ? value : undefined;
}

/**
 * a `PaymentFailureReason` as one of this path's own.
 *
 * three of them are the processor being unable to answer well, and they are the ones a donor
 * acts on by trying again. `not_configured` is a deployment with keys unset, which is the same
 * finding the config ladder already reports under its own code. the rest — a malformed call, a
 * signature, an adapter that threw — are ours, and a donation form has no screen to render about
 * our defect. `fee_not_ready` is on that list without belonging to it: nothing minting an intent
 * can produce it, since it is a settled charge's fee still being computed and this path settles
 * nothing.
 *
 * the three crypto reasons are the donor's choice of coin or amount, carried under their own codes
 * with the adapter's sentence, which names the figure.
 *
 * `frequency` is what splits the two remaining ones, and it is why this takes the cadence at all.
 * on a single gift `unsupported` and `not_found` are ours — an arm no release builds, or an object
 * `createIntent`'s own parameters named. on a commitment they are the account no longer holding
 * what a repeating gift is charged against, which is the donor's cached page rather than a bug.
 */
function paymentRefusal(
	form: FormRecord,
	processors: Processors,
	rail: QuotedRail,
	frequency: Frequency,
	reason: string,
	detail: string,
	minAmountMinor?: number
): QuoteResult {
	if (reason === 'rate_limited' || reason === 'unreachable' || reason === 'provider_error') {
		logProcessorFailure(reason, detail);
		return refuse(
			form,
			'payments_unavailable',
			PROCESSOR_FAILED,
			'Nothing was charged. Try again in a moment. The fault is with the payment processor, not ' +
				`the request. ${LOGGED}.`
		);
	}
	if (reason === 'not_configured') {
		logProcessorFailure(reason, detail);
		// the processor that settles the rail the donor picked, and never the one this deployment
		// happens to hold: a donor on a cached page may name a rail whose processor was cleared
		// since, and the pair that is set is not the pair to go and re-check.
		const processor = processors.forRail(rail).processor;
		return refuse(
			form,
			'payments_not_configured',
			NOT_CONFIGURED,
			`${unsetSentence(processors.unset(processor))}${processorSetupFix([processor])}`
		);
	}
	if (reason === 'coin_not_accepted' || reason === 'below_minimum' || reason === 'above_maximum') {
		const refused = refuse(form, reason, detail, CRYPTO_CHOICE_FIX[reason]);
		return minAmountMinor === undefined ? refused : { ...refused, minAmountMinor };
	}
	if (frequency !== 'one_time' && (reason === 'unsupported' || reason === 'not_found')) {
		logProcessorFailure(reason, detail);
		return refuse(
			form,
			'frequency_unsupported',
			`A gift that repeats cannot be collected on ${PROCESSOR_LABELS[processors.forRail(rail).processor]} here, ` +
				'and nothing was charged.',
			// read by whoever sent the request, who has no account to set up and no deployment to
			// fix. a single gift needs nothing on the processor's account, so it is the one thing
			// this deployment can always still take.
			`Nothing was charged and nothing about the request is wrong. Give once instead. ${LOGGED}.`
		);
	}
	logProcessorFailure(reason, detail);
	return refuse(
		form,
		'internal_error',
		PROCESSOR_FAILED,
		`This is a bug in this app rather than anything about the request or the deployment. ${LOGS_SAY_WHY}`
	);
}

/**
 * what the donor reads when a processor shed load, did not answer or faulted, when a refusal is a
 * defect of ours, and when the gift could not be recorded. the adapter's `detail` on those is
 * written for the log (`PaymentFailure` in ../payments/provider.ts) and names env vars and a
 * transport's raw error, and the writer's names a form id, so each goes to the log instead of
 * `message`, which the card draws (packages/form/src/views.ts).
 */
const PROCESSOR_FAILED =
	'We couldn’t complete this gift. Try again, or use another payment method.';

/**
 * what the donor reads when the rail's processor holds no usable keys here. no retry moves it
 * (`payments_not_configured` in packages/form/src/v1.ts), so the donor is sent to another way to pay.
 */
const NOT_CONFIGURED =
	'This form can’t take this payment method right now. Use another payment method.';

/**
 * which variables are unset, for a `fix` — names and never values, and drawn on no donor's card. a
 * processor with every variable set refused the keys it was handed, and that answer is logged.
 */
function unsetSentence(unset: readonly string[]): string {
	if (unset.length === 0)
		return `The processor refused the keys this deployment holds. ${LOGGED}. `;
	return `\`${unset.join('` and `')}\` ${unset.length === 1 ? 'is' : 'are'} not set. `;
}

/** where a processor's own answer went, for a `fix` whose `message` no longer carries it. */
const LOGGED = 'The processor’s answer is in the app’s log (`docker compose logs app`)';

/** the adapter's sentence, where staff read it. */
function logProcessorFailure(reason: string, detail: string): void {
	console.error(`a donation was refused by the payment processor (${reason}):`, detail);
}

/**
 * the writer's sentence on a gift, or the donor it names, that could not be recorded, where staff
 * read it. ./record.ts and ./donor.ts log only the fault they cannot name, so a refused foreign key
 * or a malformed gift is logged here or nowhere — and ./record.ts's sentence names the form's id
 * and what to re-read, which is staff's and never the card's.
 */
function logWriteFailure(detail: string): void {
	console.error('a donation could not be recorded:', detail);
}

/**
 * what the donor reads when a grant exists and its gift could not be recorded. the fund will pay
 * the grant, so nothing here says nothing was given, and a second approval makes a second grant
 * (the alert `mintGrant` sends says so to staff), so nothing invites one either.
 */
const GRANT_NOT_RECORDED =
	'Your fund created the grant, but we couldn’t record this gift. Check with the organisation ' +
	'before approving it again, because a second approval makes a second grant.';

/**
 * what the donor reads when the anti-abuse check could not be made at all: the challenge service
 * did not answer, or refused this deployment's keys. a fresh token fixes neither, and any
 * other payment method meets the same check, so the one thing offered is a later try.
 */
const CHALLENGE_UNAVAILABLE =
	'We couldn’t complete this gift, and nothing was charged. Try again in a moment.';

/**
 * what a donor does about a crypto refusal. the adapter's `detail` is the message and names the coin
 * and the figure; these say which of the two choices to move, and where the other coins are listed.
 */
const CRYPTO_CHOICE_FIX = {
	coin_not_accepted:
		'Nothing was charged. Pick another coin from `coins` on this form’s config ' +
		'(`GET /api/v1/forms/:id/config`), which lists what the organisation’s account takes.',
	below_minimum:
		'Nothing was charged. Give at least the minimum named, or pick another coin from `coins` on ' +
		'this form’s config (`GET /api/v1/forms/:id/config`).',
	above_maximum:
		'Nothing was charged. Give a smaller amount, or pick another coin from `coins` on this form’s ' +
		'config (`GET /api/v1/forms/:id/config`).'
} as const;

/** hands a send to `deps.defer`, logging a throw there is nobody left to answer. */
function later(deps: QuoteDeps, task: Promise<void>): void {
	deps.defer(
		task.catch((error: unknown) => {
			console.error('a message after a donation could not be sent:', error);
		})
	);
}

function refuse(
	form: FormRecord | null,
	reason: QuoteRefusal,
	message: string,
	fix: string
): Extract<QuoteResult, { ok: false }> {
	return { ok: false, reason, message, fix, form };
}
