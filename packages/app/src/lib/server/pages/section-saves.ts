import {
	groupedEntry,
	readAmount,
	readSuggestedAmounts,
	suggestedEntries
} from '../../forms/amounts';
import { FORM_TEXT_FIELDS, type FormInputFieldErrors } from '../../forms/fields';
import { defineForm, type FormRejection } from '../../forms/definition';
import { bannerRefusal } from '../../org/banner';
import { type Page, photo as photoRule } from '../../page/catalog';
import {
	CAMPAIGN_GENERAL_INPUT,
	CAMPAIGN_GOAL_INPUT,
	CAMPAIGN_MEDIA_INPUT,
	CAMPAIGN_SETTINGS_INPUT,
	DONATION_PAGE_ABOUT_INPUT,
	DONATION_PAGE_GENERAL_INPUT,
	DONATION_PAGE_GIVING_INPUT,
	DONATION_PAGE_SETTINGS_INPUT,
	EDIT_BOXES,
	EDIT_FORMS,
	type CampaignEditFormId,
	type DonationPageEditFormId,
	type EditFormId,
	type SectionSaved
} from '../../page/edit-forms';
import { checkSlug, type SlugCheck } from '../../page/slug';
import { isEmptyDocument, parseRichText } from '../../rich-text/document';
import { invalid, parseForm, type RejectionReasons, submittedVersion } from '../conform';
import type { Db } from '../db/client';
import type { Page as PageRow } from '../db/schema';
import { type DraftAlongside, editPageDraft } from './draft-writer';
import { formInputValues, parseFormGiving, parseFormProgram } from '../forms/form-input';
import { firstMissingImage, readImageSize } from '../images/queries';
import { readEndDay } from './page-settings';
import {
	draftSettingsAfter,
	draftSettingsOf,
	planSlugMove,
	readTarget,
	type SettingsTarget
} from './queries';

// each section card's Save on a page's edit screen ($lib/page/edit-forms.ts): the box values parsed
// under the card's schema, then checked against the page as stored and written to its draft alone
// through `editPageDraft` (./draft-writer.ts), against the version the screen was drawn at. a press
// drawn before another write — another card's Save, a Publish — is refused at 409 rather than
// putting back what that write moved, and a photo the draft lets go of is freed in the same write.
//
// nothing here reaches donors before Publish (./publish.ts), the General card's name and link
// included.

type CampaignTarget = Extract<SettingsTarget, { type: 'campaign' }>;
type DonationPageTarget = Extract<SettingsTarget, { type: 'donation_page' }>;

type Submission = { readonly reject: (reasons?: RejectionReasons) => FormRejection };

/** what a card's edit makes of the draft, or the refusal it is answered with. */
type SectionEdit =
	| { readonly ok: true; readonly draft: Page; readonly alongside?: DraftAlongside }
	| { readonly ok: false; readonly refusal: RejectionReasons };

/** the question General's save asks before it moves a link, and the link it would move to. */
export type GeneralQuestion =
	/** the campaign has been published, and donors may hold the link it would stop answering at. */
	| { readonly kind: 'move'; readonly from: string; readonly to: string }
	/** an ended campaign holds the link, and would be left with none. */
	| { readonly kind: 'takeover'; readonly holder: string; readonly to: string };

type SectionWrite =
	| { readonly kind: 'written' }
	| { readonly kind: 'stale' }
	| { readonly kind: 'gone' }
	| { readonly kind: 'refused'; readonly refusal: RejectionReasons }
	| { readonly kind: 'ask'; readonly ask: GeneralQuestion }
	/** another campaign holds the link and keeps it. */
	| { readonly kind: 'taken'; readonly by: string };

const STALE =
	'Nothing was saved: this page has been saved since the editor was opened. Reload it, then make this change again.';
const FAILED = 'Saving failed and nothing was changed. Try again.';

/** the box a refusal by `parsePage` at a top-level key goes under, on whichever card posts it. */
const PAGE_BOXES: Readonly<Record<string, string>> = {
	heading: EDIT_BOXES.heading,
	name: EDIT_BOXES.name,
	story: EDIT_BOXES.story,
	hero: EDIT_BOXES.heroImageId,
	goalMinor: EDIT_BOXES.goalAmount,
	amountLabels: EDIT_BOXES.amountLabel,
	shareMessage: EDIT_BOXES.shareMessage,
	endsAt: EDIT_BOXES.endDate,
	endsZone: EDIT_BOXES.timeZone,
	mission: EDIT_BOXES.mission,
	vision: EDIT_BOXES.vision,
	bannerImageId: EDIT_BOXES.bannerImageId
};

/** a banner freed, or never stored, between its upload and this save. */
const NOT_STORED = 'That banner is no longer stored. Choose it again.';

const refusedUnder = (box: string, sentence: string): SectionEdit => ({
	ok: false,
	refusal: { fieldErrors: { [box]: [sentence] } }
});

/**
 * the draft of the page `target` names, replaced by what `edit` makes of it while the page is still
 * `version`; a refusal by the page rule lands under the box `PAGE_BOXES` names, or the card's own.
 */
async function writeSection(
	db: Db,
	target: SettingsTarget,
	version: Date,
	edit: (draft: Page, row: PageRow) => Promise<SectionEdit>
): Promise<SectionWrite> {
	const own: { refusal?: RejectionReasons } = {};
	const written = await editPageDraft(db, target, version, async (draft, row) => {
		const edited = await edit(draft, row);
		if (edited.ok) return edited;
		own.refusal = edited.refusal;
		return { ok: false, path: [], message: '' };
	});
	if (written.kind !== 'refused') return { kind: written.kind };
	if (own.refusal !== undefined) return { kind: 'refused', refusal: own.refusal };
	const [key] = written.path;
	const box = typeof key === 'string' ? PAGE_BOXES[key] : undefined;
	return {
		kind: 'refused',
		refusal:
			box === undefined
				? { formErrors: [written.message] }
				: { fieldErrors: { [box]: [written.message] } }
	};
}

/** a card's answer from what its write did. */
async function answer(
	form: EditFormId,
	submission: Submission,
	gone: string,
	write: () => Promise<SectionWrite>
) {
	let written: SectionWrite;
	try {
		written = await write();
	} catch (e) {
		console.error(`saving ${form} failed:`, e);
		return invalid(500, submission.reject({ formErrors: [FAILED] }));
	}
	switch (written.kind) {
		case 'written':
			return { saved: form } satisfies SectionSaved;
		case 'refused':
			return invalid(400, submission.reject(written.refusal));
		case 'ask':
			return { ask: written.ask };
		case 'taken':
			return invalid(
				409,
				submission.reject({ fieldErrors: { [EDIT_BOXES.slug]: [`taken by ${written.by}`] } })
			);
		case 'stale':
			return invalid(409, submission.reject({ formErrors: [STALE] }));
		case 'gone':
			return invalid(404, submission.reject({ formErrors: [gone] }));
	}
}

const CAMPAIGN_GENERAL = defineForm({
	id: EDIT_FORMS.campaignGeneral,
	schema: CAMPAIGN_GENERAL_INPUT
});

// the address ../../../routes/donate.tsx reserves by redirecting it to the donation page, which is
// drawn at `/`: a slug of `donate` clashes with that redirect, so the refusal names the page.
const DONATION_PAGE_PATH = '/donate';

/** the address rule's refusal as the predicate under the link's box. */
function slugPredicate(refused: Exclude<SlugCheck, { ok: true }>): string {
	switch (refused.reason) {
		case 'empty':
			return 'required';
		case 'length':
			return `at most ${refused.max} characters`;
		case 'character':
			return `lowercase letters, numbers and single hyphens between words, not “${refused.character}”`;
		case 'reserved':
			return refused.clashesWith === DONATION_PAGE_PATH
				? 'taken by the Home page'
				: `clashes with ${refused.clashesWith}`;
	}
}

/**
 * General: the name, the link and the description, written to the draft alone, as every card's
 * save is: donors see all three at Publish, which takes the name and the link onto the campaign's
 * row (`publishPage` in ./publish.ts). a link that would stop a published campaign's address
 * working, or take an ended campaign's, is answered with the question and nothing is written; the
 * resubmission ticks `move` or `takeover`. a link another campaign holds live is refused here, and
 * again at Publish where one has taken it since.
 */
export async function saveCampaignGeneral(
	db: Db,
	target: CampaignTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, CAMPAIGN_GENERAL);
	if (!submission.ok) return invalid(400, submission.reject());
	const { name, slug: posted, story, move, takeover } = submission.value;
	const checked = checkSlug(posted);
	if (!checked.ok) {
		return invalid(
			400,
			submission.reject({ fieldErrors: { [EDIT_BOXES.slug]: [slugPredicate(checked)] } })
		);
	}
	let json: unknown;
	try {
		json = JSON.parse(story);
	} catch {
		return invalid(
			400,
			submission.reject({
				fieldErrors: {
					[EDIT_BOXES.story]: ['couldn’t be read. Reload the page and enter the description again.']
				}
			})
		);
	}
	const read = parseRichText(json);
	const description = (read.ok && isEmptyDocument(read.doc) ? undefined : json) as Page['story'];
	const seen = submittedVersion(body);
	const confirmed = { move: move === true, takeover: takeover === true };
	const to = `/${checked.slug}`;

	return answer(EDIT_FORMS.campaignGeneral, submission, gone, async (): Promise<SectionWrite> => {
		const row = await readTarget(db, target);
		if (row === null) return { kind: 'gone' };
		if (row.updatedAt.getTime() !== seen.getTime()) return { kind: 'stale' };
		// the questions a link asks are asked here, where it is typed, and Publish moves it
		// (`publishPage` in ./publish.ts), refusing a link a live campaign has taken since.
		const plan = await planSlugMove(db, row, checked.slug, confirmed, Date.now());
		if (plan.kind === 'taken') return plan;
		if (plan.kind === 'ask') {
			return {
				kind: 'ask',
				ask:
					plan.ask === 'move'
						? { kind: 'move', from: `/${plan.from}`, to }
						: { kind: 'takeover', holder: plan.holder, to }
			};
		}
		return writeSection(db, target, seen, async (draft) => ({
			ok: true,
			draft: {
				...draft,
				name,
				story: description,
				slug: checked.slug === row.slug ? undefined : checked.slug
			}
		}));
	});
}

const CAMPAIGN_GOAL = defineForm({ id: EDIT_FORMS.campaignGoal, schema: CAMPAIGN_GOAL_INPUT });

/**
 * Goal and amounts: the goal, the suggested amounts into the draft settings' `suggestedAmounts`,
 * and a label beside each into `amountLabels`, in one write. each amount is held to the smallest and
 * largest gift the draft holds, by the rule a form's amounts are (`readSuggestedAmounts`); a label
 * beside a blank amount, or a repeat of one, is dropped.
 */
export async function saveCampaignGoal(
	db: Db,
	target: CampaignTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, CAMPAIGN_GOAL);
	if (!submission.ok) return invalid(400, submission.reject());
	const { goal_mode, goal_amount, amount: rows, amount_label: labels } = submission.value;
	return answer(EDIT_FORMS.campaignGoal, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (draft, row) => {
			const settings = await draftSettingsOf(db, row);
			const read = readSuggestedAmounts(rows, settings.minMinor, settings.maxMinor);
			if (read.problems.length > 0) {
				return {
					ok: false,
					refusal: {
						fieldErrors: Object.fromEntries(
							read.problems.map(({ row: at, problem }) => [
								`${EDIT_BOXES.amount}[${at}]`,
								[problem]
							])
						)
					}
				};
			}
			// `readSuggestedAmounts` keeps each entry `suggestedEntries` counts, in its order.
			const amountLabels = suggestedEntries(rows).flatMap(({ row: at }, kept) => {
				const label = labels[at]?.trim() ?? '';
				const amountMinor = read.amounts[kept];
				return label === '' || amountMinor === undefined ? [] : [{ amountMinor, label }];
			});
			let goalMinor: number | undefined;
			if (goal_mode === 'fixed') {
				const goal = readAmount(goal_amount ?? '', settings.currency);
				if (goal.minor === null) return refusedUnder(EDIT_BOXES.goalAmount, goal.problem);
				goalMinor = goal.minor;
			}
			return {
				ok: true,
				draft: {
					...draft,
					goalMinor,
					settings: { ...settings, suggestedAmounts: read.amounts },
					amountLabels: amountLabels.length === 0 ? undefined : amountLabels
				}
			};
		})
	);
}

const CAMPAIGN_SETTINGS = defineForm({
	id: EDIT_FORMS.campaignSettings,
	schema: CAMPAIGN_SETTINGS_INPUT
});

/** the form screen's sentence for a program no longer offered. */
const NO_SUCH_PROGRAM = 'Choose an active program.';

/** a form's program and giving parsers' sentences under the boxes this card carries. */
function boxErrors(errors: FormInputFieldErrors): Record<string, string[]> {
	const keyed: Record<string, string[]> = {};
	for (const [box, sentence] of Object.entries(errors)) {
		if ((FORM_TEXT_FIELDS as readonly string[]).includes(box)) keyed[box] = [sentence];
	}
	return keyed;
}

/**
 * Settings: where gifts go, the smallest and largest gift, the switches, the share message and the
 * end date, as one write to the draft. the program and the bounds are held to a form's program and
 * giving rules (`parseFormProgram`, `parseFormGiving`) with the amounts the draft suggests, which
 * Goal and amounts sets, so bounds that would leave one of them outside are refused naming that
 * card; the end date is held to `readEndDay`'s rule, as the Settings sheet's own press is.
 */
export async function saveCampaignSettings(
	db: Db,
	target: CampaignTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, CAMPAIGN_SETTINGS);
	if (!submission.ok) return invalid(400, submission.reject());
	const { open_on_monthly, dedication_on, share_message, end_date, time_zone } = submission.value;
	const values = formInputValues(body);
	return answer(EDIT_FORMS.campaignSettings, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (draft, row) => {
			const held = await draftSettingsOf(db, row);
			const program = parseFormProgram(values);
			const giving = parseFormGiving({
				...values,
				suggested_amounts: held.suggestedAmounts.map((minor) => groupedEntry(minor, held.currency))
			});
			if (!program.ok || !giving.ok) {
				const errors = {
					...(program.ok ? {} : program.errors),
					...(giving.ok ? {} : giving.errors)
				};
				const amounts = errors.suggested_amounts;
				return {
					ok: false,
					refusal: {
						fieldErrors: boxErrors(errors),
						...(amounts === undefined
							? {}
							: {
									formErrors: [
										`Nothing was saved: under Goal and amounts, ${amounts}. Change those amounts, or the smallest or largest gift here, then save.`
									]
								})
					}
				};
			}
			const ends = readEndDay(end_date, time_zone, Date.now());
			if (!ends.ok) {
				return {
					ok: false,
					refusal: {
						fieldErrors: Object.fromEntries(
							Object.entries(ends.boxes).map(([box, sentence]) => [box, [sentence]])
						)
					}
				};
			}
			const settings = await draftSettingsAfter(db, row, {
				program: program.value,
				giving: giving.value,
				suggestedAmounts: held.suggestedAmounts
			});
			if (settings === 'unknown_program') {
				return refusedUnder(EDIT_BOXES.programId, NO_SUCH_PROGRAM);
			}
			const said = share_message ?? '';
			return {
				ok: true,
				draft: {
					...draft,
					settings,
					switches: { openOnMonthly: open_on_monthly, dedicationOn: dedication_on },
					shareMessage: said === '' ? undefined : said,
					...ends.keys
				}
			};
		})
	);
}

const CAMPAIGN_MEDIA = defineForm({ id: EDIT_FORMS.campaignMedia, schema: CAMPAIGN_MEDIA_INPUT });

/**
 * Media: the banner (the cover photo, `hero`), by the id the images route
 * (src/routes/_app.admin.images.ts) answered its upload with; a blank box takes it off, and an id
 * no stored photo has is refused under its box. a photo kept keeps its description, and one newly
 * placed is decorative. a photo let go of is freed in the draft's write.
 */
export async function saveCampaignMedia(
	db: Db,
	target: CampaignTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, CAMPAIGN_MEDIA);
	if (!submission.ok) return invalid(400, submission.reject());
	const id = submission.value.hero_image_id ?? '';
	const box = EDIT_BOXES.heroImageId;
	return answer(EDIT_FORMS.campaignMedia, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (draft) => {
			if (id === '') return { ok: true, draft: { ...draft, hero: undefined } };
			const checked = photoRule.safeParse({
				imageId: id,
				alt: draft.hero?.imageId === id ? draft.hero.alt : null
			});
			if (!checked.success) return refusedUnder(box, checked.error.issues[0]?.message ?? id);
			if ((await firstMissingImage(db, [id])) !== null) {
				return refusedUnder(box, NOT_STORED);
			}
			return { ok: true, draft: { ...draft, hero: checked.data } };
		})
	);
}

const DONATION_PAGE_GENERAL = defineForm({
	id: EDIT_FORMS.donationPageGeneral,
	schema: DONATION_PAGE_GENERAL_INPUT
});
const DONATION_PAGE_ABOUT = defineForm({
	id: EDIT_FORMS.donationPageAbout,
	schema: DONATION_PAGE_ABOUT_INPUT
});
const DONATION_PAGE_GIVING = defineForm({
	id: EDIT_FORMS.donationPageGiving,
	schema: DONATION_PAGE_GIVING_INPUT
});
const DONATION_PAGE_SETTINGS = defineForm({
	id: EDIT_FORMS.donationPageSettings,
	schema: DONATION_PAGE_SETTINGS_INPUT
});

/** the Donation page's General: its title; blank draws "Donate to" and the organisation's name. */
export async function saveDonationPageGeneral(
	db: Db,
	target: DonationPageTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, DONATION_PAGE_GENERAL);
	if (!submission.ok) return invalid(400, submission.reject());
	const heading = submission.value.heading ?? '';
	return answer(EDIT_FORMS.donationPageGeneral, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (draft) => ({
			ok: true,
			draft: { ...draft, heading }
		}))
	);
}

/**
 * the Donation page's About us: the organisation's mission and vision, and the banner by the id its
 * upload was answered with; a blank box takes each off. a banner newly placed is held to the
 * banner's shape (`bannerRefusal`), since the images route its upload went to takes a photo of any.
 * a banner the draft lets go of is freed in the same write, where no other document of the page
 * still names it.
 */
export async function saveDonationPageAbout(
	db: Db,
	target: DonationPageTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, DONATION_PAGE_ABOUT);
	if (!submission.ok) return invalid(400, submission.reject());
	const { mission, vision, banner_image_id: banner } = submission.value;
	return answer(EDIT_FORMS.donationPageAbout, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (draft) => {
			const bannerImageId = banner || undefined;
			if (bannerImageId !== undefined && bannerImageId !== draft.bannerImageId) {
				const size = await readImageSize(db, bannerImageId);
				const refused = size === null ? NOT_STORED : bannerRefusal(size.width, size.height);
				if (refused !== null) return refusedUnder(EDIT_BOXES.bannerImageId, refused);
			}
			return {
				ok: true,
				draft: {
					...draft,
					mission: mission || undefined,
					vision: vision || undefined,
					bannerImageId
				}
			};
		})
	);
}

/**
 * the Donation page's Donation settings: where gifts go, the smallest and largest gift and its
 * suggested amounts, under a form's program and giving rules, to the draft settings; the switches
 * are its Settings card's and stay as the draft holds them.
 */
export async function saveDonationPageGiving(
	db: Db,
	target: DonationPageTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, DONATION_PAGE_GIVING);
	const values = formInputValues(body);
	const program = parseFormProgram(values);
	const giving = parseFormGiving(values);
	if (!submission.ok || !program.ok || !giving.ok) {
		const errors = { ...(program.ok ? {} : program.errors), ...(giving.ok ? {} : giving.errors) };
		return invalid(400, submission.reject({ fieldErrors: boxErrors(errors) }));
	}
	return answer(EDIT_FORMS.donationPageGiving, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (draft, row) => {
			const settings = await draftSettingsAfter(db, row, {
				program: program.value,
				giving: giving.value,
				suggestedAmounts: giving.value.suggestedAmounts
			});
			if (settings === 'unknown_program') {
				return refusedUnder(EDIT_BOXES.programId, NO_SUCH_PROGRAM);
			}
			return { ok: true, draft: { ...draft, settings } };
		})
	);
}

/** the Donation page's Settings: where its box opens, and the share message. */
export async function saveDonationPageSettings(
	db: Db,
	target: DonationPageTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, DONATION_PAGE_SETTINGS);
	if (!submission.ok) return invalid(400, submission.reject());
	const { open_on_monthly, dedication_on, share_message } = submission.value;
	const said = share_message ?? '';
	return answer(EDIT_FORMS.donationPageSettings, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (draft) => ({
			ok: true,
			draft: {
				...draft,
				switches: { openOnMonthly: open_on_monthly, dedicationOn: dedication_on },
				shareMessage: said === '' ? undefined : said
			}
		}))
	);
}

/** a card's Save on a campaign's edit screen, by the form its body names. */
export async function saveCampaignSection(
	db: Db,
	target: CampaignTarget,
	form: CampaignEditFormId,
	body: FormData,
	gone: string
) {
	switch (form) {
		case EDIT_FORMS.campaignGeneral:
			return saveCampaignGeneral(db, target, body, gone);
		case EDIT_FORMS.campaignMedia:
			return saveCampaignMedia(db, target, body, gone);
		case EDIT_FORMS.campaignGoal:
			return saveCampaignGoal(db, target, body, gone);
		case EDIT_FORMS.campaignSettings:
			return saveCampaignSettings(db, target, body, gone);
	}
}

/** a card's Save on the Donation page's edit screen, by the form its body names. */
export async function saveDonationPageSection(
	db: Db,
	target: DonationPageTarget,
	form: DonationPageEditFormId,
	body: FormData,
	gone: string
) {
	switch (form) {
		case EDIT_FORMS.donationPageGeneral:
			return saveDonationPageGeneral(db, target, body, gone);
		case EDIT_FORMS.donationPageAbout:
			return saveDonationPageAbout(db, target, body, gone);
		case EDIT_FORMS.donationPageGiving:
			return saveDonationPageGiving(db, target, body, gone);
		case EDIT_FORMS.donationPageSettings:
			return saveDonationPageSettings(db, target, body, gone);
	}
}
