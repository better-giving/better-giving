import { isNotNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { MAX_FORM_NAME } from '../../forms/input-schema';
import { freeSlug, SUPPORTER_RESERVED_SEGMENTS } from '../../page/slug';
import { PHOTO_FILE_FIELD } from '../../supporter/area/forms';
import { resolveSupporterEndDate } from '../../supporters/end-date';
import { resolveSupporterGoal, type SupporterStart } from '../../supporters/input';
import type { ChallengeResult } from '../api/challenge';
import type { Db } from '../db/client';
import { page, supporter, supporterPage } from '../db/schema';
import type { PostedPhoto } from '../images/intake';
import { formInputValuesFrom, type ParsedForm, parseFormInput } from '../forms/form-input';
import { ownedFormInsert, readForm } from '../forms/queries';
import { supporterFundraisersEnabled } from '../org/queries';
import { ensureDonationPage } from '../pages/donation-page';
import { addressTaken, SLUG_ATTEMPTS } from '../pages/queries';
import type { supporterLinkOrigin } from './area';
import { linkInsert, type SendLink } from './links';
import { mayStart } from './review';
import { sqliteResultCode } from '../db/rejection';
import { checkSupporterPhoto } from './photo';

// starting a fundraiser: a member of the public makes a page of their own for this organisation. one
// `batch()` writes the supporter (or finds the one at that address), the page `pending`, its photo
// where one was posted with the start, the settings row it owns, and the confirm link; the link is
// mailed after the answer. confirmation submits the page for staff review (./links.ts).
//
// the settings row is the Donation page's live row copied, as a campaign's is
// (`createCampaign` in ../pages/campaign.ts), and made live: whether the page takes a gift is the
// page's own state, read by the donation path (./gifts.ts), never the row's status. a gift through
// it is a gift to the organisation like one on `/`, the Donation page's cause included.

export type StartDeps = {
	readonly db: Db;
	readonly defer: (work: Promise<unknown>) => void;
	readonly sendLink: SendLink;
	/**
	 * the origin a mailed link is built on (`supporterLinkOrigin` in ./area.ts): where there is none,
	 * the confirm link could never arrive, so a page started would stay pending with nothing to tell
	 * the starter why.
	 */
	readonly linkOrigin: ReturnType<typeof supporterLinkOrigin>;
	/**
	 * the spam check the donation submission runs — `verifyChallenge` in ../api/challenge.ts,
	 * Turnstile where both its keys are set and ALTCHA otherwise — bound by the route to this
	 * submission's token or payload.
	 */
	readonly checkChallenge: () => Promise<ChallengeResult>;
	readonly now: Date;
};

/** what the start screen says to `unmailable`: the fix is the operator's, never the starter's. */
export const UNMAILABLE_START =
	'We can’t send email just now, so your campaign wasn’t started. Try again later, or let the organization know.';

/**
 * the page made, or why not: `closed` where the organisation has switched supporter campaigns off,
 * `ineligible` where the address or site cannot accept a new campaign,
 * `unmailable` where no link can be mailed (`linkOrigin`, logged for whoever runs the server),
 * `challenge_failed` for a token or payload that did not clear (a fresh challenge is the answer),
 * `challenge_unavailable` where the check could not be made, and `photo_missing` for a posted photo
 * the photo rule refuses (./photo.ts).
 */
export type StartResult =
	| { readonly ok: true; readonly pageId: string; readonly slug: string }
	| {
			readonly ok: false;
			readonly reason:
				| 'closed'
				| 'ineligible'
				| 'unmailable'
				| 'challenge_failed'
				| 'challenge_unavailable'
				| 'photo_missing';
	  }
	| { readonly ok: false; readonly reason: 'end_date_invalid'; readonly error: string };

/**
 * a start the route has already charged to `SUPPORTER_START_RATE_LIMITER` by the caller's network,
 * before it read the body (src/routes/fundraise._index.tsx).
 *
 * `photo` is the start's own posted photo part, or null where none came: it is sniffed and checked
 * only once the spam check has cleared, and is stored in the same `batch()` as the page, so a
 * refused start stores no photo. it is the only way a start gets a photo: the start schema states
 * no photo id ($lib/supporters/input.ts).
 */
export async function startFundraiser(
	deps: StartDeps,
	input: SupporterStart,
	photo: FormDataEntryValue | null = null
): Promise<StartResult> {
	if (!(await supporterFundraisersEnabled(deps.db))) return { ok: false, reason: 'closed' };
	if (!deps.linkOrigin.ok) {
		console.error('a supporter campaign start was refused:', deps.linkOrigin.why);
		return { ok: false, reason: 'unmailable' };
	}

	const end = resolveSupporterEndDate({
		day: input.end_date,
		timeZone: input.time_zone,
		now: deps.now.getTime(),
		held: null
	});
	if (!end.ok) return { ok: false, reason: 'end_date_invalid', error: end.error };

	const challenge = await deps.checkChallenge();
	if (!challenge.ok) {
		if (challenge.operatorFix !== null) {
			console.error(
				'a supporter campaign start was refused by the challenge check:',
				challenge.operatorFix
			);
		}
		return {
			ok: false,
			reason: challenge.reason === 'rejected' ? 'challenge_failed' : 'challenge_unavailable'
		};
	}
	const posted = isPosted(photo)
		? await checkSupporterPhoto(deps.db, photo, PHOTO_FILE_FIELD)
		: null;
	if (posted !== null && !posted.ok) return { ok: false, reason: 'photo_missing' };

	const settings = await copiedSettings(deps.db, input.title);
	const made = await insertFundraiser(deps, input, settings, posted, end);
	if (!made) return { ok: false, reason: 'ineligible' };
	deps.defer(
		deps.sendLink({
			to: input.email,
			token: made.token,
			arm: { kind: 'first' }
		})
	);
	return { ok: true, pageId: made.pageId, slug: made.slug };
}

/** whether a photo part came: a file input left empty posts a nameless file of no bytes. */
function isPosted(photo: FormDataEntryValue | null): photo is FormDataEntryValue {
	return photo !== null && photo !== '' && !(photo instanceof Blob && photo.size === 0);
}

/** the Donation page's live settings, named for the fundraiser and live. */
async function copiedSettings(
	db: Db,
	title: string
): Promise<{ settings: ParsedForm; currency: string }> {
	const donationPage = await ensureDonationPage(db);
	const copied = await readForm(db, donationPage.formId);
	if (copied === null) {
		throw new Error(`the Donation page's settings row ${donationPage.formId} is gone`);
	}
	const settings = parseFormInput({
		...formInputValuesFrom(copied),
		name: `Supporter campaign: ${title}`.slice(0, MAX_FORM_NAME),
		status: 'live'
	});
	if (!settings.ok) {
		throw new Error(
			`the Donation page's settings fail the form rule: ${JSON.stringify(settings.errors)}`
		);
	}
	return { settings: settings.value, currency: copied.currency };
}

/**
 * the supporter, the page, its posted photo, its settings row and the confirm link in one `batch()`,
 * at the first address free when read: one no campaign and no other fundraiser holds, that no route
 * answers at the top level (`checkSlug`) or under `/f/`. a start or campaign taking that address
 * between the read and the batch fails it whole (`addressTaken`), and the next attempt reads again.
 *
 * the supporter is named by its address in every statement after its own, because the row may be
 * the one this batch inserts or one already there, and nothing in a batch reads a returned id. an
 * existing supporter keeps the name they first gave.
 */
async function insertFundraiser(
	deps: StartDeps,
	input: SupporterStart,
	{ settings, currency }: { settings: ParsedForm; currency: string },
	photo: Extract<PostedPhoto, { ok: true }> | null,
	end: { readonly endsAt: Date | null; readonly endsZone: string | null }
): Promise<{ pageId: string; slug: string; token: string } | null> {
	const { db, now } = deps;
	const supporterId = sql`(select ${supporter.id} from ${supporter} where ${supporter.email} = ${input.email})`;
	for (let attempt = 1; ; attempt += 1) {
		const [campaigns, fundraisers] = await Promise.all([
			db.select({ slug: page.slug }).from(page).where(isNotNull(page.slug)),
			db.select({ slug: supporterPage.slug }).from(supporterPage)
		]);
		const held = new Set<string | null>([
			...SUPPORTER_RESERVED_SEGMENTS,
			...campaigns.map((row) => row.slug),
			...fundraisers.map((row) => row.slug)
		]);
		const slug = freeSlug(input.title, held);
		const pageId = uuidv7();
		const goal = resolveSupporterGoal(input);
		const owned = ownedFormInsert(db, settings);
		const link = linkInsert(db, { supporterId, purpose: 'confirm', pageId }, now);
		try {
			await db.batch([
				...(photo?.statements ?? []),
				db
					.insert(supporter)
					.values({ email: input.email, name: input.name, createdAt: now })
					.onConflictDoNothing({ target: supporter.email }),
				owned.statement,
				db.insert(supporterPage).values({
					id: pageId,
					// the required owner makes a refused start roll back the photo, form and link with the page.
					supporterId: sql`case when ${mayStart(db, supporterId, now)} then ${supporterId} end`,
					slug,
					title: input.title,
					story: input.story,
					goalMinor: goal.goalMinor,
					goalSmart: goal.goalSmart,
					currency,
					photoId: photo?.id ?? null,
					formId: owned.id,
					status: 'pending',
					createdAt: now,
					updatedAt: now,
					endsAt: end.endsAt,
					endsZone: end.endsZone
				}),
				link.statement
			]);
			return { pageId, slug, token: link.token };
		} catch (error) {
			if (sqliteResultCode(error) === 'SQLITE_CONSTRAINT_NOTNULL') return null;
			if (attempt === SLUG_ATTEMPTS || !addressTaken(error)) {
				throw error;
			}
		}
	}
}
