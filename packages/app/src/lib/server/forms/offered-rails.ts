import type { PaymentMethod, Provider } from '@better-giving/form/v1';
import { OFFERED_PAYMENT_METHODS } from '../../forms/offered-rails';
import { processorOf } from '../payments/provider';
import type { RailChargeabilities } from '../payments/rail-chargeability';

// which of the rails this deployment lists a donor is actually shown, which is a fact about the
// processor's account and about no form.
//
// the deployment's own list is the ceiling and never the answer. `OFFERED_PAYMENT_METHODS` in
// ../../forms/offered-rails.ts says which rails this repository has a donation form for at all, and
// what narrows it here is whether the account can charge each one. so a rail joins that list before
// it can ever be offered, and being on it is not enough.
//
// the wallets are narrowed the same way every other rail is (a sponsored site by the sponsor's
// stored readiness, below), and there is one thing that answer does not cover: a wallet also needs
// the site the form is embedded on registered against the account, per host, which no capability
// read here reports. the console keeps that registration levelled for Stripe
// (`packages/app/src/lib/server/payments/wallet-domains.ts`), off the sites list and the Stripe
// keys run alike; on a sponsored site it sits on the sponsor's account and nothing here reads it —
// but an unregistered host still draws no wallet rather than refusing one, so nothing downstream
// of this ever sees the gap.
//
// why this exists at all: ../payments/rail-chargeability.ts's header states that the processor
// enforces none of the operator's switches on a charge this app mints, because an intent and a
// commitment both name the one rail the donor was quoted on — so every path that puts a rail in
// front of a donor has to consult that module, and the failure when one does not is silent in both
// directions. serving the constant unconditionally is that failure: a form offering Bank on an
// account never approved for it, with the refusal arriving at the last step on a page nobody here
// can see.
//
// it lives under `$lib/server/**` rather than beside the constant because the answer comes off the
// payment port, which is server-only — the same reason ./offered-cadences.ts is here, and its header
// is the reasoning this extends. ./rail-cache.ts is the one place an answer is kept, at the edge
// with a TTL; its header states why that is not the balance CLAUDE.md bans caching.

/**
 * which rails a donor is shown, given what each processor asked answered.
 *
 * composed per processor and never across them, which is the whole of what makes the widening arm
 * below safe. a processor this deployment cannot charge on has no reading at all, so none of its
 * rails is ever offered (the sponsor's, on a sponsored site, are the exception, below), and a
 * processor whose account could not be read widens its own rails and nobody else's.
 *
 * a read that could not be made offers that processor's rails whole, and that is the opposite
 * direction from `offeredCadences` in ./offered-cadences.ts on purpose. narrowing a cadence leaves a
 * working form that shows one-time; narrowing every rail leaves no form at all — `readFormConfig` in
 * packages/form/src/config.ts drops a config offering no rail, so a processor blip answered narrowly would
 * take the donation form off every site it is embedded on. widened, the cost is the failure at the
 * last step this module exists to avoid, for the minutes a blip lasts and no longer, because
 * ./rail-cache.ts never stores an answer it could not read.
 *
 * the list is filtered rather than rebuilt, so the order a donor is shown the rails is the order
 * that constant states.
 *
 * on a sponsored site every rail settles through the sponsor (`forRail` in
 * ../payments/factory.ts), which has no account read (`readAccountChargeability` in
 * ../payments/sponsor.ts), so `readRailChargeabilities` asks no processor and this answers nothing.
 * `withSponsorRails` below is what answers there.
 */
export function offeredRails(readings: RailChargeabilities): readonly PaymentMethod[] {
	return OFFERED_PAYMENT_METHODS.filter((rail) => {
		const reading = readings[processorOf(rail)];
		if (reading === undefined) return false;
		// `approved` and nothing else. every other standing is a rail this deployment cannot charge
		// today, and the six of them differ in what an operator does about it rather than in whether
		// a donor may pick it — which is what the console reads them for.
		return reading.state === 'unreadable' || reading.rails[rail] === 'approved';
	});
}

/**
 * the rails a sponsored site offers, where the sponsor's stored readiness is what decides: every
 * rail it marks active and offered (`SponsorStanding.rails` in ../sponsor/readiness.ts), kept only
 * where the client that draws it is one it also stored (`SponsorStanding.clients`, by the processor
 * `processorOf` names for the rail) — a rail with no client behind it fails at the donor's first
 * press. crypto has no browser half to draw, so it needs no client: the sponsor's marking alone
 * offers it, and `publishedConfig` withdraws it where the sponsor stored no coin to pick. in the
 * order the vocabulary states.
 *
 * composed where the config is built (`publishedConfig` in ./published-config.ts), beside the
 * `providers` it checks against, so one read of the stored row decides both. no processor account is
 * asked, and ./rail-cache.ts keeps nothing of this: the sponsor's readiness changes with its next
 * event.
 */
export function withSponsorRails(
	sponsorRails: readonly PaymentMethod[],
	clients: readonly Provider[]
): readonly PaymentMethod[] {
	const drawn = new Set(clients.map((client) => client.name));
	return OFFERED_PAYMENT_METHODS.filter(
		(rail) => sponsorRails.includes(rail) && (rail === 'crypto' || drawn.has(processorOf(rail)))
	);
}
