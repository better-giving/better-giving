import type { ShouldRevalidateFunctionArgs } from 'react-router';
import { createPaymentProviders } from '$lib/server/payments/factory';
import { readSupporterOrg, signedInSupporter } from '$lib/server/supporters/area';
import {
	listOwnRecurring,
	readRecurringTab,
	serializeOwnRecurring
} from '$lib/server/supporters/own-recurring';
import { RECURRING_TITLE } from '$lib/supporter/area/copy';
import { RecurringGifts } from '$lib/supporter/dashboard/recurring';
import { database, platform } from '../context';
import type { Route } from './+types/_supporter.fundraise.recurring._index';

// Recurring gifts: every monthly or yearly commitment tied to the signed-in person's email across
// matching contacts, with Active / Cancelled / All tabs and inline cancel via `cancelForDonor`
// ($lib/server/recurring/stop.ts).

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const { env } = context.get(platform);
	const signedIn = await signedInSupporter(db, request);
	const org = await readSupporterOrg(db);
	const url = new URL(request.url);
	const tab = readRecurringTab(url.searchParams);
	const plans = await listOwnRecurring(db, createPaymentProviders(env), signedIn.email, org.name);
	return {
		email: signedIn.email,
		orgName: org.name,
		tab,
		plans: serializeOwnRecurring(plans)
	};
}

/**
 * keep a row just cancelled in place on the Active tab until the donor switches tabs or reloads,
 * so they see its status change to Cancelled instead of watching it vanish.
 */
export function shouldRevalidate({
	formAction,
	defaultShouldRevalidate
}: ShouldRevalidateFunctionArgs) {
	if (formAction !== undefined && /^\/fundraise\/recurring\/[^/]+\/cancel$/.test(formAction)) {
		return false;
	}
	return defaultShouldRevalidate;
}

/** one supporter's own recurring gifts, read under their session: no copy is kept. */
export function headers() {
	return { 'cache-control': 'no-store' };
}

export function meta(): Route.MetaDescriptors {
	return [{ title: RECURRING_TITLE }];
}

export default function RecurringRoute({ loaderData }: Route.ComponentProps) {
	return <RecurringGifts {...loaderData} />;
}
