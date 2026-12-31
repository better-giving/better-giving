// any signed-in member may review, decline, unblock or end. only the deployer decides whether
// supporters may start campaigns or send changes.

import { desc, eq, and } from 'drizzle-orm';
import { supporterBlock, supporterReview } from '../db/schema';
import { staffBatch } from './review-views';
import {
	waitingSql,
	QUEUE_LIMIT,
	decideReviews,
	turnOffFundraisers,
	unblockSupporter,
	type Review
} from './review';
import { sendDecisions } from './review-mail';
import { setSupporterFundraisersEnabled } from '../org/queries';
import { SUPPORTER_SETTING_INPUT, SUPPORTER_SETTING_FORM_ID } from '../../supporters/input';
import { submittedForm } from '../conform';
import { href } from 'react-router';
import { APP_NAME } from '$lib/app-name';
import { STAFF_USER_ID } from '$lib/server/auth';
import { invalid, type ParsedForm, parseForm } from '$lib/server/conform';
import { loadFailed } from '$lib/server/db/load-failure';
import { unsentBecause } from '$lib/server/email/alert';
import { createEmailProvider } from '$lib/server/email/factory';
import { sendSupporterCampaignEndedEmail } from '$lib/server/email/supporter-campaign-ended';
import { readOrgProfile, supporterFundraisersEnabled } from '$lib/server/org/queries';
import {
	endFundraiserByStaff,
	readEndNotice,
	type StaffEndResult
} from '$lib/server/supporters/admin';
import { supporterLinkOrigin } from '$lib/server/supporters/area';
import {
	readSupporterPageStatuses,
	SUPPORTER_PAGE_FILTERS
} from '$lib/server/supporters/page-filters';
import type { Db } from '$lib/server/db/client';
import { isFiltered } from '$lib/table-filters';
import { defineForm } from '$lib/forms/definition';
import {
	END_SCHEMA,
	APPROVE_SCHEMA,
	DECLINE_SCHEMA,
	BULK_SCHEMA,
	UNBLOCK_SCHEMA,
	PAGE_ID_FIELD,
	SUPPORTER_PAGES_FORMS
} from '$lib/supporters/pages-forms';

const SETTING = defineForm({ id: SUPPORTER_SETTING_FORM_ID, schema: SUPPORTER_SETTING_INPUT });
const BULK = defineForm({ id: SUPPORTER_PAGES_FORMS.bulk, schema: BULK_SCHEMA });
const UNBLOCK = defineForm({ id: SUPPORTER_PAGES_FORMS.unblock, schema: UNBLOCK_SCHEMA });
const APPROVE = defineForm({ id: SUPPORTER_PAGES_FORMS.approve, schema: APPROVE_SCHEMA });
const DECLINE = defineForm({ id: SUPPORTER_PAGES_FORMS.decline, schema: DECLINE_SCHEMA });
const END = defineForm({ id: SUPPORTER_PAGES_FORMS.end, schema: END_SCHEMA });

const NOT_LISTED =
	'That campaign is no longer on this list. Reload the page to see the ones that are.';
const NOT_LIVE = 'Choose a live campaign to end.';
const ALREADY_ENDED = 'This campaign had already ended, so no email was sent this time.';
const PRESS_FAILED = {
	end: 'Couldn’t end this campaign. Try again.'
} as const;

/**
 * the tab's read: whether supporters may start one, and the first batch of supporter campaigns
 * sent for approval or published, narrowed by the column filters `search` names.
 */
export async function readSupporterTab(db: Db, staffId: string, search: URLSearchParams) {
	try {
		const [enabled, pages, waiting, blocks] = await Promise.all([
			supporterFundraisersEnabled(db),
			staffBatch(db, null, readSupporterPageStatuses(search)),
			db.select({ id: supporterReview.id }).from(supporterReview).where(waitingSql(db, new Date())),
			db.select().from(supporterBlock).orderBy(desc(supporterBlock.blockedAt))
		]);
		return {
			enabled,
			mayManage: staffId === STAFF_USER_ID,
			pages: pages.pages,
			waitingIds: waiting.map((r) => r.id),
			queueLimit: QUEUE_LIMIT,
			blocked: blocks.map(({ email, blockedAt }) => ({
				email,
				blockedAt: blockedAt.toISOString()
			})),
			total: pages.total,
			// Load more asks ../../../routes/_app.admin.campaigns.supporter-pages.more.ts for the batch
			// after this, under the same filter keys.
			next: pages.next,
			// the column filters, which the screen reads its selections against in the address.
			filters: SUPPORTER_PAGE_FILTERS,
			// whether any of them narrowed the rows, so an empty list says which emptiness this is.
			filtered: isFiltered(search, SUPPORTER_PAGE_FILTERS)
		};
	} catch (e) {
		console.error('listing supporter campaigns failed:', e);
		loadFailed('The supporter campaigns list');
	}
}

export type WriteSupporterFormDeps = {
	readonly env: Env;
	readonly defer: (work: Promise<unknown>) => void;
};

const stale = 'This request has changed. Refresh the page to see the current version.';
const QUEUE_CHANGED = 'The waiting requests have changed. Refresh the page to see them.';
const SETTING_CHANGED =
	'The setting or the waiting requests have changed. Refresh the page to see them.';
const NOT_BLOCKED =
	'This address is already unblocked. Refresh the page to see who is still blocked.';

export async function writeSupporterForm(
	db: Db,
	body: FormData,
	staffId: string,
	deps: WriteSupporterFormDeps,
	pageId?: string
) {
	const now = new Date();
	function notify(reviews: Review[]) {
		if (reviews.length) deps.defer(sendDecisions(db, deps.env, reviews));
	}
	const submitted = submittedForm(
		body,
		pageId ? [APPROVE.id, DECLINE.id, END.id] : [SETTING.id, BULK.id, UNBLOCK.id]
	);
	const form =
		submitted === APPROVE.id
			? APPROVE
			: submitted === DECLINE.id
				? DECLINE
				: submitted === END.id
					? END
					: submitted === BULK.id
						? BULK
						: submitted === UNBLOCK.id
							? UNBLOCK
							: SETTING;
	try {
		if (submitted === END.id) {
			if (body.get(PAGE_ID_FIELD) !== pageId)
				return invalid(400, { id: END.id, result: { initialValue: {}, error: { '': [stale] } } });
			return await endPress(db, body, parseForm(body, END), deps);
		}
		if (submitted === SETTING.id) {
			if (staffId !== STAFF_USER_ID)
				return invalid(404, {
					id: SETTING.id,
					result: { initialValue: {}, error: { '': [NOT_LISTED] } }
				});
			const result = parseForm(body, SETTING);
			if (!result.ok) return invalid(400, result.reject());
			const { enabled, decline, message, ids } = result.value;
			if (enabled) await setSupporterFundraisersEnabled(db, true);
			else {
				const reviews = await turnOffFundraisers(
					db,
					staffId,
					decline ? { ids: ids.split(',').filter(Boolean), message } : null,
					now
				);
				if (!reviews) return invalid(409, result.reject({ formErrors: [SETTING_CHANGED] }));
				notify(reviews);
			}
			return { landed: 'updated' };
		}
		if (submitted === UNBLOCK.id) {
			const result = parseForm(body, UNBLOCK);
			if (!result.ok) return invalid(400, result.reject());
			if (!(await unblockSupporter(db, result.value.email)))
				return invalid(409, result.reject({ formErrors: [NOT_BLOCKED] }));
			return { landed: 'unblocked' };
		}
		const result =
			submitted === BULK.id
				? parseForm(body, BULK)
				: submitted === APPROVE.id
					? parseForm(body, APPROVE)
					: parseForm(body, DECLINE);
		if (!result.ok) return invalid(400, result.reject());
		const value = result.value;
		const ids = 'ids' in value ? value.ids.split(',') : [value.review_id];
		if (
			pageId &&
			!(await db.$count(
				supporterReview,
				and(eq(supporterReview.pageId, pageId), eq(supporterReview.id, ids[0] ?? ''))
			))
		)
			return invalid(409, result.reject({ formErrors: [stale] }));
		const reviews = await decideReviews(
			db,
			ids,
			staffId,
			'message' in value
				? {
						kind: 'decline',
						message: value.message,
						block: 'block' in value && value.block === true
					}
				: { kind: 'approve' },
			now
		);
		if (!reviews.length)
			return invalid(
				409,
				result.reject({ formErrors: [submitted === BULK.id ? QUEUE_CHANGED : stale] })
			);
		notify(reviews);
		return { landed: submitted === APPROVE.id ? 'approved' : 'declined' };
	} catch (e) {
		if (e instanceof Response) throw e;
		console.error('supporter campaign decision failed:', e);
		return invalid(500, {
			id: form.id,
			result: { initialValue: {}, error: { '': ['Couldn’t save this decision. Try again.'] } }
		});
	}
}
function postedPageId(body: FormData): { readonly pageId: string } | undefined {
	const raw = body.get(PAGE_ID_FIELD);
	return typeof raw === 'string' && raw !== '' ? { pageId: raw } : undefined;
}

async function endPress(
	db: Db,
	body: FormData,
	submission: ParsedForm<{ readonly [PAGE_ID_FIELD]: string; readonly message: string | null }>,
	deps: WriteSupporterFormDeps
) {
	if (!submission.ok) return invalid(400, submission.reject(), postedPageId(body));
	const pageId = submission.value[PAGE_ID_FIELD];
	let result: StaffEndResult;
	try {
		result = await endFundraiserByStaff(db, pageId, new Date());
	} catch (e) {
		console.error(`end on supporter campaign ${pageId} failed:`, e);
		return invalid(500, submission.reject({ formErrors: [PRESS_FAILED.end] }), { pageId });
	}
	if (result.kind === 'not_found') {
		return invalid(404, submission.reject({ formErrors: [NOT_LISTED] }), { pageId });
	}
	if (result.kind === 'not_live') {
		return invalid(400, submission.reject({ formErrors: [NOT_LIVE] }), { pageId });
	}
	if (result.kind === 'already_ended') {
		return invalid(409, submission.reject({ formErrors: [ALREADY_ENDED] }), { pageId });
	}
	deps.defer(sendEndNotice(db, deps.env, pageId, result, submission.value.message));
	return {
		landed: 'ended' as const,
		pageId,
		endedAt: result.endedAt.toISOString(),
		endedOn: result.endedOn
	};
}

async function sendEndNotice(
	db: Db,
	env: Env,
	pageId: string,
	result: Extract<StaffEndResult, { kind: 'ended' }>,
	message: string | null
) {
	try {
		let pageUrl: string | null = null;
		if (!result.hidden) {
			const pinned = supporterLinkOrigin(env);
			if (pinned.ok) pageUrl = `${pinned.origin}${href('/f/:slug', { slug: result.slug })}`;
			else console.error('supporter campaign ended email link omitted:', pinned.why);
		}
		const [profile, notice] = await Promise.all([
			readOrgProfile(db),
			readEndNotice(db, pageId, result.supporterId)
		]);
		const sent = await sendSupporterCampaignEndedEmail(
			{ email: createEmailProvider(env) },
			{
				to: notice.email,
				orgName: profile?.legalName ?? APP_NAME,
				campaignTitle: result.title,
				endedAt: result.endedAt,
				timeZone: result.endsZone,
				message,
				raisedMinor: notice.raisedMinor,
				donors: notice.donors,
				currency: result.currency,
				pageUrl
			}
		);
		if (!sent.ok) {
			console.error('supporter campaign end email error:', unsentBecause(sent));
		}
	} catch (e) {
		console.error(`sending ended email for supporter campaign ${pageId} failed:`, e);
	}
}
