import { and, eq, exists, sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineForm, type RejectionStatus } from '../../forms/definition';
import { PUBLISHED, PUBLISHED_FORM_ID } from '../../page/publish-form';
import { freeSlug } from '../../page/slug';
import { invalid, parseForm, submittedVersion } from '../conform';
import type { Db } from '../db/client';
import { form, page } from '../db/schema';
import { campaignName, type PageVersion, STALE } from './page-writer';
import { heldAddresses, readTarget } from './queries';

// the Published switch of a campaign: whether donors can open its page, one stored fact set to the
// value the press posts, whatever the page holds — every save passed the page rule already
// (./page-writer.ts). the Home page is always published and has no switch.
//
// the campaign's settings row goes live and back with it, in the one `batch()` guarded on the
// version the editor was drawn at: a gift is taken against that row alone (../donations/quote.ts),
// so a gift and the page's address open and close together. a campaign holding the wanted value
// already is answered as set whatever version was drawn, since the press asks for nothing.

/** what the switch did; `set` where the campaign now holds the wanted value. */
export type PublishedOutcome = 'set' | 'stale' | 'gone';

/** the campaign `id` published or not, while it is still `version`. */
export async function setPublished(
	db: Db,
	id: string,
	version: PageVersion,
	wanted: boolean
): Promise<PublishedOutcome> {
	const row = await readTarget(db, { type: 'campaign', id });
	if (row === null) return 'gone';
	if (row.published === wanted) return 'set';
	const at = version === 'current' ? row.updatedAt : version;
	const drawn = and(eq(page.id, id), eq(page.updatedAt, at), eq(page.published, !wanted));
	// an ended campaign may have given its address to another one. publishing still needs a link.
	const address =
		wanted && row.slug === null
			? { slug: freeSlug(campaignName(row), await heldAddresses(db)) }
			: {};
	const [, set] = await db.batch([
		db
			.update(form)
			.set({ status: wanted ? 'live' : 'draft' })
			.where(
				and(eq(form.id, row.formId), exists(db.select({ id: page.id }).from(page).where(drawn)))
			),
		db
			.update(page)
			.set({
				...address,
				published: wanted,
				...(wanted
					? { firstPublishedAt: sql`coalesce(${page.firstPublishedAt}, ${Date.now()})` }
					: {})
			})
			.where(drawn)
			.returning({ id: page.id })
	]);
	return set.length === 1 ? 'set' : 'stale';
}

const SWITCH = defineForm({
	id: PUBLISHED_FORM_ID,
	schema: z.object({ [PUBLISHED]: z.enum(['on', 'off'], 'choose on or off') })
});

/** the switch's press, answered at the switch. `gone` is what a press on no campaign is told. */
export async function answerPublishedPress(db: Db, id: string, body: FormData, gone: string) {
	const submission = parseForm(body, SWITCH);
	if (!submission.ok) return invalid(400, submission.reject());
	const wanted = submission.value[PUBLISHED] === 'on';
	const refuse = (status: RejectionStatus, text: string) =>
		invalid(status, submission.reject({ formErrors: [text] }));
	let outcome: PublishedOutcome;
	try {
		outcome = await setPublished(db, id, submittedVersion(body), wanted);
	} catch (e) {
		console.error(`${wanted ? 'publishing' : 'unpublishing'} campaign ${id} failed:`, e);
		return refuse(
			500,
			`${wanted ? 'Publishing' : 'Unpublishing'} failed and nothing was changed. Try again.`
		);
	}
	switch (outcome) {
		case 'set':
			return { published: wanted };
		case 'stale':
			return refuse(409, STALE);
		case 'gone':
			return refuse(404, gone);
	}
}
