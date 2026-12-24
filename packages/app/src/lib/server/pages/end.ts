import { z } from 'zod';
import { defineForm, type RejectionStatus } from '../../forms/definition';
import { isTimeZone } from '../../page/end-date';
import { hasEnded } from '../../page/ended';
import { DELETE_FORM_ID, END_FORM_ID, END_ZONE } from '../../page/publish-form';
import { invalid, parseForm, submittedForm, submittedVersion } from '../conform';
import type { Db } from '../db/client';
import { editPage, type PageVersion, STALE } from './page-writer';
import { deleteNeverPublishedCampaign, readPage } from './queries';

// End campaign and Delete campaign, the two presses that finish a campaign, answered for its
// editor. End is for one that has been published and has not ended: it sets the page's end to now,
// which is all an ended campaign is ($lib/page/ended.ts), so a later or cleared end date opens it
// again. Delete is only ever of a campaign nobody was shown (`deleteNeverPublishedCampaign` in
// ./queries.ts argues why).

const CAMPAIGN_END = defineForm({
	id: END_FORM_ID,
	schema: z.object({ [END_ZONE]: z.string().optional() })
});
const CAMPAIGN_DELETE = defineForm({ id: DELETE_FORM_ID, schema: z.object({}) });

const NOT_ENDABLE =
	'Nothing was ended: this campaign has ended already, or was never published. A campaign that was never published can be deleted instead.';
const NOT_DELETABLE =
	'Nothing was deleted: this campaign has been published, and gifts may point at it. End it instead.';

/** what End did; `not_endable` is a campaign never published, or ended already. */
export type EndOutcome = 'ended' | 'not_endable' | 'stale' | 'gone';

/**
 * the campaign `id` ended at `now`, while it is still `version`. `zone` is the time zone the day it
 * ended on is read in: the presser's, or the one its end date was chosen in.
 */
export async function endCampaign(
	db: Db,
	id: string,
	version: PageVersion,
	now: number,
	zone?: string
): Promise<EndOutcome> {
	const written = await editPage(db, { type: 'campaign', id }, version, (content, row) =>
		row.firstPublishedAt === null || hasEnded(row, now)
			? { ok: false, path: [], message: NOT_ENDABLE }
			: {
					ok: true,
					content: {
						...content,
						endsAt: now,
						endsZone: zone !== undefined && isTimeZone(zone) ? zone : (content.endsZone ?? 'UTC')
					}
				}
	);
	switch (written.kind) {
		case 'written':
			return 'ended';
		case 'refused':
			return 'not_endable';
		default:
			return written.kind;
	}
}

/**
 * the answer to End or Delete on the campaign `pageId`: which of the two landed, or the press's own
 * refusal. `gone` is what a press naming no campaign, the Donation page's id among them, is told.
 */
export async function answerFinishPress(db: Db, pageId: string, body: FormData, gone: string) {
	const seen = submittedVersion(body);
	if (submittedForm(body, [END_FORM_ID, DELETE_FORM_ID]) === END_FORM_ID) {
		const submission = parseForm(body, CAMPAIGN_END);
		if (!submission.ok) return invalid(400, submission.reject());
		const refuse = (status: RejectionStatus, text: string) =>
			invalid(status, submission.reject({ formErrors: [text] }));
		try {
			switch (await endCampaign(db, pageId, seen, Date.now(), submission.value[END_ZONE])) {
				case 'ended':
					return { finished: END_FORM_ID };
				case 'not_endable':
					return refuse(409, NOT_ENDABLE);
				case 'stale':
					return refuse(409, STALE);
				case 'gone':
					return refuse(404, gone);
			}
		} catch (e) {
			console.error(`ending campaign ${pageId} failed:`, e);
			return refuse(500, 'Ending this campaign failed and nothing was changed. Try again.');
		}
	}
	const submission = parseForm(body, CAMPAIGN_DELETE);
	if (!submission.ok) return invalid(400, submission.reject());
	const refuse = (status: RejectionStatus, text: string) =>
		invalid(status, submission.reject({ formErrors: [text] }));
	try {
		// the row is read to say why a delete is refused; the write carries the version itself.
		const row = await readPage(db, pageId);
		if (row === null || row.type !== 'campaign') return refuse(404, gone);
		if (row.updatedAt.getTime() !== seen.getTime()) return refuse(409, STALE);
		if (row.firstPublishedAt !== null) return refuse(409, NOT_DELETABLE);
		if (!(await deleteNeverPublishedCampaign(db, pageId, seen))) return refuse(409, STALE);
	} catch (e) {
		console.error(`deleting campaign ${pageId} failed:`, e);
		return refuse(500, 'Deleting this campaign failed and nothing was changed. Try again.');
	}
	return { finished: DELETE_FORM_ID };
}
