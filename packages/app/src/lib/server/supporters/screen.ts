import { APP_NAME } from '$lib/app-name';
import { STAFF_USER_ID } from '$lib/server/auth';
import { invalid, type ParsedForm, parseForm } from '$lib/server/conform';
import { loadFailed } from '$lib/server/db/load-failure';
import {
	readOrgProfile,
	setSupporterFundraisersEnabled,
	supporterFundraisersEnabled
} from '$lib/server/org/queries';
import {
	hideFundraiser,
	listAllFundraisers,
	listedRow,
	showFundraiser
} from '$lib/server/supporters/admin';
import {
	readSupporterPageStatuses,
	SUPPORTER_PAGE_FILTERS
} from '$lib/server/supporters/page-filters';
import type { Db } from '$lib/server/db/client';
import { isFiltered } from '$lib/admin/table-filters';
import { defineForm } from '$lib/forms/definition';
import {
	HIDE_SCHEMA,
	PAGE_ID_FIELD,
	SETTING_SCHEMA,
	SHOW_SCHEMA,
	SUPPORTER_PAGES_FORMS
} from '$lib/supporters/pages-forms';

// the Supporter pages tab of the Campaigns screen (../../../routes/_app.admin.campaigns._index.tsx):
// the read its loader makes when `?tab=supporters` asks for it, and the writes its action hands
// the three forms of `SUPPORTER_PAGES_FORMS` to. what is listed and what a press writes are
// ./admin.ts's and ../org/queries.ts's; the tab is drawn by $lib/admin/supporter-pages/.
//
// staff and members may both hide and show — moderation of what the public sees, as Public
// messages is (../../../routes/_app.admin.donations.messages.tsx) — and the setting is the
// deployer's alone (AGENTS.md → Boundaries): a member is drawn it unchangeable, and a member's
// save is refused here.

const SETTING = defineForm({ id: SUPPORTER_PAGES_FORMS.saveSetting, schema: SETTING_SCHEMA });
const HIDE = defineForm({ id: SUPPORTER_PAGES_FORMS.hide, schema: HIDE_SCHEMA });
const SHOW = defineForm({ id: SUPPORTER_PAGES_FORMS.show, schema: SHOW_SCHEMA });

const NOT_YOURS = 'Only whoever runs this server can change this.';
const NO_PROFILE = 'Save the organisation details first, then switch fundraisers off.';
const SETTING_FAILED = 'Couldn’t save the setting. Try again.';
const NOT_LISTED = 'That page is no longer on this list. Reload to see the pages as they are now.';
const PRESS_FAILED = {
	hide: 'Couldn’t hide this page. Try again.',
	show: 'Couldn’t show this page again. Try again.'
} as const;

/**
 * the tab's read: the setting, and the first batch of every supporter's page, narrowed by the
 * column filters `search` names.
 */
export async function readSupporterTab(db: Db, staffId: string, search: URLSearchParams) {
	try {
		const [profile, enabled, pages] = await Promise.all([
			readOrgProfile(db),
			supporterFundraisersEnabled(db),
			listAllFundraisers(db, null, readSupporterPageStatuses(search))
		]);
		return {
			orgName: profile?.legalName ?? APP_NAME,
			setting: { enabled, mayChange: staffId === STAFF_USER_ID },
			pages: pages.pages.map(listedRow),
			total: pages.total,
			// Show more asks ../../../routes/_app.admin.campaigns.supporter-pages.more.ts for the batch
			// after this, under the same filter keys.
			next: pages.next,
			// the column filters, which the screen reads its selections against in the address.
			filters: SUPPORTER_PAGE_FILTERS,
			// whether any of them narrowed the rows, so an empty list says which emptiness this is.
			filtered: isFiltered(search, SUPPORTER_PAGE_FILTERS)
		};
	} catch (e) {
		console.error('listing supporter pages failed:', e);
		loadFailed('The supporter pages list');
	}
}

/** the write one of the tab's forms asks for, `form` being the id its body named. */
export async function writeSupporterForm(
	db: Db,
	staffId: string,
	body: FormData,
	form: (typeof SUPPORTER_PAGES_FORMS)[keyof typeof SUPPORTER_PAGES_FORMS]
) {
	switch (form) {
		case SUPPORTER_PAGES_FORMS.saveSetting: {
			const submission = parseForm(body, SETTING);
			if (!submission.ok) return invalid(400, submission.reject());
			if (staffId !== STAFF_USER_ID) {
				return invalid(404, submission.reject({ formErrors: [NOT_YOURS] }));
			}
			try {
				const saved = await setSupporterFundraisersEnabled(db, submission.value.enabled);
				if (saved === 'no-profile') {
					return invalid(409, submission.reject({ formErrors: [NO_PROFILE] }));
				}
			} catch (e) {
				console.error('saving the supporter fundraisers setting failed:', e);
				return invalid(500, submission.reject({ formErrors: [SETTING_FAILED] }));
			}
			return { saved: 'setting' as const };
		}
		case SUPPORTER_PAGES_FORMS.hide:
			return rowPress('hide', parseForm(body, HIDE), (pageId, value) =>
				hideFundraiser(db, pageId, value.note ?? null, new Date())
			);
		case SUPPORTER_PAGES_FORMS.show:
			return rowPress('show', parseForm(body, SHOW), (pageId) => showFundraiser(db, pageId));
	}
}

async function rowPress<V extends { readonly [PAGE_ID_FIELD]: string }>(
	pressed: 'hide' | 'show',
	submission: ParsedForm<V>,
	write: (pageId: string, value: V) => Promise<string>
) {
	if (!submission.ok) return invalid(400, submission.reject());
	const pageId = submission.value[PAGE_ID_FIELD];
	try {
		if ((await write(pageId, submission.value)) === 'not_found') {
			return invalid(404, submission.reject({ formErrors: [NOT_LISTED] }), { pageId });
		}
	} catch (e) {
		console.error(`${pressed} on supporter page ${pageId} failed:`, e);
		return invalid(500, submission.reject({ formErrors: [PRESS_FAILED[pressed]] }), { pageId });
	}
	return { landed: pressed === 'hide' ? ('hidden' as const) : ('shown' as const), pageId };
}
