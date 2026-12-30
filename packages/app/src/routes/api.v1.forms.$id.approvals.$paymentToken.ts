import type { ApprovalStatus } from '@better-giving/form/v1';
import { corsHeaders, preflightResponse } from '$lib/server/api/cors';
import {
	approvalRateLimitKey,
	approvalRateLimitRefusal,
	isRateLimited
} from '$lib/server/api/rate-limit';
import { formNotFound } from '$lib/server/forms/published-config';
import { readForm, readFormOrigins } from '$lib/server/forms/queries';
import { attemptFailed } from '$lib/server/donations/standing';
import { createPaymentProviders } from '$lib/server/payments/factory';
import { database, platform } from '../context';
import type { Route } from './+types/api.v1.forms.$id.approvals.$paymentToken';

// whether the donor approved a PayPal or Venmo gift, read by the donation form when PayPal's window
// closed without saying so, and again before the next window is handed a gift: a window closed at
// PayPal's sign-in and one closed right after Pay Now are reported alike, and offering the form again
// after the second would take a second payment.
// `ApprovalStatus` in packages/form/src/v1.ts is the body.
//
// a resource route: `GET`, `HEAD` and `OPTIONS` reach the loader, and react router answers every
// other method 405 itself. the surface's rate limit is the layout's (./api.v1.ts), and each read is
// charged again on `QUOTE_RATE_LIMITER` under a count of its own, because it calls PayPal uncached
// on the deployment's key. CORS is owed for the reason the config read owes it
// (./api.v1.forms.$id.config.ts). neither a spam check nor amount bounds is owed: nothing is
// submitted, and the read collects nothing (`readApproval` in $lib/server/payments/provider.ts).
//
// the token is the capability. it is the id PayPal gave the order or subscription, which only the
// spam-checked submission (./api.v1.forms.$id.donations.ts) hands out, and the answer is one word
// about it with no amount and no donor detail. the order read is not matched to a gift on this
// form — a repeating gift's id is on no row until its first charge settles — except where this
// app has already ended the attempt the token names as failed, which outranks `approved` below.
//
// an id PayPal holds nothing under is a 404, and a read it refused or did not answer is a 503.
// neither is `unapproved`, because the form offers a second payment on that word alone.

export async function loader({ context, params, request }: Route.LoaderArgs): Promise<Response> {
	const db = context.get(database);

	if (request.method === 'OPTIONS') {
		return preflightResponse(request, await readFormOrigins(db, params.id), GRANT);
	}

	const form = await readForm(db, params.id);
	const headers = corsHeaders(request, form?.allowedOrigins ?? []);
	if (form === null) return Response.json(formNotFound(params.id), { status: 404, headers });

	if (!PAYPAL_ID.test(params.paymentToken)) {
		return Response.json(
			{ message: 'This is not the id of a PayPal order or subscription.', fix: TOKEN_FIX },
			{ status: 400, headers }
		);
	}

	const { env } = context.get(platform);
	if (await isRateLimited(env.QUOTE_RATE_LIMITER, approvalRateLimitKey(request))) {
		return approvalRateLimitRefusal(headers);
	}
	const read = await createPaymentProviders(env).for('paypal').readApproval(params.paymentToken);
	if (read.ok) {
		// an approval this app has already ended as failed outranks the order's own word: a
		// capture refused for the payer's funding can leave nothing on the order for the read
		// above to decline from, and answering `approved` then would leave the donor in front
		// of a gift said to be coming. the row is only ever an upgrade of that one answer — a
		// refused or unanswered read below stays a refusal here, never a second payment.
		const state =
			read.value === 'approved' && (await attemptFailed(db, params.id, params.paymentToken))
				? 'declined'
				: read.value;
		return Response.json({ state } satisfies ApprovalStatus, { headers });
	}
	if (read.reason === 'not_found') {
		return Response.json(
			{ message: 'PayPal holds no order or subscription with this id.', fix: TOKEN_FIX },
			{ status: 404, headers }
		);
	}
	console.error('reading a PayPal approval failed:', read.reason, read.detail);
	return Response.json(
		{
			message: 'Whether this gift was approved could not be read from PayPal.',
			fix: 'Ask again in a moment. Until this answers, treat the gift as unconfirmed and take no second payment for it.'
		},
		{ status: 503, headers }
	);
}

const GRANT = { methods: 'GET, OPTIONS', headers: null, maxAge: '600' } as const;

const TOKEN_FIX =
	'Use the paymentToken from the PayPal or Venmo quote POST /api/v1/forms/{formId}/donations answered, unchanged.';

/**
 * the characters PayPal writes an order or subscription id in, up to the 50 it documents for a
 * subscription's, the longer of the two.
 */
const PAYPAL_ID = /^[A-Z0-9-]{1,50}$/;
