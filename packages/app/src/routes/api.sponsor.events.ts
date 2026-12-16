import type { SettleFailure } from '$lib/server/donations/delivery';
import { settleDelivery } from '$lib/server/donations/settle';
import { createEmailProvider } from '$lib/server/email/factory';
import { giftLinkOrigin } from '$lib/server/matching/links';
import { createPaymentProviders } from '$lib/server/payments/factory';
import { sponsorTransport } from '$lib/server/payments/sponsor-transport';
import { database, platform } from '../context';
import type { Route } from './+types/api.sponsor.events';

// where a hosted site's fiscal sponsor delivers its events — a gift that settled, a refund or a
// dispute, a payout — and they reach this deployment's records and books. it takes its shape from
// ./api.stripe.webhook.ts, whose header argues every part of it: a resource route that nests under
// no layout, so no `middleware` reads the body before the signature is checked
// (../routes.spec.ts holds that), the raw text read exactly once here, everything the event does
// `settleDelivery`'s, and this file owning only the status the sponsor is told.
//
// the address is exactly `/api/sponsor/events`, which receives signed deliveries on self-hosted
// sites (`SPONSOR_EVENTS_SECRET`) or host-authenticated deliveries on binding-hosted sites (where
// requests without `eventAuthenticated === true` are answered 404). it is outside `/api/v1` for the
// reason the other four callbacks are.
//
// a delivery that never arrived is not lost: the daily sweep's pull reads what the sponsor holds
// ($lib/server/payouts/pull.ts), so the two reach `settleEvent` with the same event and the second
// writes nothing. an outcome that only tells staff tells them again.

/**
 * what the sponsor is told: anything but a 2xx, 409 `not_yet` included, is sent again. 204, with no
 * body, answers an event applied, repeated or ignored, and a signed test event the sponsor sends
 * before it enables the endpoint.
 *
 * - 400, the body: the signature verified and the event names nothing a delivery has to — no
 *   envelope, a payment or reversal with no id, a payout in a shape this app cannot read
 *   (`sponsorEvent` in $lib/server/payments/sponsor.ts). the answer is that sentence.
 * - 401, the signature: `webhook-id`, `webhook-timestamp` and `webhook-signature` were not all
 *   there, the timestamp was more than five minutes off, or no signature verified against
 *   `SPONSOR_EVENTS_SECRET`. nothing in the body is believed, and the sponsor's dashboard shows it
 *   as a failed delivery. the answer names no secret.
 * - 409, `not_yet`, the one answer whose body carries `outcome` beside `message`: the event names a
 *   payment the sponsor reads back as still `pending`, or a refund or dispute of a gift not settled
 *   here yet. nothing was written, and the sponsor sends it again (`not_yet` in
 *   $lib/server/donations/delivery.ts).
 * - 503, verified and something this deployment depends on did not answer — the sponsor
 *   unreachable, a read that did not come back, a write the database refused. repeating it is safe:
 *   `entry_group_source_idx` and `payment_provider_txn_idx` in $lib/server/db/schema.ts make the
 *   identical write a no-op.
 */
export async function action({ context, request }: Route.ActionArgs): Promise<Response> {
	const { env } = context.get(platform);
	// on a binding-hosted site, only requests arriving over the host's authenticated sponsor-event
	// channel reach this route; public requests and other internal calls get 404.
	const transport = sponsorTransport(env);
	if (transport !== null && transport.eventAuthenticated !== true) {
		return new Response(null, { status: 404 });
	}
	if (request.method !== 'POST') return methodNotAllowed(request.method);

	const processors = createPaymentProviders(env);
	const result = await settleDelivery(
		{
			db: context.get(database),
			provider: processors.for('sponsor'),
			processors,
			email: createEmailProvider(env),
			giftOrigin: giftLinkOrigin(env, new URL(request.url))
		},
		// `Headers` iterates lowercase, which is the keying the adapter reads its headers by.
		{ body: await request.text(), headers: Object.fromEntries(request.headers) }
	);

	if (result.ok) {
		// 409: the event names a gift not settled here yet. nothing was written, so the sponsor
		// sends it again, and the pull's cursor stays before it.
		if (result.outcome === 'not_yet') {
			return Response.json({ outcome: result.outcome, message: result.detail }, { status: 409 });
		}
		return new Response(null, { status: 204 });
	}
	// on self-hosted installs an unverified delivery's detail names the secret's variable, which the
	// sponsor's dashboard has no use for, so it goes to this server's log and the response stays
	// generic; on an authenticated host binding no secret is named, so the header failure is clear.
	if (result.reason === 'unverified')
		console.error('a sponsor delivery was refused:', result.detail);
	const message =
		result.reason === 'unverified' && transport?.eventAuthenticated !== true
			? SIGNATURE_REFUSED
			: result.detail;
	return Response.json({ message }, { status: FAILURE_STATUS[result.reason] });
}

const SIGNATURE_REFUSED = 'The delivery’s signature did not verify.';

const FAILURE_STATUS = {
	unverified: 401,
	unreadable: 400,
	incomplete: 503
} as const satisfies Record<SettleFailure, number>;

/** a `GET`, `HEAD` or `OPTIONS` — `loader` in ./api.paypal.webhook.ts argues why it is written. */
export function loader({ context, request }: Route.LoaderArgs): Response {
	const transport = sponsorTransport(context.get(platform).env);
	if (transport !== null && transport.eventAuthenticated !== true) {
		return new Response(null, { status: 404 });
	}
	return methodNotAllowed(request.method);
}

function methodNotAllowed(method: string): Response {
	return Response.json(
		{
			message: `This endpoint takes a Better Giving delivery by POST. ${method} is not a method it answers.`,
			fix:
				'Better Giving posts this site’s gift and payout updates here, and nothing on this ' +
				'site sets it up. If gifts stop arriving, ask Better Giving to send them to this ' +
				'address again.'
		},
		{ status: 405, headers: { allow: 'POST', 'cache-control': 'no-store' } }
	);
}
