import { envLine, RECREATE_APP, setupWebhookCommand } from '@better-giving/operator/deploy-split';
import { settleDelivery } from '$lib/server/donations/settle';
import { createEmailProvider } from '$lib/server/email/factory';
import { createPaymentProviders } from '$lib/server/payments/factory';
import { database, platform } from '../context';
import type { Route } from './+types/api.chariot.webhook';
import { giftLinkOrigin } from '$lib/server/matching/links';

// where a DAF grant reaches the books: the `grant.updated` deliveries Chariot's event subscription
// posts here. a grant marked received becomes a gift, and one cancelled after it was received is
// that gift and a refund of the whole of it, settled first where no earlier delivery settled it
// (`readSettlement` in $lib/server/payments/chariot.ts, whose header argues it).
//
// ./api.stripe.webhook.ts's shape, down to the status table, for the reason ./api.paypal.webhook.ts
// gives: the processor callbacks make one decision and differ only in which adapter the port hands
// back. those headers argue every choice below; what is written here is the part that is Chariot's.
//
// it is named to nest under no layout, which is a control rather than filing. the body is read
// exactly once, here, as text (CLAUDE.md): `verifyEvent` in $lib/server/payments/chariot.ts checks
// `chariot-webhook-signature` as an HMAC over the bytes exactly as sent. ../routes.spec.ts holds that
// this route has no layout above it, and pins its path to `CHARIOT_WEBHOOK_PATH` in
// packages/operator/src/chariot/webhook-subscription.ts, the address the subscription is created
// against.
//
// no replay window, because Chariot documents none and a replayed delivery does nothing but re-read
// the grant (`verifyEvent`'s own comment).
//
// everything the delivery does is `settleDelivery`'s ($lib/server/donations/settle.ts, and
// $lib/server/donations/reverse.ts for the refund of a grant cancelled after it was received); this
// file owns which status each outcome answers with, which is the one thing Chariot reads.
//
// nothing here is a module-scope singleton: the database handle arrives on the request context,
// which ../request-context.ts seeds per request, and both ports are built from that env on the
// call.

/**
 * one delivery from Chariot.
 *
 * react router routes every mutating method to this one function, so anything but a `POST` is
 * refused before it could be handed to the verifier as a delivery.
 */
export async function action({ context, request }: Route.ActionArgs): Promise<Response> {
	if (request.method !== 'POST') return methodNotAllowed(request.method);

	const { env } = context.get(platform);
	const processors = createPaymentProviders(env);
	const result = await settleDelivery(
		{
			db: context.get(database),
			provider: processors.for('chariot'),
			processors,
			email: createEmailProvider(env),
			// the host the processor delivered to is this deployment's, unless a pin names another.
			giftOrigin: giftLinkOrigin(env, new URL(request.url))
		},
		// `Headers` iterates lowercase, which is the keying the adapter reads its header by.
		{ body: await request.text(), headers: Object.fromEntries(request.headers) }
	);

	if (result.ok) return Response.json({ outcome: result.outcome, message: result.detail });
	return Response.json({ message: result.detail }, { status: FAILURE_STATUS[result.reason] });
}

/** a `GET`, `HEAD` or `OPTIONS` — `loader` in ./api.paypal.webhook.ts argues why it is written. */
export function loader({ request }: Route.LoaderArgs): Response {
	return methodNotAllowed(request.method);
}

function methodNotAllowed(method: string): Response {
	return Response.json(
		{
			message: `This endpoint takes a Chariot delivery by POST. ${method} is not a method it answers.`,
			fix: `Chariot posts grant updates here. If Payments shows Chariot’s payment notices working, nothing needs doing, and a re-run would replace the subscription and its secret. Otherwise run \`${setupWebhookCommand('chariot')}\` and add every line it prints to \`.env\`: \`${envLine('CHARIOT_CONNECT_ID')}\` and \`${envLine('CHARIOT_WEBHOOK_SECRET')}\` on a first run, \`${envLine('CHARIOT_WEBHOOK_SECRET')}\` alone once \`CHARIOT_CONNECT_ID\` is set. Then recreate the app: \`${RECREATE_APP}\`.`
		},
		{ status: 405, headers: { allow: 'POST', 'cache-control': 'no-store' } }
	);
}

/**
 * what Chariot is told: 2xx stops it, anything else is sent again.
 *
 * every `ok` outcome is a 200, the nothing-written ones included — a category this app ignores, a
 * redelivery the books already hold, a grant no gift here is bound to, a verified body naming no
 * event `id` or `category` — because a second delivery would reach each of them identically.
 *
 * - 400, the signature: `chariot-webhook-signature` missing, unreadable, or not computed with
 *   `CHARIOT_WEBHOOK_SECRET`; also a verified body that names nothing a delivery has to. on a
 *   signature, nothing in the body may be believed, and a non-2xx is what shows a
 *   deployment holding the wrong secret as failing deliveries on Chariot's side.
 * - 503, verified or not yet checkable and something this deployment depends on did not answer —
 *   no secret or key set, Get Grant unreachable, a write the database refused. repeating it is
 *   safe: the grant is re-read, and two indexes in $lib/server/db/schema.ts make the identical
 *   write a no-op — `entry_group_source_idx` refuses a posting already made, and
 *   `payment_provider_txn_idx` the refund row a cancelled grant writes, under `<grant id>:canceled`.
 */
const FAILURE_STATUS = { unverified: 400, unreadable: 400, incomplete: 503 } as const;
