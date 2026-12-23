import { FREQUENCY_LABELS } from '@better-giving/form/v1';
import { formatMinor, formatMinorBare } from '../../donations/money';
import type { Db } from '../db/client';
import { readNoteStandings } from '../pages/messages';
import { giftMinor } from './gift-amount';
import type { DonationListRow, GiftOrigin } from './queries';
import { isDatedByDay, RAIL_LABELS } from './rails';
import { readTrackingIds } from './tracking-ids';

/** what each place a gift is made is called on the list. */
const ORIGIN_LABELS: Record<GiftOrigin['kind'], string> = {
	form: 'Donation form',
	donation_page: 'Donation page',
	campaign: 'Campaign',
	supporter_page: 'Supporter page'
};

/**
 * where a gift came from: the kind of form or page it was made on and that one's own name, or what
 * staff typed for a gift they added, which has no form. `null` where nobody said.
 */
export function originOf({ origin, source }: Pick<DonationListRow, 'origin' | 'source'>) {
	if (origin !== null) return { label: ORIGIN_LABELS[origin.kind], name: origin.name };
	return source === null ? null : { label: source, name: null };
}

/**
 * how often a gift is given, or `null` where nothing here says. `recordAuthorizedGift` (./record.ts)
 * writes a repeating gift with no `payment` row and no plan, and both arrive when its first charge
 * settles, so until then only the processor holds how often. every other gift has an attempt from
 * the start, and one with no plan is one-time.
 */
export function frequencyOf({ interval, rail }: Pick<DonationListRow, 'interval' | 'rail'>) {
	if (interval === null && rail === null) return null;
	return FREQUENCY_LABELS[interval ?? 'one_time'];
}

/**
 * a batch of gifts as the list at /admin/donations is handed it, by the screen's loader and by Load
 * more alike.
 *
 * an explicit projection rather than the row. the read already narrows `donation` to the columns a
 * list needs; this narrows again to what a browser is given, and turns the amount, which must not be
 * formatted in a component, into a string.
 *
 * `processors` is `readTrackingIds`'s, called only where a gift's tracking id has to be asked for.
 */
export async function listedGifts(
	db: Db,
	donations: readonly DonationListRow[],
	processors: Parameters<typeof readTrackingIds>[1]
) {
	const [noteStanding, trackingIds] = await Promise.all([
		readNoteStandings(
			db,
			donations.filter((d) => d.note !== null).map((d) => d.id)
		),
		readTrackingIds(donations, processors)
	]);
	return donations.map((d) => ({
		id: d.id,
		donorName: d.donorName,
		donorEmail: d.donorEmail,
		// formatted here rather than in the page: the currency decides where the decimal point
		// goes and the stored value is an integer number of minor units, so a component
		// rendering `giftMinor` renders a gift a hundred times its size.
		//
		// a crypto gift something arrived in is stated in its coin, with what the donor was quoted
		// beside it. the code uppercased and never the coin's name: the name is NOWPayments' list,
		// and this loader asks the processor nothing.
		amount: {
			...(d.coinReceived === null
				? { currency: d.currency, figure: formatMinorBare(giftMinor(d), d.currency), quoted: null }
				: {
						currency: d.coinReceived.coin.toUpperCase(),
						figure: d.coinReceived.amount,
						quoted: formatMinor(giftMinor(d), d.currency)
					}),
			frequency: frequencyOf(d)
		},
		// money arriving in hand and a received pledge are stored as the day typed, at that day's
		// UTC midnight (`recordGiftInHand` in `$lib/server/donations/record-in-hand.ts`, `receivePledge`
		// in `$lib/server/donations/receive-pledge.ts`), so its day is UTC's and crosses as the ISO
		// day. every other gift is an instant, crossed whole and written
		// in the viewer's zone by `LocalTime` ($lib/admin/viewer-time.react.tsx).
		...(isDatedByDay(d.rail?.method)
			? { receivedOn: d.receivedAt.toISOString().slice(0, 10) }
			: { receivedAt: d.receivedAt.toISOString() }),
		origin: originOf(d),
		// whole, never truncated. a donor wrote it to be read, and a message stored where
		// nobody can read it is the same loss as not having stored it.
		note: d.note,
		// where the note stands on the donate page, for the word under it: on the page, hidden
		// from it by a press on /admin/donations/messages, or on no page (`NoteStanding` in
		// `$lib/donate/messages.ts`). the list only reads it.
		noteStanding: noteStanding(d.id),
		// the value, not the word. `DONATION_STATUS_LABELS` in `$lib/donations/statuses.ts` is
		// what the page renders it with, and a state with no label there is a type error.
		status: d.status,
		// the rail the gift arrived on, as the word for it — see `RAIL_LABELS` in
		// `$lib/server/donations/rails.ts` for why this one is resolved here and the state
		// above is not. null on a gift with no
		// settlement attempt at all, which the table dashes itself.
		//
		// the rail and never the processor behind it, which is where the provider the read
		// hands over stops: nothing on this screen names a processor, and a gift given on
		// Venmo is settled by PayPal — so a screen naming the
		// provider would name a processor the donor never saw, on the rows it is least
		// entitled to. the projection keeps both because `payment` keeps them apart
		// (`projectRail` in `$lib/server/donations/queries.ts`); this is the boundary that
		// drops one.
		method: d.rail === null ? null : RAIL_LABELS[d.rail.method],
		// the kind and the person, never the sentence: `TRIBUTE_KIND_LABELS` is what the page
		// writes it out with, which is the split `status` above takes — a third kind is a type
		// error there rather than a blank on a screen.
		//
		// the pair crosses as one value and not as two fields, so nothing downstream can be
		// handed a kind naming nobody. `projectTribute` in `$lib/server/donations/queries.ts`
		// settles that, and the two columns naming who to tell are not read at all.
		tribute: d.tribute,
		// what the cause is called, as stored, and the id its own screen is at, which the name links to.
		program:
			d.programId === null || d.programName === null
				? null
				: { id: d.programId, name: d.programName },
		// what the organisation matches a grant's arriving payment by in Chariot's dashboard, and
		// what staff match a gift by when a grant's write-failure alert names it beside the grant id.
		// the stored value first, on every Chariot gift whatever its state; read live only for a
		// pending grant stored without one (`readTrackingIds`). null on every other gift and on
		// one Chariot did not answer for in time. the grant id it was asked by stays here.
		trackingId: trackingIds.get(d.id) ?? null,
		// the match's one word and the employer the donor named, for staff. the reason a match was
		// voided is staff's too, and stays on the gift's own page.
		match: d.match
	}));
}
