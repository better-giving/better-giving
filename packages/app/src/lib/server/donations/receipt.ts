import type { PostalAddress } from '@better-giving/emails';
import type { TributeKind } from '@better-giving/form/v1';
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { donation } from '../db/schema';
import {
	FILL_IN_ORG_DETAILS,
	NO_RESEND,
	SEND_THIS_TO_WHOEVER_SET_IT_UP,
	TEST_THE_SMTP_SETTINGS,
	unsentBecause
} from '../email/alert';
import { renderGrantReceived, type GrantNoticeInput } from '../email/grant';
import type { RenderedEmail } from '../email/provider';
import {
	renderReceipt,
	type CryptoReceived,
	type PledgeReceived,
	type ReceiptContribution,
	type ReceiptResult
} from '../email/receipt';
import { formatMinor } from '../../donations/money';
import type { GiftOrigin } from '../matching/links';
import { readGiftPageUrl } from '../matching/match';
import { sendOwedPack } from '../matching/pack';
import { readOrgProfile } from '../org/queries';
import { readRecurringPlanOfGift } from '../recurring/queries';
import { alert, type MailDeps } from './delivery';

// the donor's receipt, sent once per gift that reached the books, whichever path put it there.
// a donor-advised fund gift gets a thank-you in its place (`sendGrantReceived`), under the same
// claim, so a gift is stamped for whichever of the two it was owed.
//
// it is a module of its own for the reason ./delivery.ts is one: both halves of the webhook end at
// it and neither may import the other. ./settle.ts settles a one-off gift against the payment row a
// quote minted, and ./collect.ts writes a collection under a standing commitment — a repeating gift
// is not downstream of a one-off one, so the step they share is lifted out rather than reached
// across.
//
// ---------------------------------------------------------------------------
// "once per gift" is enforced here rather than agreed between the callers.
//
// `receipt_sent_at` is claimed before the mail goes out and only over a row where it is still null,
// so a second call naming a gift that has one sends nothing and says nothing. it is the statement
// that decides, not a read taken beforehand and relied on — which is what keeps this out of the
// read-then-write CLAUDE.md bans, along with the column being a record of an email rather than
// money, with no balance gated on it and no total derived from it. a lost race costs a duplicate
// receipt or a backlog entry, never books that do not balance.
//
// the claim is therefore optimistic, and every way out of here that did not send has to hand it
// back — see `release`. a column left reading "sent" over a receipt nobody got is the one failure
// the unreceipted backlog cannot show anybody, which is worse than the duplicate it prevents.
//
// what a caller is trusted with is which gifts to name and nothing else, which is why a third one
// needs no rule from this comment to be correct.
//
// ---------------------------------------------------------------------------
// what it takes, and what it never raises.
//
// the gift's own figures rather than a row or a query, because the callers hold them differently —
// ./settle.ts reads the donation it corrected, ./collect.ts holds the row it just minted, and
// ./receive-pledge.ts and the in-hand action in src/routes/_app.admin.donations.new.tsx hold the
// figures staff entered — and because a receipt is reproducible from what is on it. the caller
// reads; this decides what is said and records that it went.
//
// every failure here is reported and none of them changes the answer to the delivery, an outright
// throw from the database or the transport included. the batch is the commit and this runs after
// it: a non-200 makes the processor redeliver, the redelivery's posting is refused by the
// constraint that refuses a duplicate, and only the mail would run again — a donor receipted twice
// for one gift.

/**
 * the mail deps, and the origin the gift page is linked on (`giftLinkOrigin` in
 * ../matching/links.ts). absent or `null`, the receipt carries no match note and no word on
 * cancelling, and no pack is sent from here: a link to the page needs an origin to name it on.
 */
export type ReceiptDeps = MailDeps & { readonly giftOrigin?: GiftOrigin | null };

/**
 * what one call did, for a caller that has something to say about it.
 *
 *   sent       — the donor has their receipt and the gift is stamped.
 *   no_address — there is nobody to send to. nothing was attempted, nothing was stamped, and
 *                nothing anywhere else reports it: an unaddressed donor is not a fault, so this
 *                arm raises no alert and leaves no trace but the null stamp.
 *   not_sent   — every other way of not sending, and they are one answer on purpose: the gift was
 *                already receipted by an earlier call, the deployment cannot render one yet, the
 *                transport refused it, or the step faulted. the last three have already told an
 *                operator by the time this returns, and the first means a receipt did go — so
 *                there is nothing a caller could truthfully add to any of them.
 */
export type ReceiptOutcome = 'sent' | 'no_address' | 'not_sent';

/** one gift to receipt: who to write to, and what the gift's own row says it was. */
export type ReceiptTarget = {
	/** the charge being receipted. `receipt_sent_at` is stamped on this row and no other. */
	readonly donationId: string;
	/** `null` prints a neutral greeting rather than "Dear null". */
	readonly donorName: string | null;
	/** `null` is a donor nobody has an address for, and nothing is sent. */
	readonly donorEmail: string | null;
	/** the donor's postal address, or `null` where none was collected. */
	readonly donorAddress: PostalAddress | null;
	readonly contribution: ReceiptContribution;
	/**
	 * who the gift was given in honor or in memory of, narrowed off the gift's own columns by
	 * `projectTribute` in `$lib/donations/tributes.ts`, or `null` where it was given for nobody.
	 *
	 * a required key with a nullable value, so a caller that has one and forgets it is a compile
	 * error rather than a receipt quietly missing what the donor said. it never carries the person
	 * the donor asked us to tell: this document goes to the donor, and that is somebody else's name
	 * and somebody else's address.
	 */
	readonly tribute: { readonly kind: TributeKind; readonly honoree: string } | null;
	/**
	 * what the cause this gift was credited to is called, or `null` where it went to none.
	 *
	 * the name rather than `donation.program_id`, because a receipt is reproducible from what is on
	 * it and a pointer is not something a donor reads. a required key with a nullable value, for
	 * `tribute`'s reason: a caller holding the name and forgetting it prints a receipt that says
	 * less than the gift's own row does.
	 *
	 * the caller is what joins it — `findTarget` in ./settle.ts and `openingGift` in ./collect.ts —
	 * because both already read the gift and neither costs a round trip for it.
	 */
	readonly program: string | null;
	/**
	 * what the donor got back for the gift — `donation.benefit_description` — or `null` for nothing.
	 * its fair market value is `contribution.nonDeductibleMinor`. a required key, for `tribute`'s
	 * reason: a caller that forgot it would have the receipt refused.
	 */
	readonly benefit: string | null;
	/**
	 * the coin, its network and the amount a crypto gift arrived as, or `null` on every other rail —
	 * joined by the caller off the settled `payment` row, with the coin's name from the list the donor
	 * picked from.
	 */
	readonly crypto: CryptoReceived | null;
	/** the received stock or IRA (QCD) pledge (./receive-pledge.ts); absent on every other rail. */
	readonly pledge?: PledgeReceived;
};

/**
 * the donor's receipt, claimed, sent, and left claimed only if it went.
 *
 * a deployment that cannot render one yet hands the claim back and says so once. that is the
 * "donors still owed a receipt" backlog ../email/receipt.ts names, and it is why the template
 * refuses rather than rendering a document with a blank legal name on it.
 *
 * the claim and the send are two commits, and that is not the multi-row rule being bent: `Db` has
 * no `transaction` and one `batch()` cannot hold a send anyway. see the header for why the column
 * is not the kind of value that rule is about.
 *
 * it answers what it did rather than nothing, so that a caller with something to say about an
 * unwritten-to donor can say it without re-deriving this module's rule from the same inputs —
 * ./settled-notice.ts is the one that does. the answer is a courtesy to callers and never a
 * signal to act on: every arm that needed an operator has already told one.
 */
async function prepareReceipt(deps: ReceiptDeps, target: ReceiptTarget): Promise<Rendering> {
	const giftPageUrl = await readGiftPageUrl(deps.db, target.donationId, deps.giftOrigin ?? null);
	const plan = await readRecurringPlanOfGift(deps.db, target.donationId);
	const rendered = await renderReceipt({
		// a document a donor files, so an incomplete profile is refused rather than printed with a
		// gap in it — which is the refusal this function's own header describes, and the backlog
		// below is what it leaves behind.
		org: await readOrgProfile(deps.db),
		donationId: target.donationId,
		donorName: target.donorName,
		donorAddress: target.donorAddress,
		contribution: target.contribution,
		goodsOrServices:
			target.benefit === null
				? { kind: 'none' }
				: { kind: 'provided', description: target.benefit },
		tribute: target.tribute,
		program: target.program,
		crypto: target.crypto,
		...(target.pledge === undefined ? {} : { pledge: target.pledge }),
		...(giftPageUrl === null ? {} : { giftPageUrl }),
		...(plan === null ? {} : { repeats: plan.interval })
	});
	if (rendered.ok) return rendered;
	return {
		ok: false,
		detail: rendered.detail,
		action: receiptRefusalAction(rendered.reason, target.contribution)
	};
}

export async function sendReceipt(
	deps: ReceiptDeps,
	target: ReceiptTarget
): Promise<ReceiptOutcome> {
	return claimAndSend(deps, target.donationId, target.donorEmail, 'receipt', () =>
		prepareReceipt(deps, target)
	);
}

/**
 * a copy of the donor's receipt, rendered the same as `sendReceipt` without claiming
 * `receipt_sent_at` and without sending an employer match pack or alerting staff. sent only to the
 * address the caller verified (`to`).
 */
export async function sendReceiptCopy(
	deps: ReceiptDeps,
	target: Omit<ReceiptTarget, 'donorEmail'>,
	to: string
): Promise<'sent' | 'failed'> {
	return sendCopy(deps, to, target.donationId, 'receipt', () =>
		prepareReceipt(deps, { ...target, donorEmail: to })
	);
}

/** how every refusal about the gift's own figures ends. */
const CORRECT_THE_GIFT =
	'No setting fixes this. The gift’s record needs correcting before a receipt can be sent.';

/**
 * the sentence an operator acts on, one per refusal reason. the refusal of a gift whose figures
 * contradict each other names those figures, because nothing on a settings screen is wrong.
 *
 * every path that writes a gift sets what the donor got back and its value together
 * (`benefitColumns` in ./gift-parts.ts), so either of the two goods refusals is a row changed
 * outside the app, and neither sentence names a screen to correct it on.
 */
function receiptRefusalAction(
	reason: Extract<ReceiptResult, { ok: false }>['reason'],
	contribution: ReceiptContribution
): string {
	const money = (minor: number) => formatMinor(minor, contribution.currency);
	switch (reason) {
		case 'org_profile_incomplete':
			return FILL_IN_ORG_DETAILS;
		case 'goods_or_services_incomplete':
			return (
				'This gift says the donor received something in return, but doesn’t say what or what it ' +
				`was worth. ${CORRECT_THE_GIFT}`
			);
		case 'goods_or_services_inconsistent':
			return (
				`This gift has ${money(contribution.nonDeductibleMinor)} marked as not tax-deductible, ` +
				'but nothing is recorded as given in return, so the receipt can’t explain it. The app sets ' +
				'the two together, so the gift’s record was changed outside the app and needs correcting ' +
				'there.'
			);
		case 'covered_fee_inconsistent':
			return (
				`This gift records a ${money(contribution.coveredFeeMinor)} processing fee that doesn’t ` +
				`fit its ${money(contribution.totalMinor)} payment. ${CORRECT_THE_GIFT}`
			);
	}
}

/** one donor-advised fund gift to thank: who to write to, and the gift portion of the grant. */
export type GrantReceivedTarget = Omit<GrantNoticeInput, 'org'> & {
	/** the gift being thanked for. `receipt_sent_at` is stamped on this row and no other. */
	readonly donationId: string;
	/** `null` is a donor nobody has an address for, and nothing is sent. */
	readonly donorEmail: string | null;
};

/**
 * the donor's thank-you for a grant the organisation has received, in place of a receipt.
 *
 * a donor-advised fund gift was deducted when the donor funded their account, so the fund's grant
 * gets no tax receipt. it claims the same `receipt_sent_at` a receipt does, and on the same terms:
 * the column records that the donor's one message about a settled gift went, so a gift carrying it
 * is never later sent a receipt by anything that reads that stamp.
 */
export async function sendGrantReceived(
	deps: ReceiptDeps,
	target: GrantReceivedTarget
): Promise<ReceiptOutcome> {
	return claimAndSend(deps, target.donationId, target.donorEmail, 'thank-you', async () => {
		const rendered = await renderGrantReceived({ ...target, org: await readOrgProfile(deps.db) });
		return rendered.ok
			? rendered
			: { ok: false, detail: rendered.detail, action: FILL_IN_ORG_DETAILS };
	});
}

/**
 * a copy of a donor-advised fund gift's thank-you, rendered the same as `sendGrantReceived` without
 * claiming `receipt_sent_at`, sent only to the verified address `to`.
 */
export async function sendGrantReceivedCopy(
	deps: ReceiptDeps,
	target: Omit<GrantReceivedTarget, 'donorEmail'>,
	to: string
): Promise<'sent' | 'failed'> {
	return sendCopy(deps, to, target.donationId, 'thank-you', async () => {
		const rendered = await renderGrantReceived({ ...target, org: await readOrgProfile(deps.db) });
		return rendered.ok
			? rendered
			: { ok: false, detail: rendered.detail, action: FILL_IN_ORG_DETAILS };
	});
}

async function sendCopy(
	deps: ReceiptDeps,
	to: string,
	donationId: string,
	noun: 'receipt' | 'thank-you',
	render: () => Promise<Rendering>
): Promise<'sent' | 'failed'> {
	try {
		const rendered = await render();
		if (!rendered.ok) {
			console.error(`preparing ${noun} copy for gift ${donationId} failed: ${rendered.detail}`);
			return 'failed';
		}
		const sent = await deps.email.send({ to, ...rendered.message });
		if (!sent.ok) {
			console.error(`sending ${noun} copy for gift ${donationId} failed: ${unsentBecause(sent)}`);
			return 'failed';
		}
		return 'sent';
	} catch (error) {
		console.error(`sending ${noun} copy for gift ${donationId} threw:`, error);
		return 'failed';
	}
}

/**
 * the employer match pack, where the donor named an employer before the gift reached the books:
 * this step is where both settlement paths say it has, so it asks ../matching/pack.ts once more,
 * whatever the receipt came to. that module claims before it sends, so a pack the naming already
 * sent is not sent again, and it never throws.
 */
async function packOwedNow(deps: ReceiptDeps, donationId: string): Promise<void> {
	await sendOwedPack(
		{ db: deps.db, email: deps.email, giftOrigin: deps.giftOrigin ?? null },
		donationId,
		new Date()
	);
}

/** a rendered message, or why it could not be written and what an operator does about it. */
type Rendering =
	| { readonly ok: true; readonly message: RenderedEmail }
	| { readonly ok: false; readonly detail: string; readonly action: string };

/**
 * the gift claimed, the message rendered and sent, and the claim handed back on every way out that
 * did not send; then the employer match pack the gift owes, whatever the message came to
 * (`packOwedNow`). `noun` is what an operator's alert calls the message.
 */
async function claimAndSend(
	deps: ReceiptDeps,
	donationId: string,
	donorEmail: string | null,
	noun: 'receipt' | 'thank-you',
	render: () => Promise<Rendering>
): Promise<ReceiptOutcome> {
	if (donorEmail === null) return 'no_address';

	try {
		return await claimed(deps, donationId, donorEmail, noun, render);
	} finally {
		await packOwedNow(deps, donationId);
	}
}

/** `claimAndSend` for a donor with an address: the claim, the render, the send. never throws. */
async function claimed(
	deps: ReceiptDeps,
	donationId: string,
	donorEmail: string,
	noun: 'receipt' | 'thank-you',
	render: () => Promise<Rendering>
): Promise<ReceiptOutcome> {
	try {
		// the gift claimed, or nothing. `.returning()` is what says which happened: no row means the
		// gift already carries a stamp — or is not there at all, which is the same "nothing to
		// receipt" from here.
		const [claimed] = await deps.db
			.update(donation)
			.set({ receiptSentAt: new Date() })
			.where(and(eq(donation.id, donationId), isNull(donation.receiptSentAt)))
			.returning({ id: donation.id });
		if (claimed === undefined) return 'not_sent';

		const rendered = await render();

		if (!rendered.ok) {
			await release(deps.db, donationId);
			await alert(deps, {
				headline: `A donor’s ${noun} wasn’t sent`,
				giftId: donationId,
				body:
					`A gift was recorded, but its ${noun} couldn’t be prepared, so the donor hasn’t ` +
					`received one. The gift itself is safe. Nothing will send this ${noun} ` +
					'automatically, even after you fix the cause.',
				facts: [
					{ label: 'Gift ID', value: donationId },
					{ label: 'Reason', value: rendered.detail }
				],
				action: `${rendered.action}${NO_RESEND}`
			});
			return 'not_sent';
		}

		const sent = await deps.email.send({ to: donorEmail, ...rendered.message });
		if (!sent.ok) {
			// handed back on an indeterminate send too. the alert says which it was, and a donor who
			// gets a second copy is a better outcome than one this deployment records as receipted and
			// never wrote to.
			await release(deps.db, donationId);
			await alert(deps, {
				headline: `A donor’s ${noun} wasn’t sent`,
				giftId: donationId,
				body:
					`A gift was recorded, but the email with its ${noun} failed to send. The gift itself ` +
					`is safe. Nothing will resend this ${noun} automatically, even after the email ` +
					'settings are fixed.',
				facts: [
					{ label: 'Gift ID', value: donationId },
					{ label: 'What went wrong', value: sent.detail },
					{ label: 'May have been delivered anyway', value: sent.indeterminate ? 'yes' : 'no' },
					{ label: 'Error code', value: sent.reason }
				],
				action: `${TEST_THE_SMTP_SETTINGS}${NO_RESEND}`
			});
			return 'not_sent';
		}

		return 'sent';
	} catch (error) {
		await faulted(deps, donationId, noun, error);
		return 'not_sent';
	}
}

/**
 * hands a gift back to the unreceipted backlog, after a claim whose receipt did not go.
 *
 * unconditional where the claim is conditional, and that is the asymmetry the pair needs: the claim
 * is what proved this call owns the row, so there is no second claimant to lose a race to and
 * nothing to guard the release against.
 */
async function release(db: Db, donationId: string): Promise<void> {
	await db.update(donation).set({ receiptSentAt: null }).where(eq(donation.id, donationId));
}

/**
 * a receipt step that threw rather than answering — the database, the transport, or the render.
 *
 * both halves are guarded in turn and neither may raise. the release is what the claim is owed, and
 * it is attempted first: a gift whose receipt never went has to read as owed one. the alert then
 * goes out over a transport that may be the very thing that faulted, and `alert` logs its headline,
 * the gift and what threw before it reaches that transport (../email/alert.ts), so they are in the
 * logs either way.
 */
async function faulted(
	deps: MailDeps,
	donationId: string,
	noun: 'receipt' | 'thank-you',
	error: unknown
): Promise<void> {
	try {
		await release(deps.db, donationId);
	} catch {
		// the gift keeps a stamp for a receipt that did not go, and the alert below is the only
		// record of it. nothing on this path may throw.
	}

	try {
		await alert(deps, {
			headline: `A donor’s ${noun} wasn’t sent`,
			giftId: donationId,
			thrown: error,
			body:
				`A gift was recorded, but sending its ${noun} failed with an unexpected error, so the ` +
				`donor hasn’t received one. The gift itself is safe. Nothing will resend this ${noun} ` +
				'automatically.',
			facts: [
				{ label: 'Gift ID', value: donationId },
				{ label: 'Reason', value: error instanceof Error ? error.message : String(error) }
			],
			action: `${TEST_THE_SMTP_SETTINGS}${SEND_THIS_TO_WHOEVER_SET_IT_UP}${NO_RESEND}`
		});
	} catch {
		// nothing to report it to, and nothing on this path may throw.
	}
}
