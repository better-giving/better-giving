import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { defineForm, type RejectionStatus } from '../../forms/definition';
import type { Page as PageDocument } from '../../page/catalog';
import { defaultDonationPage } from '../../page/defaults';
import { RESET_FORM_ID } from '../../page/publish-form';
import { invalid, parseForm, submittedVersion } from '../conform';
import type { Db } from '../db/client';
import type { Page } from '../db/schema';
import { readContent } from './document';
import { type PageVersion, replaceContent, STALE } from './page-writer';
import { readTarget } from './queries';

// the Donation page's Reset to default, and the action arm its editor answers the press with.
// a campaign has none: nothing here takes a page to name, and a campaign's editor names no such form.
//
// a Reset puts the default Donation page (`defaultDonationPage` in ../../page/defaults.ts) in place
// of what the page holds, so it holds no title, share message, mission, vision, banner or video of
// its own: nothing stands over the donation box, and a share says "Donate to" the organisation's name.
// - the donation settings stay: they are the owned settings row's, which is not written, and a page
//   whose program follows the active programs goes on following them (./donation-page.ts).
// - the two switches stay, except from content the read rule refuses (./document.ts), which takes
//   the default's: Reset is how that page is repaired, and what the operator chose there cannot be
//   read.
// - the page's id and its owned row stay, so a gift already made on the page still names both.
// - a page with no edits (`hasEditsToReset`) is refused: a Reset there would only move its version.
// - a photo, video poster or banner the page placed is freed in the same `batch()`, where nothing
//   else places it (../images/free.ts).

/** what a Reset to default did. */
export type ResetOutcome =
	| { readonly kind: 'reset' }
	/** the page has no edits: it is the default already. */
	| { readonly kind: 'nothing' }
	| { readonly kind: 'stale' }
	| { readonly kind: 'gone' };

/** the Donation page reset to the default, keeping its donation settings and switches. */
export async function resetDonationPage(db: Db, version: PageVersion): Promise<ResetOutcome> {
	const row = await readTarget(db, { type: 'donation_page' });
	if (row === null) return { kind: 'gone' };
	if (!hasEditsToReset(row)) return { kind: 'nothing' };
	const held = readContent(row);
	const fresh = defaultDonationPage();
	const written = await replaceContent(db, row, version === 'current' ? row.updatedAt : version, {
		...fresh,
		switches: held.ok ? held.page.switches : fresh.switches
	});
	return { kind: written === null ? 'stale' : 'reset' };
}

/** the content of a Donation page's document Reset puts back. */
function face(document: PageDocument) {
	return {
		heading: document.heading,
		share: document.shareMessage ?? null,
		videos: document.videos ?? [],
		mission: document.mission ?? null,
		vision: document.vision ?? null,
		bannerImageId: document.bannerImageId ?? null
	};
}

const DEFAULT_FACE = face(defaultDonationPage());

/**
 * whether the Donation page has anything Reset would put back: content other than the default's,
 * content the read rule refuses among it.
 */
export function hasEditsToReset(row: Page): boolean {
	const held = readContent(row);
	return !held.ok || !isDeepStrictEqual(face(held.page), DEFAULT_FACE);
}

const RESET = defineForm({ id: RESET_FORM_ID, schema: z.object({}) });

const NOTHING_TO_RESET = 'Nothing was reset: the Home page is already the default.';
const FAILED = 'Resetting failed and nothing was changed. Try again.';

/**
 * the Donation page editor's Reset to default, run against the version the editor was drawn at and
 * answered at the confirm's button. `gone` is what a press on no Donation page is told.
 */
export async function answerResetPress(db: Db, body: FormData, gone: string) {
	const submission = parseForm(body, RESET);
	if (!submission.ok) return invalid(400, submission.reject());
	const seen = submittedVersion(body);
	const refuse = (status: RejectionStatus, text: string) =>
		invalid(status, submission.reject({ formErrors: [text] }));
	let outcome: ResetOutcome;
	try {
		outcome = await resetDonationPage(db, seen);
	} catch (e) {
		console.error('resetting the Donation page failed:', e);
		return refuse(500, FAILED);
	}
	switch (outcome.kind) {
		case 'reset':
			return { reset: true as const };
		case 'nothing':
			return refuse(422, NOTHING_TO_RESET);
		case 'stale':
			return refuse(409, STALE);
		case 'gone':
			return refuse(404, gone);
	}
}
