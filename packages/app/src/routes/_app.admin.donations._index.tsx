import { Button } from '@better-giving/operator/components/controls/Button';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { PageState } from '@better-giving/operator/components/shell/PageState';
import { href, Link } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import { GiftsTable } from '$lib/admin/donations/gifts-table';
import { MarkedReceived, useLastReceived, WaitingCard } from '$lib/admin/donations/waiting-pledges';
import { screenTitle } from '$lib/admin/screen-title';
import { isFiltered } from '$lib/table-filters';
import { formPress } from '$lib/admin/unreached';
import { formatMinor } from '$lib/donations/money';
import {
	MARK_RECEIVED_FORM_ID,
	MARK_RECEIVED_INPUT,
	STALE_PLEDGE
} from '$lib/donations/pledge-forms';
import { pledgedPhrase } from '$lib/donations/pledged';
import { FORM_CURRENCY, readAmount } from '$lib/forms/amounts';
import { defineForm, type RejectionStatus } from '$lib/forms/definition';
import { readAccountingDate } from '$lib/ledger/input-schema';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { loadFailed } from '$lib/server/db/load-failure';
import { GIFT_FILTERS, readGiftFilter } from '$lib/server/donations/list-filters';
import { listedGifts } from '$lib/server/donations/listed';
import { type WaitingPledges, listWaitingPledges } from '$lib/server/donations/pledges';
import { type DonationBatch, listDonations } from '$lib/server/donations/queries';
import { receivePledge, sendReceivedPledgeMail } from '$lib/server/donations/receive-pledge';
import { mailDelivers } from '$lib/server/email/delivers';
import { createEmailProvider } from '$lib/server/email/factory';
import { giftLinkOrigin } from '$lib/server/matching/links';
import { createPaymentProviders } from '$lib/server/payments/factory';
import { database, platform } from '../context';
import type { Route } from './+types/_app.admin.donations._index';

// the gifts a deployment has taken, and the stock and IRA (QCD) pledges still waiting to arrive. a
// gift given online is recorded by the public endpoint under `/api/v1` and settled by the payment
// processor's webhook, and one that arrived in hand is added on ./_app.admin.donations.new.tsx,
// which this screen links to. the one write here is Mark received, which turns a waiting pledge
// into its gift (`receivePledge` in $lib/server/donations/receive-pledge.ts). the way out of the
// list is ./_app.admin.donations.export.tsx, which this screen links to as well.
//
// this file is deliberately thin. what a gift's state is lives in
// `$lib/server/donations/queries.ts`, what each state is called lives in
// `$lib/donations/statuses.ts`, what a row is handed over as lives in
// `$lib/server/donations/listed.ts`, and the table is `GiftsTable`
// ($lib/admin/donations/gifts-table.tsx).

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Donations';

/** the ways off the list beside adding a gift: the accountant's export, and the notes donors show. */
const HEADING_LINKS = [
	{ label: 'Export', href: href('/admin/donations/export'), internal: true },
	{ label: 'Public messages', href: href('/admin/donations/messages'), internal: true }
] as const;

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, url }: Route.LoaderArgs) {
	const db = context.get(database);
	// a view of the list and never a refusal: an unknown value is dropped, so a stale link still lands.
	const filter = readGiftFilter(url.searchParams);
	let gifts: DonationBatch;
	let rows: Awaited<ReturnType<typeof listedGifts>>;
	let waiting: WaitingPledges;
	try {
		[gifts, waiting] = await Promise.all([listDonations(db, filter), listWaitingPledges(db)]);
		rows = await listedGifts(db, gifts.donations, () =>
			createPaymentProviders(context.get(platform).env)
		);
	} catch (e) {
		// the diagnostic lives on the loader for the reason /admin/donors's does: this is where an
		// unapplied migration actually surfaces, because the page cannot be drawn at all without
		// it, and a message anywhere else would be one nobody reads first.
		console.error('listing donations failed:', e);
		loadFailed('The gifts list');
	}

	return {
		donations: rows,
		// the cursor past these rows, which ./_app.admin.donations.more.ts reads the next ones after:
		// null where they are the whole list.
		next: gifts.next,
		// the column filters, which the screen reads its selections against in the address.
		filters: GIFT_FILTERS,
		// whether any of them narrowed the rows, so an empty list says which emptiness this is.
		filtered: isFiltered(url.searchParams, GIFT_FILTERS),
		// the "Waiting to arrive" card, drawn only while `total` is above zero. a pledge is never a row
		// above: it becomes one at Mark received. what was pledged crosses as its words, since a stock
		// pledge's share count is millionths and an IRA (QCD) pledge's figure minor units.
		waiting: {
			total: waiting.total,
			// whether Mark received is followed by the donor's receipt: true only where this deployment
			// delivers mail (`mailDelivers` in $lib/server/email/delivers.ts), as the donation form's
			// `receipts` is. false, a press still records the gift and the receipt is not sent.
			receipts: mailDelivers(context.get(platform).env),
			pledges: waiting.pledges.map((p) => ({
				id: p.id,
				method: p.pledged.method,
				donorName: p.donorName,
				donorEmail: p.donorEmail,
				pledged: pledgedPhrase(p.pledged),
				reference: p.reference,
				// "Donor says it’s sent" where the donor pressed the button saying so, "Instructions
				// shown" while they have only been shown where to send it.
				told: p.toldAt !== null
			}))
		}
	};
}

/**
 * Mark received: one waiting pledge recorded as the gift it became, at the value and on the day
 * entered, and the donor's receipt sent after the response.
 *
 * **the request body is read exactly once, here.** any signed-in staff member may press it, as any
 * may Add donation.
 */
export async function action({ context, request }: Route.ActionArgs) {
	const body = await request.formData();
	submittedForm(body, [MARK_RECEIVED_FORM_ID]);
	const submission = parseForm(body, MARK_RECEIVED_FORM);
	if (!submission.ok) return invalid(400, submission.reject());

	// the same two reads the schema's checks already made, read for the value this time.
	const money = readAmount(submission.value.value, FORM_CURRENCY);
	const dated = readAccountingDate(submission.value.received_on);
	if (money.minor === null || dated.at === null) {
		// unreachable past the schema, which refuses on exactly these two reads.
		return invalid(400, submission.reject({ formErrors: [STALE_PLEDGE] }));
	}

	const db = context.get(database);
	const received = await receivePledge(db, {
		pledgeId: submission.value.pledge_id,
		amountMinor: money.minor,
		dated: dated.at
	});
	const { env, deferred } = context.get(platform);
	const mailDeps = () => ({
		db,
		email: createEmailProvider(env),
		giftOrigin: giftLinkOrigin(env, new URL(request.url))
	});
	if (!received.ok) {
		// the mail an earlier press may not have sent, after the response like the first press's:
		// `sendReceipt` claims the gift's stamp, so a receipt that went is not sent again.
		if (received.reason === 'already_received') {
			deferred.waitUntil(sendReceivedPledgeMail(mailDeps(), received.gift));
		}
		const [status, sentence] = MARK_RECEIVED_REFUSALS[received.reason];
		return invalid(status, submission.reject({ formErrors: [sentence] }));
	}

	// after the response, through the process's tracker: the gift is in the books whatever the mail
	// does, and `sendReceipt` claims the gift's stamp, so a receipt goes once.
	deferred.waitUntil(sendReceivedPledgeMail(mailDeps(), received.gift));
	// the gift in words for the screen's line (`MarkedReceived`), as Add donation's outcome states one.
	return {
		received: {
			pledgeId: submission.value.pledge_id,
			amount: formatMinor(money.minor, FORM_CURRENCY),
			donorName: received.gift.donorName,
			receivedOn: submission.value.received_on
		}
	};
}

/**
 * a Mark received whose request never reached the server, answered in the browser as the dialog's
 * refusal rather than with the error boundary ($lib/admin/unreached.ts).
 */
export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

const MARK_RECEIVED_FORM = defineForm({ id: MARK_RECEIVED_FORM_ID, schema: MARK_RECEIVED_INPUT });

/** what each refusal of Mark received answers, with the sentence over the dialog. */
const MARK_RECEIVED_REFUSALS = {
	not_found: [404, 'This pledge is no longer here. Reload the page.'],
	already_received: [
		409,
		'This gift was already marked received, so nothing was recorded again. Reload the page to see it in the list.'
	],
	write_failed: [500, 'The gift couldn’t be recorded. Try again; a second press records it once.']
} as const satisfies Record<string, readonly [RejectionStatus, string]>;

// what this page owes is that every gift a deployment has taken can be read: who gave, how much,
// when, what state it is in, what they wrote, and where its employer match stands.
export default function Donations({ loaderData }: Route.ComponentProps) {
	// a deployment with no gifts at all, which is not a filter that matched nothing: that one keeps
	// the table, whose filter is the way back out of it.
	const none = loaderData.donations.length === 0 && !loaderData.filtered;
	// "No gifts yet" under a card of pledges reads as a contradiction: a pledge is a gift to come,
	// and it becomes a row here at Mark received.
	const waiting = loaderData.waiting.total > 0;
	const received = useLastReceived();
	return (
		// one column, the wide measure, because a table plane is what it exists for. the table sits in
		// the column directly, and nothing wraps it. a grid item's automatic minimum size is its
		// min-content size, so a plain element between the column and the plane is one the column can
		// never make narrower than the whole table: the page then scrolls sideways instead of the
		// plane, and the pinned first column goes with it — `position: sticky` resolves against a box
		// that never scrolls. `.ds-table-scroll` is a scroll box, which is the one kind of item whose
		// automatic minimum is zero, so as the column's own child it shrinks and scrolls at every
		// width.
		<Column wide>
			<ScreenHeading
				title={SCREEN_TITLE}
				primary={
					<Button as={Link} to={href('/admin/donations/new')} variant="primary" mark="plus">
						Add donation
					</Button>
				}
				secondary={HEADING_LINKS}
			/>
			<MarkedReceived />
			{waiting ? <WaitingCard waiting={loaderData.waiting} /> : null}
			{none ? (
				// the heading's Add donation is the way in, so the state offers no second one.
				waiting ? (
					<PageState
						variant="empty"
						title="No gifts received yet"
						body="Pledges move here once you mark them received."
					/>
				) : (
					<PageState
						variant="empty"
						title="No gifts yet"
						body="Gifts show up here as soon as a donor gives, or when you add one by hand."
					/>
				)
			) : (
				<GiftsTable {...loaderData} received={received} />
			)}
		</Column>
	);
}
