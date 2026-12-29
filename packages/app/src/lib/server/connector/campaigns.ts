import { readAmount } from '../../forms/amounts';
import { HEADING_MAX, type Page as PageDocument } from '../../page/catalog';
import { campaignShape, type Layout } from '../../page/shape';
import type { PageState, PageType } from '../../page/keys';
import { endDayOf, endOfDay, isTimeZone } from '../../page/end-date';
import { stateAt } from '../../page/ended';
import { placedImageIds } from '../../page/image-src';
import { majorText } from '../../forms/amounts';
import type { Db } from '../db/client';
import type { Page as PageRow } from '../db/schema';
import { firstMissingImage } from '../images/queries';
import { createCampaign, readCampaigns } from '../pages/campaign';
import { readContent } from '../pages/document';
import { endCampaign } from '../pages/end';
import { campaignRaised, smartGoal } from '../pages/goal';
import { editPage, type PageCommand, type PageWritten } from '../pages/page-writer';
import { setPublished } from '../pages/published';
import { readPage } from '../pages/queries';

// the campaign actions of `/connector/v1`, in the contract's terms: a campaign is `draft`,
// `published` or `ended`, money is a decimal string with its currency, a day is `YYYY-MM-DD`. a
// chat edits a campaign's content — its title, story, photos, tiers and questions — and never how
// it is laid out: the page picks its layout from what the content holds ($lib/page/shape.ts), and
// `campaigns.get` says which it picked. every edit goes through `editPage` (../pages/page-writer.ts),
// the writer the dashboard's own saves use, so a page the connector edits meets the same page rule a
// hand edit does, and donors see it at once where the campaign is published. publishing and End are
// the dashboard's own (`setPublished` in ../pages/published.ts, `endCampaign` in ../pages/end.ts),
// guarded on the row as read just before.

export type CampaignStatus = 'draft' | 'published' | 'ended';

type Money = { readonly amount: string; readonly currency: string };

/** a campaign as `campaigns.list` answers it. */
export type CampaignSummary = {
	readonly id: string;
	readonly title: string;
	readonly status: CampaignStatus;
	readonly slug: string | null;
	readonly public_url: string | null;
	readonly goal: Money | null;
	readonly end_date: string | null;
	readonly updated_at: string;
};

const CURRENCY = 'USD';

const money = (minor: number | null | undefined): Money | null =>
	minor === null || minor === undefined
		? null
		: { amount: majorText(minor, CURRENCY), currency: CURRENCY };

/**
 * a page state as `v1` names it. a campaign that is not published reads `draft`, whether it ever
 * was: it takes no gift and answers at no address until it is, and keeps its slug.
 */
export function statusOf(state: PageState): CampaignStatus {
	return state === 'live' ? 'published' : state === 'ended' ? 'ended' : 'draft';
}

const publicUrl = (origin: string, slug: string | null, status: CampaignStatus) =>
	slug === null || status === 'draft' ? null : `${origin}/${slug}`;

/** every campaign, newest first, narrowed to `status` where one is asked for. */
export async function listCampaigns(
	db: Db,
	origin: string,
	now: Date,
	status: CampaignStatus | null
): Promise<CampaignSummary[]> {
	const listed = await readCampaigns(db, now.getTime());
	return listed
		.map((row): CampaignSummary => {
			const state = statusOf(row.state);
			return {
				id: row.id,
				title: row.name,
				status: state,
				slug: row.slug,
				public_url: publicUrl(origin, row.slug, state),
				goal: money(row.goalMinor),
				end_date: row.end?.day ?? null,
				updated_at: row.updatedAt.toISOString()
			};
		})
		.filter((row) => status === null || row.status === status);
}

/** a page's content as the connector reads and writes it: the document's own keys, by these names. */
export const CONTENT_KEYS = ['heading', 'lede', 'story', 'hero', 'photos', 'tiers', 'faq'] as const;
export type ContentKey = (typeof CONTENT_KEYS)[number];
export type Content = Pick<PageDocument, ContentKey>;

/** the content keys a page of `type` holds: a campaign every one, the donation page its heading. */
export const CONTENT_KEYS_OF: Record<PageType, readonly ContentKey[]> = {
	campaign: CONTENT_KEYS,
	donation_page: ['heading']
};

/** a campaign as `campaigns.get` answers it: the summary, with its content and settings. */
export type CampaignDetail = CampaignSummary & {
	readonly sharing: { readonly message: string | null };
	readonly time_zone: string | null;
	/** the layout the content draws in, which no edit picks. */
	readonly layout: Layout;
	readonly content: Content;
};

/** the content keys `page` holds, by their names. */
export function contentOf(page: PageDocument, type: PageType): Content {
	return Object.fromEntries(
		CONTENT_KEYS_OF[type].flatMap((key) => (page[key] === undefined ? [] : [[key, page[key]]]))
	) as Content;
}

/** the campaign `id`, or `null` where there is none or it is no campaign. */
export async function readCampaign(
	db: Db,
	origin: string,
	now: Date,
	id: string
): Promise<CampaignDetail | null> {
	const row = await readPage(db, id);
	if (row === null || row.type !== 'campaign') return null;
	return detailOf(db, row, origin, now);
}

async function detailOf(
	db: Db,
	row: PageRow,
	origin: string,
	now: Date
): Promise<CampaignDetail | null> {
	const read = readContent(row);
	if (!read.ok) return null;
	const page = read.page;
	const state = statusOf(stateAt(row, now.getTime()));
	const goalMinor = page.goalSmart
		? smartGoal((await campaignRaised(db, row.formId)).raisedMinor)
		: page.goalMinor;
	return {
		id: row.id,
		title: row.name ?? '',
		status: state,
		slug: row.slug,
		public_url: publicUrl(origin, row.slug, state),
		goal: money(goalMinor),
		end_date: endDayOf(page),
		updated_at: row.updatedAt.toISOString(),
		sharing: { message: page.shareMessage ?? null },
		time_zone: page.endsZone ?? null,
		layout: campaignShape(page, { logoImageId: null }).layout,
		content: contentOf(page, 'campaign')
	};
}

/** a refusal in the contract's validation shape. */
export type Refused = {
	readonly ok: false;
	readonly status: 404 | 409 | 422;
	readonly code: string;
	readonly detail: string;
	readonly errors?: readonly { readonly path: string; readonly message: string }[];
};

type Done = { readonly ok: true; readonly campaign: CampaignDetail };

/** makes a campaign from a title, on the starting page every new campaign opens on. */
export async function createFromTitle(
	db: Db,
	origin: string,
	now: Date,
	body: unknown
): Promise<Done | Refused> {
	const title =
		typeof body === 'object' && body !== null ? (body as { title?: unknown }).title : undefined;
	const trimmed = typeof title === 'string' ? title.trim() : '';
	if (trimmed.length === 0 || trimmed.length > HEADING_MAX) {
		return invalid('title', `title is the campaign's name: 1 to ${HEADING_MAX} characters`);
	}
	const { pageId } = await createCampaign(db, { name: trimmed });
	const made = await readCampaign(db, origin, now, pageId);
	if (made === null) throw new Error(`campaign ${pageId} was made and does not read back`);
	return { ok: true, campaign: made };
}

/** writes the content keys `body` names over a campaign's; a key left out is left alone. */
export async function updateContent(
	db: Db,
	origin: string,
	now: Date,
	id: string,
	body: unknown
): Promise<Done | Refused> {
	const edit = contentEdit(db, body, 'campaign');
	if (typeof edit !== 'function') return edit;
	const written = await editPage(db, { type: 'campaign', id }, 'current', edit);
	return answer(db, origin, now, id, written);
}

/** the answer to a key a campaign's content has no place for: how the page is laid out instead. */
const NOT_CONTENT =
	'the page picks its whole layout from its content: a short story with nothing else is a card; a longer story, or one to three tiers, questions, videos and photos, is a letter; four or more is a feature. no layout, look, colour, block, order or share button is set, and videos are added on the campaign in the dashboard, so send content keys only';

/**
 * an update_content body — any of `CONTENT_KEYS_OF[type]`, each in the page rule's shape, null to
 * clear one — as the edit that writes those keys over the page's; or its refusal. a photo it
 * places is one already stored here, never an id made up.
 */
export function contentEdit(db: Db, body: unknown, type: PageType): PageCommand | Refused {
	if (typeof body !== 'object' || body === null || Array.isArray(body))
		return invalid(
			'',
			`the body is a JSON object of content keys: ${CONTENT_KEYS_OF[type].join(', ')}`
		);
	const keys: readonly string[] = CONTENT_KEYS_OF[type];
	const unknown = Object.keys(body).find((key) => !keys.includes(key));
	if (unknown !== undefined) {
		return invalid(
			unknown,
			type === 'donation_page'
				? 'the one content key the donation page takes is heading, so send that alone; its banner, mission, vision and videos are set on Home page in the dashboard'
				: `${JSON.stringify(unknown)} is not content; ${NOT_CONTENT}`
		);
	}
	const posted = body as Record<string, unknown>;
	if (Object.keys(posted).length === 0)
		return invalid(
			'',
			`send at least one content key: ${CONTENT_KEYS_OF[type].join(', ')}; a key left out is left alone`
		);
	return async (held) => {
		const next: Record<string, unknown> = { ...held };
		for (const [key, value] of Object.entries(posted)) {
			if (value === null) {
				if (key === 'heading') next.heading = '';
				else delete next[key];
			} else next[key] = value;
		}
		const before = new Set(placedImageIds(held));
		for (const key of ['hero', 'photos'] as const) {
			const added = idsNamed(posted[key]).filter((imageId) => !before.has(imageId));
			const missing = await firstMissingImage(db, added);
			if (missing !== null) {
				return {
					ok: false,
					path: [key],
					message: `no photo ${JSON.stringify(missing)} is stored here; add a photo through photos.upload_link instead of naming one`
				};
			}
		}
		return { ok: true, content: next };
	};
}

/**
 * the image ids a posted `hero` or `photos` value names, from its well-formed `{ imageId }` entries
 * alone: any other entry is the page rule's to refuse.
 */
function idsNamed(value: unknown): string[] {
	return (Array.isArray(value) ? value : [value]).flatMap((entry) =>
		typeof entry === 'object' &&
		entry !== null &&
		typeof (entry as { imageId?: unknown }).imageId === 'string'
			? [(entry as { imageId: string }).imageId]
			: []
	);
}

const SETTINGS_KEYS: readonly string[] = ['goal', 'end_date', 'time_zone', 'sharing'];

/** sets a campaign's goal, end date and sharing; a key left out is left alone. */
export async function changeSettings(
	db: Db,
	origin: string,
	now: Date,
	id: string,
	body: unknown
): Promise<Done | Refused> {
	if (typeof body !== 'object' || body === null || Array.isArray(body))
		return invalid('', `the body is a JSON object of ${SETTINGS_KEYS.join(', ')}`);
	const unset = Object.keys(body).find((key) => !SETTINGS_KEYS.includes(key));
	if (unset !== undefined) {
		return invalid(
			unset,
			`${JSON.stringify(unset)} is not a setting; the settings are ${SETTINGS_KEYS.join(', ')}, content goes through campaigns.update_content, and the page picks its layout from its content, so no layout, look, colour or block is set`
		);
	}
	const sharing = (body as { sharing?: unknown }).sharing;
	if (sharing !== undefined) {
		if (typeof sharing !== 'object' || sharing === null || Array.isArray(sharing))
			return invalid(
				'sharing',
				'sharing is { "message": "<what a share says>" }, or { "message": null } for none'
			);
		const other = Object.keys(sharing).find((key) => key !== 'message');
		if (other === 'channels') {
			return invalid(
				'sharing.channels',
				'every page offers the same ways to share, Copy link, Email, Facebook, WhatsApp, LinkedIn and X, and none is chosen; send sharing.message only'
			);
		}
		if (other !== undefined)
			return invalid(`sharing.${other}`, 'sharing holds message alone; send sharing.message only');
	}
	const input = body as {
		goal?: unknown;
		end_date?: unknown;
		time_zone?: unknown;
		sharing?: unknown;
	};
	const written = await editPage(db, { type: 'campaign', id }, 'current', (held) => {
		const next: Record<string, unknown> = { ...held };
		if (input.goal !== undefined) {
			delete next.goalSmart;
			if (input.goal === null) delete next.goalMinor;
			else {
				const goal = input.goal as { amount?: unknown; currency?: unknown };
				if (typeof goal.amount !== 'string' || (goal.currency ?? CURRENCY) !== CURRENCY) {
					return refuse(
						'goal',
						`goal is { "amount": "<decimal>", "currency": "${CURRENCY}" }, or null for none`
					);
				}
				const read = readAmount(goal.amount, CURRENCY);
				if (read.minor === null || read.minor <= 0) {
					return refuse(
						'goal.amount',
						`goal.amount ${JSON.stringify(goal.amount)} is not an amount above zero`
					);
				}
				next.goalMinor = read.minor;
			}
		}
		if (input.end_date !== undefined) {
			if (input.end_date === null) {
				delete next.endsAt;
				delete next.endsZone;
			} else if (
				input.end_date !== endDayOf(held) ||
				(input.time_zone ?? held.endsZone) !== held.endsZone
			) {
				const zone = input.time_zone ?? held.endsZone;
				if (typeof zone !== 'string' || !isTimeZone(zone)) {
					return refuse(
						'time_zone',
						'time_zone is the IANA zone the end day ends in, such as "America/New_York"; ask the operator which one'
					);
				}
				if (typeof input.end_date !== 'string')
					return refuse('end_date', 'end_date is YYYY-MM-DD, or null for none');
				const ends = endOfDay({ day: input.end_date, timeZone: zone, now: now.getTime() });
				if (!ends.ok) return refuse('end_date', ends.reason);
				next.endsAt = ends.endsAt;
				next.endsZone = zone;
			}
		}
		if (input.sharing !== undefined) {
			const { message } = input.sharing as { message?: unknown };
			if (message === null) delete next.shareMessage;
			else if (message !== undefined) next.shareMessage = message;
		}
		return { ok: true, content: next };
	});
	return answer(db, origin, now, id, written);
}

async function answer(
	db: Db,
	origin: string,
	now: Date,
	id: string,
	written: PageWritten
): Promise<Done | Refused> {
	switch (written.kind) {
		case 'gone':
			return missing(id);
		case 'stale':
			return changed('while this edit was being made', 'redo the edit on what it holds now');
		case 'refused':
			return invalid(pathText(written.path), written.message);
		case 'written':
			return { ok: true, campaign: await reread(db, origin, now, id) };
	}
}

const PUBLISHED_IS =
	'published is true, which opens the campaign’s page to donors, or false, which closes it';

/**
 * opens a campaign's page to donors or closes it, as the dashboard's Published switch does: `body`
 * is `{ "published": true }` or `{ "published": false }`, and a campaign already so is answered as it
 * stands. a page the rule refuses reads as no campaign here, as `campaigns.get` answers it.
 */
export async function publishCampaign(
	db: Db,
	origin: string,
	now: Date,
	id: string,
	body: unknown
): Promise<Done | Refused> {
	if (typeof body !== 'object' || body === null || Array.isArray(body))
		return invalid('published', PUBLISHED_IS);
	const other = Object.keys(body).find((key) => key !== 'published');
	if (other !== undefined)
		return invalid(
			other,
			`${JSON.stringify(other)} is not taken here; ${PUBLISHED_IS}, and nothing else is sent`
		);
	const wanted = (body as { published?: unknown }).published;
	if (typeof wanted !== 'boolean') return invalid('published', PUBLISHED_IS);
	if ((await readCampaign(db, origin, now, id)) === null) return missing(id);
	switch (await setPublished(db, id, 'current', wanted)) {
		case 'gone':
			return missing(id);
		case 'stale':
			return changed(
				`as it was being ${wanted ? 'published' : 'unpublished'}`,
				'send it again if it is still wanted'
			);
		case 'set':
			return { ok: true, campaign: await reread(db, origin, now, id) };
	}
}

/**
 * ends a campaign that has been published, now, through the dashboard's End. one unpublished since
 * reads as `draft`, as one never published does, and only the row tells them apart.
 */
export async function endPublishedCampaign(
	db: Db,
	origin: string,
	now: Date,
	id: string
): Promise<Done | Refused> {
	if ((await readCampaign(db, origin, now, id)) === null) return missing(id);
	switch (await endCampaign(db, id, 'current', now.getTime())) {
		case 'gone':
			return missing(id);
		case 'stale':
			return changed('as it was being ended', 'end it again if it is still wanted');
		case 'not_endable':
			return {
				ok: false,
				status: 422,
				code: 'invalid',
				detail:
					'Nothing was ended: this campaign has ended already, or was never published. Read it with campaigns.get to see which.'
			};
		case 'ended':
			return { ok: true, campaign: await reread(db, origin, now, id) };
	}
}

async function reread(db: Db, origin: string, now: Date, id: string): Promise<CampaignDetail> {
	const campaign = await readCampaign(db, origin, now, id);
	if (campaign === null) throw new Error(`campaign ${id} was written and does not read back`);
	return campaign;
}

function missing(id: string): Refused {
	return {
		ok: false,
		status: 404,
		code: 'not_found',
		detail: `Campaign ${id} does not exist on this deployment.`
	};
}

/** the 409 for a write that lost to another: when it changed, and what to do next. */
function changed(when: string, then: string): Refused {
	return {
		ok: false,
		status: 409,
		code: 'conflict',
		detail: `The campaign changed ${when}, probably in the dashboard. Read it again with campaigns.get and ${then}.`
	};
}

export const pathText = (path: readonly (string | number)[]) => path.join('.');

function refuse(path: string, message: string) {
	return { ok: false as const, path: path.split('.'), message };
}

export function invalid(path: string, message: string): Refused {
	return {
		ok: false,
		status: 422,
		code: 'invalid',
		detail: `The edit was refused: ${message}. Nothing was changed.`,
		errors: [{ path, message }]
	};
}
