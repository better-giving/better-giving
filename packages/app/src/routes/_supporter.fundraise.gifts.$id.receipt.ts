import { data } from 'react-router';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { createEmailProvider } from '$lib/server/email/factory';
import { cachedCoins } from '$lib/server/forms/coin-cache';
import { giftLinkOrigin } from '$lib/server/matching/links';
import { createPaymentProviders } from '$lib/server/payments/factory';
import { signedInSupporter } from '$lib/server/supporters/area';
import { sendOwnGiftReceipt } from '$lib/server/supporters/own-gifts';
import { database, platform } from '../context';
import type { Route } from './+types/_supporter.fundraise.gifts.$id.receipt';

// Email receipt again: posts from a row in My gifts to send a fresh copy of that gift's receipt to
// the signed-in address alone, without touching `receipt_sent_at`.

const NO_STORE = { 'cache-control': 'no-store' } as const;

export function loader(): Response {
	return new Response('This address sends a receipt by POST.', {
		status: 405,
		headers: { allow: 'POST', 'content-type': 'text/plain; charset=utf-8', ...NO_STORE }
	});
}

export async function action({ context, params, request }: Route.ActionArgs) {
	refuseWriteFromAnotherOrigin(request);
	const db = context.get(database);
	const { env } = context.get(platform);
	const signedIn = await signedInSupporter(db, request);
	const outcome = await sendOwnGiftReceipt(
		{
			db,
			email: createEmailProvider(env),
			giftOrigin: giftLinkOrigin(env, new URL(request.url)),
			receiptLimiter: env.SUPPORTER_RECEIPT_RATE_LIMITER,
			payableCoins: async () =>
				(await cachedCoins(createPaymentProviders(env), new URL(request.url).origin)) ?? []
		},
		signedIn,
		params.id
	);
	switch (outcome) {
		case 'sent':
			return data({ status: 'sent' as const }, { status: 200, headers: NO_STORE });
		case 'too_many':
			return data({ status: 'too_many' as const }, { status: 429, headers: NO_STORE });
		case 'not_found':
			return data({ status: 'failed' as const }, { status: 404, headers: NO_STORE });
		case 'failed':
			return data({ status: 'failed' as const }, { status: 500, headers: NO_STORE });
	}
}
