import { z } from 'zod';
import { defineForm, type RejectionStatus } from '../../forms/definition';
import { stateAt } from '../../page/ended';
import { DELETE_FORM_ID, END_FORM_ID } from '../../page/publish-form';
import { invalid, parseForm, submittedForm, submittedVersion } from '../conform';
import type { Db } from '../db/client';
import type { Page } from '../db/schema';
import { STALE } from './publish';
import { deleteNeverPublishedCampaign, endCampaign, readPage } from './queries';

// End campaign and Delete campaign, the two presses that finish a campaign, answered for its
// editor. End is for one live or unpublished and keeps the published page and the draft; Delete is
// only ever of a campaign nobody was shown (`deleteNeverPublishedCampaign` in ./queries.ts argues
// why). a live campaign past its published end date has ended already ($lib/page/ended.ts).
//
// the row is read to say why a press is refused, and the write carries the version itself, so a
// campaign changed between the read and the write is refused too.

const NO_BOXES = z.object({});
const CAMPAIGN_END = defineForm({ id: END_FORM_ID, schema: NO_BOXES });
const CAMPAIGN_DELETE = defineForm({ id: DELETE_FORM_ID, schema: NO_BOXES });

type FinishPress = typeof END_FORM_ID | typeof DELETE_FORM_ID;

/** what each press acts on, what it writes, and what it says where it does neither. */
const PRESSES = {
	[END_FORM_ID]: {
		states: ['live', 'unpublished'],
		write: endCampaign,
		wrongState:
			'Nothing was ended: this campaign has ended already, or was never published. A campaign that was never published can be deleted instead.',
		failed: 'Ending this campaign failed and nothing was changed. Try again.'
	},
	[DELETE_FORM_ID]: {
		states: ['never_published'],
		write: deleteNeverPublishedCampaign,
		wrongState:
			'Nothing was deleted: this campaign has been published, and gifts may point at it. End it instead.',
		failed: 'Deleting this campaign failed and nothing was changed. Try again.'
	}
} as const satisfies Record<
	FinishPress,
	{ readonly states: readonly Page['state'][]; [rule: string]: unknown }
>;

/**
 * the answer to End or Delete on the campaign `pageId`: which of the two landed, or the press's own
 * refusal. `gone` is what a press naming no campaign, the Donation page's id among them, is told.
 */
export async function answerFinishPress(db: Db, pageId: string, body: FormData, gone: string) {
	const pressed = submittedForm(body, [END_FORM_ID, DELETE_FORM_ID]);
	const { states, write, wrongState, failed } = PRESSES[pressed];
	const submission =
		pressed === END_FORM_ID ? parseForm(body, CAMPAIGN_END) : parseForm(body, CAMPAIGN_DELETE);
	if (!submission.ok) return invalid(400, submission.reject());
	const seen = submittedVersion(body);
	const refuse = (status: RejectionStatus, text: string) =>
		invalid(status, submission.reject({ formErrors: [text] }));
	try {
		const row = await readPage(db, pageId);
		if (row === null || row.type !== 'campaign') return refuse(404, gone);
		if (row.updatedAt.getTime() !== seen.getTime()) return refuse(409, STALE);
		const state = stateAt(row, Date.now());
		if (!states.some((one) => one === state)) return refuse(409, wrongState);
		if (!(await write(db, pageId, seen))) return refuse(409, STALE);
	} catch (e) {
		console.error(`${pressed} on campaign ${pageId} failed:`, e);
		return refuse(500, failed);
	}
	return { finished: pressed };
}
