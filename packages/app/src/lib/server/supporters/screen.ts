import { href } from 'react-router';
import { APP_NAME } from '$lib/app-name';
import { STAFF_USER_ID } from '$lib/server/auth';
import { invalid, type ParsedForm, parseForm } from '$lib/server/conform';
import { loadFailed } from '$lib/server/db/load-failure';
import { createEmailProvider } from '$lib/server/email/factory';
import { sendSupporterCampaignEndedEmail } from '$lib/server/email/supporter-campaign-ended';
import { readOrgProfile, supporterFundraisersEnabled } from '$lib/server/org/queries';
import {
	endFundraiserByStaff,
	hideFundraiser,
	listAllFundraisers,
	listedRow,
	readEndNotice,
	type StaffEndResult,
	showFundraiser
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
	HIDE_SCHEMA,
	PAGE_ID_FIELD,
	SHOW_SCHEMA,
	SUPPORTER_PAGES_FORMS
} from '$lib/supporters/pages-forms';

// the Supporter campaigns tab of the Campaigns screen (../../../routes/_app.admin.campaigns._index.tsx):
// the read its loader makes when `?tab=supporters` asks for it, and the writes its action hands
// the three forms of `SUPPORTER_PAGES_FORMS` to. what is listed and what a press writes are
// ./admin.ts's; the tab is drawn by $lib/admin/supporter-pages/.
//
// any signed-in member may hide, show or end: moderation of what the public sees, as Public
// messages is (../../../routes/_app.admin.donations.messages.tsx). only the deployer decides
// whether supporters may start new campaigns.

const HIDE = defineForm({ id: SUPPORTER_PAGES_FORMS.hide, schema: HIDE_SCHEMA });
const SHOW = defineForm({ id: SUPPORTER_PAGES_FORMS.show, schema: SHOW_SCHEMA });
const END = defineForm({ id: SUPPORTER_PAGES_FORMS.end, schema: END_SCHEMA });

const NOT_LISTED =
	'That campaign is no longer on this list. Reload the page to see the ones that are.';
const NOT_LIVE = 'Only a live campaign can be ended.';
const PRESS_FAILED = {
	hide: 'Couldn’t hide this campaign. Try again.',
	show: 'Couldn’t show this campaign again. Try again.',
	end: 'Couldn’t end this campaign. Try again.'
} as const;

/**
 * the tab's read: whether supporters may start one, and the first batch of every supporter's page, narrowed by the
 * column filters `search` names.
 */
export async function readSupporterTab(db: Db, staffId: string, search: URLSearchParams) {
	try {
		const [enabled, pages] = await Promise.all([
			supporterFundraisersEnabled(db),
			listAllFundraisers(db, null, readSupporterPageStatuses(search))
		]);
		return {
			enabled,
			mayManage: staffId === STAFF_USER_ID,
			pages: pages.pages.map(listedRow),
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

/** the write one of the tab's forms asks for, `form` being the id its body named. */
export async function writeSupporterForm(
	db: Db,
	body: FormData,
	form: (typeof SUPPORTER_PAGES_FORMS)[keyof typeof SUPPORTER_PAGES_FORMS],
	deps: WriteSupporterFormDeps
) {
	switch (form) {
		case SUPPORTER_PAGES_FORMS.hide:
			return rowPress('hide', body, parseForm(body, HIDE), (pageId, value) =>
				hideFundraiser(db, pageId, value.note ?? null, new Date())
			);
		case SUPPORTER_PAGES_FORMS.show:
			return rowPress('show', body, parseForm(body, SHOW), (pageId) => showFundraiser(db, pageId));
		case SUPPORTER_PAGES_FORMS.end:
			return endPress(db, body, parseForm(body, END), deps);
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
	if (result.kind === 'ended') {
		deps.defer(sendEndNotice(db, deps.env, pageId, result, submission.value.message));
	}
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
			console.error(
				'a supporter campaign ended email could not be sent:',
				sent.reason,
				sent.detail
			);
		}
	} catch (e) {
		console.error(`sending ended email for supporter campaign ${pageId} failed:`, e);
	}
}

async function rowPress<V extends { readonly [PAGE_ID_FIELD]: string }>(
	pressed: 'hide' | 'show',
	body: FormData,
	submission: ParsedForm<V>,
	write: (pageId: string, value: V) => Promise<string>
) {
	if (!submission.ok) return invalid(400, submission.reject(), postedPageId(body));
	const pageId = submission.value[PAGE_ID_FIELD];
	try {
		if ((await write(pageId, submission.value)) === 'not_found') {
			return invalid(404, submission.reject({ formErrors: [NOT_LISTED] }), { pageId });
		}
	} catch (e) {
		console.error(`${pressed} on supporter campaign ${pageId} failed:`, e);
		return invalid(500, submission.reject({ formErrors: [PRESS_FAILED[pressed]] }), { pageId });
	}
	return { landed: pressed === 'hide' ? ('hidden' as const) : ('shown' as const), pageId };
}
