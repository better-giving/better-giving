// everything the flow machine cannot do itself, as one object it is handed rather than as
// imports it reaches for.
//
// ports rather than imports, so the client's money path gets the same treatment as the
// server's: `src/lib/server/ledger/posting.ts` is pure, isolated and test-first, and this is how
// the checkout flow earns the same. a machine that imported `@stripe/stripe-js` would be
// testable only against a real browser and a real Stripe account, which is to say untested; a
// machine that imported `fetch` directly would be testable only against a network. so the
// three things that touch the world — the API, Stripe's confirmation, the read of an intent the
// machine did not watch — and the one that touches the clock arrive as functions, and
// ./checkout.machine.spec.ts passes ordinary ones.
//
// this is also where the Stripe ban is structural rather than a matter of discipline.
// CLAUDE.md routes payments through the `PaymentProvider` port on the server; the same rule
// applies on the client, with an extra edge — `packages/form/src/**` runs inside a stranger's page,
// so an SDK import is also weight and a second copy of Stripe.js on a page that may already
// have one.
//
// the clock is a port for the reason the network is: the microdeposit window is ten days, and
// a test that waited for it would not be a test. `now()` is what lets the expiry branch be
// asserted in a millisecond and, more usefully, be asserted for a deadline that has already
// passed — which is the case that actually happens, because nobody sits on a donation form for
// ten days.

import type {
	ApprovalStatus,
	DonationStatus,
	PaymentMethod,
	Quote,
	QuoteRequest,
	StockPledgeRequest
} from './v1';

/**
 * how far a confirmation got, as the machine needs to distinguish it.
 *
 * a discriminated union rather than a throw, and the difference is the whole reason this type
 * exists. Only one of these outcomes is a failure; the rest are ordinary places a donation
 * legitimately stops on this page load. Modelling them as rejections would make the error path
 * the busiest path in the machine and would flatten "the bank is deciding" into "something went
 * wrong", which is the wrong thing to tell someone who just gave money.
 *
 * the names are ours, not stripe's. Mapping `requires_action`/`processing`/
 * `requires_payment_method` happens in the adapter that implements this port, so a Stripe
 * status rename is one file rather than every guard in the machine.
 */
export type ConfirmOutcome =
	| { readonly kind: 'succeeded' }
	/**
	 * the money is in flight and the donor is free to go — ACH settles in 4–5 business days.
	 * The machine learns how it ended on a later visit, except that a one-time PayPal or Venmo
	 * gift's refusal is read on a timer while the settling screen stands (`approval` below).
	 */
	| { readonly kind: 'processing' }
	/**
	 * 3DS: the browser is leaving for the donor's bank.
	 *
	 * the machine observes nothing after this on this page load — the page is gone. It is a
	 * state rather than an accident precisely so the thing that comes back has somewhere to
	 * come back to; see `CheckoutInput['resume']`.
	 */
	| { readonly kind: 'redirecting' }
	/**
	 * microdeposits are on their way to the donor's bank and must be verified there.
	 *
	 * `expiresAt` is the rail's deadline in unix milliseconds, which is the adapter's job to
	 * convert: a provider that reports seconds is the ordinary case, and a seconds value read as
	 * milliseconds is a deadline in 1970 that expires the donor's gift the instant it is written
	 * down. The machine refuses a value that cannot be Unix ms rather than trusting the
	 * conversion happened.
	 *
	 * It is optional because a resume may learn the state without the deadline, in which case the
	 * machine derives one from `MICRODEPOSIT_WINDOW_MS` — deriving a slightly-too-late deadline
	 * is safe (the next resume corrects it), while having none at all would mean the expiry
	 * branch never fires.
	 */
	| { readonly kind: 'awaiting_microdeposits'; readonly expiresAt?: number }
	/**
	 * the verification window closed and the intent now requires payment details again.
	 *
	 * reachable two ways, deliberately: a resume can report it outright, and the machine's own
	 * delayed transition reaches it when the deadline passes. Neither is redundant — the timer
	 * covers a page left open, the resume covers the ordinary case where nobody was watching.
	 */
	| { readonly kind: 'verification_expired' }
	/** the rail refused, and the donor may try again with different details. */
	| { readonly kind: 'declined'; readonly message: string }
	/**
	 * the donor has not finished the provider's own fields, so there was nothing to confirm.
	 *
	 * not a decline and not an ending of any kind: no rail was touched, nothing was refused, and
	 * the form the donor is standing in front of is simply incomplete. reported as `declined` it
	 * ends the flow on a screen saying the gift was not completed and hands back a Try again that
	 * returns to the same unfinished fields — a round trip through a failure the donor never had.
	 * so the machine answers it by staying on the payment step; see `confirming` in
	 * ./checkout.machine.ts.
	 *
	 * it carries no message, and the absence is deliberate. the provider marks its own fields and
	 * says which one is unfinished, in its own frame; a sentence carried here would be a second
	 * copy of that on the card around it, which is one more thing for a donor to reconcile rather
	 * than one more thing they are told.
	 */
	| { readonly kind: 'unfinished' }
	/**
	 * the confirmation was sent and its answer never arrived.
	 *
	 * not a decline, and the difference is a second charge. a dropped response, a timeout or a
	 * connection lost mid-confirm leaves an intent that may well have succeeded — an adapter
	 * cannot tell that apart from a refusal, and neither can anything downstream of it. Reported
	 * as `declined` it becomes a screen with a Retry button on it, and that button mints a second
	 * intent against a live one. So it is its own kind, and the machine answers it by re-reading
	 * the intent rather than by offering the form again; see the `indeterminate` state in
	 * ./checkout.machine.ts.
	 */
	| { readonly kind: 'indeterminate' };

/** what the machine hands the confirmation port. */
export type ConfirmInput = {
	readonly paymentToken: string;
	readonly method: PaymentMethod;
	/**
	 * whether the donor accepted the debit authorization on the mandate screen of this attempt.
	 *
	 * scoped to the attempt: every entry to `give` clears it, so a retry after a decline arrives
	 * `false` unless the donor accepted again.
	 *
	 * **an adapter must not gate a bank debit on it.** the screen that sets it is reached only
	 * when a quote carries `mandate`, and `Quote` in ./v1.ts documents that field as the
	 * provider's own wording, which no adapter in this tree populates — so the value is `false`
	 * on every attempt, and a confirmation refused for want of it would refuse every ACH gift.
	 * where the provider renders the authorization itself, the acceptance it collects is the one
	 * that authorizes the debit and this field says nothing about it.
	 */
	readonly mandateAccepted: boolean;
};

/**
 * the outside world, as the few functions below and their optional ports beside them.
 *
 * small on purpose. Every function added here is one more thing a headless adapter must
 * implement and one more thing the spec must stand in for; the flow needs exactly these, and
 * the discipline that keeps the seam honest is refusing to add another for convenience.
 */
export type CheckoutPorts = {
	/**
	 * `POST /api/v1/forms/:id/donations` — mints the intent and returns the authoritative fee.
	 *
	 * called once per attempt, and an attempt is a press the donor made. What the machine's shape
	 * guarantees is exactly that and no more: a second `SUBMIT` while a quote is in flight is
	 * dropped, because `quoting` has no `SUBMIT` handler. Backing out of the correction screen and
	 * pressing again is a new attempt — it mints a second intent, and the one it left behind is
	 * not cancelled from here. An unauthenticated endpoint that mints PaymentIntents is what
	 * card-testing bots hunt, and the bound on how many a caller can farm is the rate limit and
	 * the spam-check token on that endpoint, never this seam: a caller who is not using this
	 * machine is not bounded by it at all.
	 *
	 * the machine owns the timeout for this function and for `resume`, because both can be given
	 * up on: nothing has been authorized, so abandoning the call abandons nothing. `confirm` is
	 * the exception and is waited on for as long as it takes — a timeout there could not know
	 * whether the charge landed, which is what `indeterminate` is for.
	 */
	quote(request: QuoteRequest): Promise<Quote>;

	/**
	 * the provider's confirmation for a typed rail, mapped onto our own outcome vocabulary.
	 *
	 * not timed out by the machine. See `quote` above: giving up on this call tells nobody
	 * whether the money moved. An adapter that cannot get an answer returns `indeterminate`
	 * rather than rejecting, and a rejection is treated the same way.
	 */
	confirm(input: ConfirmInput): Promise<ConfirmOutcome>;

	/**
	 * what became of an intent the machine did not watch — a 3DS return, a revisit after ACH.
	 *
	 * the cold-load half of the flow. The donor comes back to a URL on the org's page,
	 * cross-origin, with a payment token and no memory of anything; this is how the machine finds
	 * out whether that gift succeeded. It is also how the machine re-reads an intent whose
	 * confirmation went unanswered, which is why it is a read that may be repeated.
	 */
	resume(input: { readonly paymentToken: string }): Promise<ConfirmOutcome>;

	/**
	 * `GET /api/v1/forms/:id/donations/:donationId` — where a gift paid to an address stands.
	 *
	 * the crypto rail's only reading after its quote: nothing is confirmed there, the donor sends the
	 * coin from their own wallet, and `paymentToken` on that quote is the donation id. read on a timer
	 * while the address screen stands (`awaitingDeposit` in ./checkout.machine.ts), so a rejection or
	 * an answer outside `DONATION_STATES` is a reading nobody has and changes nothing — the endpoint's
	 * rate limit answers without CORS headers, which a browser reports as a network failure.
	 */
	status(input: {
		readonly formId: string;
		readonly paymentToken: string;
	}): Promise<DonationStatus>;

	/**
	 * `GET /api/v1/forms/:id/approvals/:paymentToken` — what became of a PayPal or Venmo approval.
	 *
	 * optional, as `employer` below is: a surface that leaves it out keeps the settling screen as
	 * the last word. read on a timer while a one-time gift on those rails stands on the
	 * settling screen (`processing` in ./checkout.machine.ts), because capture is the server's and
	 * lands after the window closes: `declined` is the one answer that moves the donor, `collected`
	 * ends the reads, and every other answer — a rejection included — changes nothing, for
	 * `status`'s reason above. a second payment is offered on that server-read decline alone,
	 * never on an answer nobody has.
	 */
	approval?(input: {
		readonly formId: string;
		readonly paymentToken: string;
	}): Promise<ApprovalStatus>;

	/** Unix ms. A port because ten days is not a thing a test can wait for. */
	now(): number;

	/**
	 * `POST /api/v1/forms/:id/gifts/:token/employer` — the employer the donor named on the thank-you.
	 *
	 * optional, as `pledges` below is: it spends nothing and is asked after the gift is made, so a
	 * surface that leaves it out loses the employer ask and nothing else (`asksForEmployer` in
	 * ./checkout.machine.ts). `employer` arrives as `employerAnswer` in ./employer.ts reads it: with no
	 * control character, trimmed and within `MAX_EMPLOYER` (./v1.ts). it is free text a donor typed,
	 * so an adapter sends it in the body and writes it nowhere else.
	 *
	 * `signal` aborts when the ask closes or reopens before the answer, Skip or `PORT_TIMEOUT_MS`
	 * (./checkout.machine.ts), and when the element is torn down with the write in flight (`#stop` in
	 * ./element.ts stops the flow, and the invoked write with it). an adapter hands it to the request,
	 * so the browser stops waiting on an answer no card reads; it does not unsave a write the
	 * deployment has already taken, which may still record the employer and mail the details.
	 */
	employer?(
		input: {
			readonly formId: string;
			readonly giftToken: string;
			readonly employer: string;
		},
		signal: AbortSignal
	): Promise<void>;

	/**
	 * `GET /api/v1/forms/:id/estimate` — what a coin amount the donor typed on the first step is worth
	 * in minor units of the deployment's currency, or `null` where it cannot be priced.
	 *
	 * optional, as `pledges` below is: a surface leaving it out offers no coin on the first step
	 * (`unitsOffered` in ./checkout.machine.ts), because a coin gift is quoted at this figure. `amount`
	 * is canonical decimal text (`canonicalDecimal` in ./value.ts). `signal` aborts when a newer amount
	 * replaces this one, and an adapter hands it to the request.
	 */
	estimate?(
		input: { readonly formId: string; readonly coin: string; readonly amount: string },
		signal: AbortSignal
	): Promise<number | null>;

	/**
	 * the two pledge rails' half of the world, absent on a surface that offers neither.
	 *
	 * optional for the employer port's reason: a surface leaving it out loses the IRA (QCD) and stock
	 * rails and nothing else (`pledgeIsOffered` in ./checkout.machine.ts).
	 */
	readonly pledges?: PledgePorts;
};

/**
 * what a stock or IRA (QCD) pledge reaches the world through.
 *
 * `id` mints the `pledgeId` a save carries, once per distinct request: every resend of that request
 * carries the same one, which the endpoint answers with the pledge already saved (`QuoteRequest.pledgeId`
 * in ./v1.ts). a UUID, drawn without `crypto.randomUUID()`, which an http page does not have
 * (`pledgeUuid` in ./embed/runtime.ts).
 *
 * `save` is `POST /api/v1/forms/:id/donations` with a pledge's body, timed out by the machine as
 * `quote` is. its answer is a `Quote` carrying `pledge`, which the machine checks before any screen
 * draws a value from it.
 *
 * `told` is `POST /api/v1/forms/:id/donations/:pledgeId/told`, the donor saying they have asked their
 * broker or custodian to send the gift. it resolves on `{ ok: true }` and rejects on anything else.
 */
export type PledgePorts = {
	id(): string;
	save(request: QuoteRequest | StockPledgeRequest): Promise<Quote>;
	told(input: { readonly formId: string; readonly pledgeId: string }): Promise<void>;
};

/**
 * what a donor-advised fund's own window approved.
 *
 * the two fields `QuoteRequest.authorizationId` and `authorizedMinor` in ./v1.ts, as one value so
 * neither travels without the other. `authorizedMinor` is the total the fund approved, which the
 * donor may have changed inside the window.
 */
export type FundAuthorization = {
	readonly authorizationId: string;
	readonly authorizedMinor: number;
};

/** what a fund's window is opened on, so the donor finds the gift they chose already in it. */
export type FundRequest = {
	readonly amountMinor: number;
	readonly email: string;
	readonly firstName: string;
	readonly lastName: string;
};

/**
 * the three things a donor-advised fund's window reports into the flow, as the adapter hears them.
 *
 * `opened` is asked synchronously, on the donor's press of the fund's own button and before its
 * window opens: the flow is told of the press and answers with what to open the window on, or with
 * `null` to keep it shut. anything awaited there spends the press, and the browser blocks a window
 * opened without one. `approved` and `closed` are the window's two endings, exactly one per opening.
 */
export type FundReports = {
	opened(): FundRequest | null;
	approved(authorization: FundAuthorization): void;
	closed(): void;
};

/** one line of what the review step states, in the currency's minor units. */
export type ReadingLine = { readonly name: string; readonly amountMinor: number };

/**
 * the rail the first step picked and what the review step states for it, told to a payment surface
 * on every reading where the rail is that pick (`paymentReading` in ./connect.ts): the surface
 * narrows its box to `method` and prices in `currency` (a `FormCurrency.code`), and a wallet's sheet
 * states `lines`, which add up to `totalMinor`. `quote` is the correction screen's, which a wallet's
 * press confirms rather than mints (./embed/wallet-button.ts).
 */
export type PaymentReading = {
	readonly method: PaymentMethod;
	readonly currency: string;
	readonly lines: readonly ReadingLine[];
	readonly totalMinor: number;
	readonly quote: Quote | null;
};
