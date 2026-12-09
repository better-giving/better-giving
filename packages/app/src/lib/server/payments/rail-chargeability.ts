import type { PaymentMethod } from '@better-giving/form/v1';
import type { Processors } from './factory';
import type {
	RailCapabilityState,
	PaymentProvider,
	ProcessorName,
	QuotedRail,
	RailSwitchboard
} from './provider';

// which of this deployment's own rails it can actually charge, and why not where it cannot.
//
// **approved is not working, and no vocabulary here may be read as saying otherwise.** every fact
// this module reports is a *necessary* condition and none of them is sufficient. a rail reported
// `approved` still refuses a real donation over the currency it is charged in, the amount — every
// currency has a minimum and a maximum charge
// (https://docs.stripe.com/currencies#minimum-and-maximum-charge-amounts) — and where the donor's
// bank is: a US bank debit is USD-only and wants a US bank account
// (https://docs.stripe.com/payments/ach-direct-debit). so a screen built on this may say "this
// account is approved for bank debits" and may never say "bank debits will work". the standings
// below are named for approval rather than for outcome so that the second sentence has no word to
// be written in.
//
// two independent sources, and that is the shape rather than a detail. one is the processor's own
// approval of the account, which arrives through `readAccountChargeability` on ./provider.ts.
// another is what the operator has switched on where the processor keeps that setting, which arrives
// through `readRailSwitchboard` beside it — approval and intent are different facts, and a rail can
// be missing for either. this deployment's own form is not a third: the wallets are drawn inside the
// provider's own box by the `wallets` hash in packages/form/src/embed/stripe.ts and confirmed on
// the card intent they settle as (`RAILS` in packages/form/src/embed/rails.ts), so there is no
// state a wallet can be in here that the processor's two answers do not already carry.
//
// **this app honours the operator's switches itself, and the processor does not enforce them on its
// charges.** an intent minted here names the one rail the donor was quoted on, because the fee that
// produced their total was priced for that rail (`IntentRequest.method` on ./provider.ts, and
// `INTENT_METHODS` in ./stripe.ts). naming a rail that way opts the charge out of the processor's
// own dashboard-driven selection, which is the integration shape that sends no method at all
// (https://docs.stripe.com/payments/payment-methods/dynamic-payment-methods) — so an operator's
// switches are readable on this path and applied by nothing on it. this module is what makes them
// mean anything: a rail reaches `approved` only where its switch is on, and every path that mints an
// intent has to be gated on that. the failure mode is silent in both directions — a path that mints
// one without consulting this breaks no test and logs nothing, while the switch an operator turned
// off quietly stops meaning anything to a donor.
//
// it imports no SDK and names no processor. ./provider.ts is the whole of what it knows, which is
// the rule ./sole-importer.spec.ts holds over the tree. nothing here writes anything down either:
// the approvals live on somebody else's account, so a copy in a row would be a claim about a third
// party's state that nothing in this deployment could ever be told had changed.

/**
 * why this deployment can or cannot charge one rail, as a closed set.
 *
 * six members because there are six different things to do about them, and a member exists
 * exactly where the answer to "what now" differs. collapsed to a boolean, the whole module would be
 * a list of rails with nothing said about which of them somebody can fix, or how.
 *
 *   approved             — the account is approved for this rail and the operator has it switched
 *                          on. necessary, not sufficient: see the header. this is the only member a
 *                          caller may act on, and the only one a rail may be charged on.
 *   in_review            — asked for, and the processor is still working through it. waiting is the
 *                          fix, and there is nothing for an operator to do.
 *   not_approved         — asked for and not usable: short of a requirement, paused, or refused.
 *                          what to do about it is on the processor's dashboard.
 *   never_requested      — the account has never asked for this rail. the fix is to ask, and it is
 *                          the member that must never be reported as a refusal — an operator sent to
 *                          appeal a rejection nobody issued has nowhere to go.
 *   switched_off         — the account is approved for this rail and the operator has switched it
 *                          off where the processor keeps that setting. one switch is the whole of the
 *                          fix, which is why it is not `not_approved`: those two look identical from
 *                          a screen and are a click and a fortnight apart.
 *   account_cannot_charge — the account cannot process a charge at all, so no rail on it can be
 *                          charged whatever its own approval says. reported in place of the rail's
 *                          own state because this is the block that has to be cleared first:
 *                          approving a capability underneath it changes nothing a donor would see.
 */
export const RAIL_STANDINGS = [
	'approved',
	'in_review',
	'not_approved',
	'never_requested',
	'switched_off',
	'account_cannot_charge'
] as const;
export type RailStanding = (typeof RAIL_STANDINGS)[number];

/**
 * where this deployment stands on every rail its form vocabulary holds.
 *
 *   unreadable — the port could not answer: no credentials, a rejected key, a processor that did not
 *                reply. `detail` is the port's own sentence, which names the value to fix. no rail
 *                is reported on this arm, because a rail reported as blocked would be a statement
 *                about an answer that was never given.
 *   read       — the account answered. `chargesEnabled` is the account-level fact, carried beside
 *                the rails rather than only folded into them so that a caller can say which of the
 *                two kinds of problem it is looking at.
 */
export type RailChargeability =
	| { readonly state: 'unreadable'; readonly detail: string }
	| {
			readonly state: 'read';
			/** whether the account may process a charge at all. */
			readonly chargesEnabled: boolean;
			/**
			 * one standing per rail this account answers for, and no entry for a rail it does not
			 * settle.
			 *
			 * partial over the form's own vocabulary rather than total, because the vocabulary holds
			 * more than one processor's rails (`STRIPE_RAILS` and `PAYPAL_RAILS` in
			 * packages/form/src/embed/rails.ts) and this read is one processor's answer. an absent rail
			 * is one nothing here was asked about: `offeredRails` in ../forms/offered-rails.ts offers
			 * only what reached `approved`, so an absence never reads as a rail a donor may pick, and
			 * `railNotes` in ../forms/rail-notes.ts says nothing under it.
			 *
			 * which rails an account answers for is the adapter's own table, kept total over its
			 * processor's list, so a rail added to *that* list without an answer is still a compile
			 * error rather than a screen with a gap in it.
			 */
			readonly rails: Readonly<Partial<Record<PaymentMethod, RailStanding>>>;
	  };

/**
 * where this deployment stands on each of its rails, read fresh from the processor.
 *
 * never throws and never rejects: every arm of the port answers with a value, and this turns the
 * failing one into a state rather than passing it up. that is what keeps a processor nobody can
 * reach from taking down the screen an operator opened to find out why nothing works.
 *
 * the rails it answers for are the ones the answering account reported an approval for, and which
 * those are is the adapter's fact rather than this module's: `AccountChargeability.rails` on
 * ./provider.ts is keyed by rail, so each adapter maps its processor's own capabilities onto its own
 * list and this derives over whatever came back. a rail this processor does not settle is therefore
 * absent rather than reported as blocked, and so is one it settles and cannot report an approval
 * for — `offeredRails` in ../forms/offered-rails.ts offers only what reached `approved`, so an
 * absence never reads as a rail a donor may pick.
 */
export async function readRailChargeability(provider: PaymentProvider): Promise<RailChargeability> {
	// both reads issued together rather than one after the other. neither needs the other's answer,
	// and a caller waiting on this is an operator holding a screen open: run in sequence, the worst
	// case is two of the port's timeouts end to end instead of one.
	const [chargeability, switchboard] = await Promise.all([
		provider.readAccountChargeability(),
		provider.readRailSwitchboard()
	]);

	// either failure is the whole read failing, and the sentence says which one it was. a partial
	// answer is the one thing this must not report: approval without the operator's intent — or the
	// other way round — is not enough to state what a deployment offers, and half an answer rendered
	// as a whole one is a screen that is confidently wrong rather than honestly blank.
	if (!chargeability.ok) {
		return {
			state: 'unreadable',
			detail: `The account’s own approvals could not be read. ${chargeability.detail}`
		};
	}
	if (!switchboard.ok) {
		return {
			state: 'unreadable',
			detail: `The rails switched on with the processor could not be read. ${switchboard.detail}`
		};
	}

	const account = chargeability.value;
	const rails: Partial<Record<PaymentMethod, RailStanding>> = {};
	for (const [rail, capability] of Object.entries(account.rails) as [
		QuotedRail,
		RailCapabilityState
	][]) {
		rails[rail] = standingOf(account.chargesEnabled, capability, switchboard.value[rail]);
	}

	return { state: 'read', chargesEnabled: account.chargesEnabled, rails };
}

/**
 * one rail's standing, in the order the sources have to be read in.
 *
 * the order is the whole of the decision. the account-level block is read first because it blocks
 * every rail underneath it — reported second, a rail would answer for its own approval on an
 * account that cannot charge at all, and an operator would go and fix the wrong thing. only then
 * does the rail itself answer.
 *
 * `offered` is what says a rail is chargeable, and it is taken rather than recomputed: it is the
 * processor's own conjunction of the two facts below it, so deriving `approved` from the capability
 * and the switch separately would be this app's second opinion about a question the processor
 * already answered — and the two would part company on the day either of them gains a condition.
 * the capability and the switch are read only to say *why* a rail that is not offered is not, which
 * is the distinction this module exists for.
 *
 * a rail that is approved and switched on and still not offered is reported `not_approved` rather
 * than `approved`: the two explanations contradict the answer, and the direction that is safe to be
 * wrong in is the one that never claims a rail can be charged.
 */
function standingOf(
	chargesEnabled: boolean,
	capability: RailCapabilityState,
	setting: RailSwitchboard[keyof RailSwitchboard]
): RailStanding {
	if (!chargesEnabled) return 'account_cannot_charge';

	// a rail the switchboard did not report is one the processor is not presenting, which is the
	// same thing as its switch being off — `readRailSwitchboard` in ./stripe.ts states that
	// direction where it builds the answer, and the two readings below are what tell an unapproved
	// account apart from a switch somebody turned.
	const rail = setting ?? { offered: false, switchedOn: false };
	if (rail.offered) return 'approved';

	const approval = APPROVAL[capability];
	if (approval !== 'approved') return approval;
	return rail.switchedOn ? 'not_approved' : 'switched_off';
}

/**
 * the processor's four capability states in this module's vocabulary.
 *
 * a rename and nothing more, which is why it is a table rather than a function: what makes a
 * standing is `standingOf` above, and the only job here is that the words a screen reads are named
 * for approval rather than for a rail working. total over `RailCapabilityState`, so a fifth state added
 * to the port is a compile error here.
 */
const APPROVAL: Readonly<Record<RailCapabilityState, RailStanding>> = Object.freeze({
	active: 'approved',
	pending: 'in_review',
	inactive: 'not_approved',
	unrequested: 'never_requested'
});

/**
 * where this deployment stands on the rails of each processor asked, one reading each.
 *
 * never collapsed into one, and that is the shape rather than a convenience: each reading carries
 * its own `unreadable` arm with its own sentence naming its own value to fix, and a merge would
 * have to pick one of them. a Stripe blip must not blank PayPal's rails and must not read as one.
 *
 * partial over `ProcessorName` because only the processors asked are read — an entry for a
 * processor this deployment cannot charge on would be a reading of an account nobody named.
 */
export type RailChargeabilities = Readonly<Partial<Record<ProcessorName, RailChargeability>>>;

/**
 * every processor's reading that decides a rail, made together.
 *
 * over `Processors.configured` and nothing wider (narrower on a sponsored site, below), which is
 * the whole reason that list is stricter than "the operator filled the boxes in": an unconfigured
 * processor asked here would answer `not_configured`, arrive as `unreadable`, and reach
 * `offeredRails` in ../forms/offered-rails.ts — whose unreadable arm widens — putting that processor's rails on a donation form served by a
 * deployment that holds none of its keys.
 *
 * issued together rather than one after another: no reading needs another's answer, and a caller
 * waiting on this is a donor's browser booting a form or an operator holding a screen open.
 *
 * the sponsor is never asked: it has no account read (`readAccountChargeability` in ./sponsor.ts),
 * so a reading keyed to it would only ever be `unreadable`. on a sponsored site every rail but
 * crypto settles through it (`forRail` in ./factory.ts), so the one account that decides a rail is
 * NOWPayments', and no other processor is asked.
 *
 * never throws and never rejects, for the reason the single read below does not.
 */
export async function readRailChargeabilities(
	processors: Processors
): Promise<RailChargeabilities> {
	const sponsored = processors.configured.includes('sponsor');
	const asked = sponsored
		? processors.configured.filter((name) => name === 'nowpayments')
		: processors.configured;
	const readings = await Promise.all(
		asked.map(async (name) => [name, await readRailChargeability(processors.for(name))] as const)
	);
	return Object.fromEntries(readings);
}
