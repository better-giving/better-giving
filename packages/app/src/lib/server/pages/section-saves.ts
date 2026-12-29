import type { z } from 'zod';
import {
	FORM_CURRENCY,
	readAmount,
	readSuggestedAmounts,
	suggestedEntries
} from '../../forms/amounts';
import { formatMinorBrief } from '../../donations/money';
import { benefitOf, readBenefit } from '../../forms/benefit';
import { FORM_TEXT_FIELDS, type FormInputFieldErrors } from '../../forms/fields';
import { defineForm, type FormRejection } from '../../forms/definition';
import { choiceOnForm, leavesNoGift } from '../../forms/giving-choice';
import {
	choiceSaved,
	ownChoiceProblem,
	siteChoiceMoved,
	submittedChoice
} from '../../forms/giving-choice-input';
import { bannerRefusal } from '../../org/banner';
import { type Page, photo as photoRule } from '../../page/catalog';
import {
	CAMPAIGN_GENERAL_INPUT,
	CAMPAIGN_GOAL_INPUT,
	CAMPAIGN_GIVING_INPUT,
	CAMPAIGN_END_INPUT,
	CAMPAIGN_BENEFIT_INPUT,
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
import {
	formInputValues,
	MIN_AMOUNT_MINOR,
	parseFormGiving,
	parseFormProgram
} from '../forms/form-input';
import { encodeGivingChoice, encodeSuggestedAmounts } from '../forms/form-json';
import { firstMissingImage, readImageSize } from '../images/queries';
import type { StoredForm } from '../forms/queries';
import { readGivingChoice } from '../payments/giving-choice';
import { readEndDay } from './page-settings';
import { editPage, type PageAlongside } from './page-writer';
import {
	type OwnedSettings,
	ownedName,
	programAvailable,
	planSlugMove,
	readOwnedRow,
	readTarget,
	type SettingsTarget,
	slugRace
} from './queries';

// each section card's Save on a page's edit screen ($lib/page/edit-forms.ts): the box values parsed
// under the card's schema, then checked against the page as stored and written through
// `editPage` (./page-writer.ts), against the version the screen was drawn at. a press drawn before
// another write — another card's Save, the Published switch — is refused at 409 rather than putting
// back what that write moved, and a photo the page lets go of is freed in the same write.
//
// a save on a published page is what donors read next.

type CampaignTarget = Extract<SettingsTarget, { type: 'campaign' }>;
type DonationPageTarget = Extract<SettingsTarget, { type: 'donation_page' }>;

type Submission = { readonly reject: (reasons?: RejectionReasons) => FormRejection };

/** what a card's edit makes of the page, or the refusal it is answered with. */
type SectionEdit =
	| { readonly ok: true; readonly content: Page; readonly alongside?: PageAlongside }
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

const STALE = 'Page changed. Copy your edits before reloading.';
const FAILED = 'Saving failed and nothing was changed. Try again.';

/** the box a refusal by `parsePage` at a top-level key goes under, on whichever card posts it. */
const PAGE_BOXES: Readonly<Record<string, string>> = {
	heading: EDIT_BOXES.heading,
	name: EDIT_BOXES.name,
	story: EDIT_BOXES.story,
	hero: EDIT_BOXES.heroImageId,
	goalMinor: EDIT_BOXES.goalAmount,
	goalSmart: EDIT_BOXES.goalMode,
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
 * the content of the page `target` names, replaced by what `edit` makes of it while the page is still
 * `version`; a refusal by the page rule lands under the box `PAGE_BOXES` names, or the card's own.
 */
async function writeSection(
	db: Db,
	target: SettingsTarget,
	version: Date,
	edit: (content: Page, row: PageRow) => Promise<SectionEdit>
): Promise<SectionWrite> {
	const own: { refusal?: RejectionReasons } = {};
	const written = await editPage(db, target, version, async (content, row) => {
		const edited = await edit(content, row);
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
 * General: the name and link, in one write, the name reaching the campaign's
 * settings row with it. a link that would stop a published campaign's address working, or take an
 * ended campaign's, is answered with the question and nothing is written; the resubmission ticks
 * `move` or `takeover`. a link another campaign holds and has not ended is refused.
 */
export async function saveCampaignGeneral(
	db: Db,
	target: CampaignTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, CAMPAIGN_GENERAL);
	if (!submission.ok) return invalid(400, submission.reject());
	const { name, slug: posted, move, takeover } = submission.value;
	const checked = checkSlug(posted);
	if (!checked.ok) {
		return invalid(
			400,
			submission.reject({ fieldErrors: { [EDIT_BOXES.slug]: [slugPredicate(checked)] } })
		);
	}
	const seen = submittedVersion(body);
	const confirmed = { move: move === true, takeover: takeover === true };
	const to = `/${checked.slug}`;

	return answer(EDIT_FORMS.campaignGeneral, submission, gone, async (): Promise<SectionWrite> => {
		const row = await readTarget(db, target);
		if (row === null) return { kind: 'gone' };
		if (row.updatedAt.getTime() !== seen.getTime()) return { kind: 'stale' };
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
		try {
			return await writeSection(db, target, seen, async (content) => ({
				ok: true,
				content,
				alongside: {
					columns: { name, slug: checked.slug },
					owned: { name: ownedName(name) },
					...(plan.kind === 'move' ? { before: plan.before } : {})
				}
			}));
		} catch (error) {
			return { kind: 'taken', by: await slugRace(db, checked.slug, error) };
		}
	});
}

const CAMPAIGN_GOAL = defineForm({ id: EDIT_FORMS.campaignGoal, schema: CAMPAIGN_GOAL_INPUT });

export async function saveCampaignGoal(
	db: Db,
	target: CampaignTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, CAMPAIGN_GOAL);
	if (!submission.ok) return invalid(400, submission.reject());
	const { goal_mode, goal_amount } = submission.value;
	return answer(EDIT_FORMS.campaignGoal, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (content) => {
			let goalMinor: number | undefined;
			if (goal_mode === 'fixed') {
				const goal = readAmount(goal_amount ?? '', FORM_CURRENCY);
				if (goal.minor === null) return refusedUnder(EDIT_BOXES.goalAmount, goal.problem);
				goalMinor = goal.minor;
			}

			const goalSmart = goal_mode === 'smart' ? true : undefined;
			return { ok: true, content: { ...content, goalMinor, goalSmart } };
		})
	);
}

const CAMPAIGN_GIVING = defineForm({
	id: EDIT_FORMS.campaignGiving,
	schema: CAMPAIGN_GIVING_INPUT
});

/** rows and labels share an index. a label beside a blank amount, or a repeat of one, is dropped. */
async function saveCampaignGiving(db: Db, target: CampaignTarget, body: FormData, gone: string) {
	const submission = parseForm(body, CAMPAIGN_GIVING);
	if (!submission.ok) return invalid(400, submission.reject());
	const { min_minor, max_minor, amount: rows, amount_label: labels } = submission.value;
	const bounds = parseFormGiving({ min_minor, max_minor, suggested_amounts: [] });
	if (!bounds.ok) return invalid(400, submission.reject({ fieldErrors: boxErrors(bounds.errors) }));
	const { minMinor, maxMinor } = bounds.value;
	return answer(EDIT_FORMS.campaignGiving, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (content, row) => {
			const { benefitValueMinor, currency } = await readOwnedRow(db, row);
			if (benefitValueMinor !== null && minMinor < benefitValueMinor) {
				return refusedUnder(
					EDIT_BOXES.minMinor,
					`at least ${formatMinorBrief(benefitValueMinor, currency)} to cover the benefit’s fair market value`
				);
			}
			const read = readSuggestedAmounts(rows, minMinor, maxMinor);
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
			return {
				ok: true,
				content: {
					...content,
					amountLabels: amountLabels.length === 0 ? undefined : amountLabels
				},
				alongside: {
					owned: { minMinor, maxMinor, suggestedAmounts: encodeSuggestedAmounts(read.amounts) }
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
 * a campaign's own ways to give as a save of its card leaves them, null where it follows the site, or
 * the refusal, read against the benefit it holds.
 */
async function campaignChoice(
	db: Db,
	held: StoredForm,
	posted: z.output<typeof CAMPAIGN_SETTINGS_INPUT>
): Promise<
	{ readonly owned: Pick<OwnedSettings, 'waysToGive'> } | { readonly refusal: RejectionReasons }
> {
	const site = await readGivingChoice(db);
	const choice = choiceSaved(posted, { site, stored: held.givingChoice });
	if (choice === null) return { owned: { waysToGive: null } };
	if (posted.giving_choice === 'own') {
		const problem = ownChoiceProblem(site, choice, {
			givesBack: benefitOf(held) !== null,
			shown: submittedChoice(posted).shown,
			owner: 'campaign'
		});
		if (problem === 'stale') return { refusal: { formErrors: [siteChoiceMoved('campaign')] } };
		if (problem !== null) return { refusal: { fieldErrors: { ways_to_give: [problem.refused] } } };
	}
	return { owned: { waysToGive: encodeGivingChoice(choice) } };
}

async function saveDonationBox(db: Db, target: SettingsTarget, body: FormData, gone: string) {
	const campaign = target.type === 'campaign';
	const own = campaign ? parseForm(body, CAMPAIGN_SETTINGS) : null;
	const submission = own ?? parseForm(body, DONATION_PAGE_SETTINGS);
	if (!submission.ok) return invalid(400, submission.reject());
	const { open_on_monthly, dedication_on } = submission.value;
	const program = parseFormProgram(formInputValues(body));
	if (!program.ok)
		return invalid(400, submission.reject({ fieldErrors: boxErrors(program.errors) }));
	return answer(
		campaign ? EDIT_FORMS.campaignSettings : EDIT_FORMS.donationPageSettings,
		submission,
		gone,
		() =>
			writeSection(db, target, submittedVersion(body), async (content, row) => {
				const held = await readOwnedRow(db, row);
				if (!(await programAvailable(db, held, program.value)))
					return refusedUnder(EDIT_BOXES.programId, NO_SUCH_PROGRAM);
				const chosen = own?.ok ? await campaignChoice(db, held, own.value) : { owned: {} };
				if ('refusal' in chosen) return { ok: false, refusal: chosen.refusal };
				// a benefit hides the monthly checkbox. keep its setting for when the benefit is removed.
				const openOnMonthly =
					campaign && held.benefitValueMinor !== null
						? content.switches.openOnMonthly
						: open_on_monthly;
				return {
					ok: true,
					content: { ...content, switches: { openOnMonthly, dedicationOn: dedication_on } },
					alongside: {
						owned: { ...program.value, ...chosen.owned },
						...(campaign ? {} : { columns: { followsPrograms: false } })
					}
				};
			})
	);
}

/**
 * the refusal of a benefit that the site's ways to give (`Payments`) or the campaign's own (`Ways to
 * give`) leave no gift for, which would take the campaign off its address.
 */
const noWayWithBenefit = (chosenUnder: 'Payments' | 'Ways to give') =>
	`needs One-time ticked for Card, Bank account, PayPal or Venmo under ${chosenUnder}`;

const CAMPAIGN_BENEFIT = defineForm({
	id: EDIT_FORMS.campaignBenefit,
	schema: CAMPAIGN_BENEFIT_INPUT
});
async function saveCampaignBenefit(db: Db, target: CampaignTarget, body: FormData, gone: string) {
	const submission = parseForm(body, CAMPAIGN_BENEFIT);
	if (!submission.ok) return invalid(400, submission.reject());
	const { benefit_description, benefit_value_minor } = submission.value;
	const { benefit } = readBenefit(benefit_description, benefit_value_minor);
	return answer(EDIT_FORMS.campaignBenefit, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (content, row) => {
			const held = await readOwnedRow(db, row);
			const { minMinor: minimum, currency } = held;
			if (benefit !== null && benefitOf(held) === null) {
				const site = await readGivingChoice(db);
				if (site !== null && leavesNoGift(site, true))
					return refusedUnder(EDIT_BOXES.benefitDescription, noWayWithBenefit('Payments'));
				const choice = choiceOnForm(site, held.givingChoice);
				if (choice !== null && leavesNoGift(choice, true))
					return refusedUnder(EDIT_BOXES.benefitDescription, noWayWithBenefit('Ways to give'));
			}
			const minMinor = minimum ?? MIN_AMOUNT_MINOR;
			if (benefit !== null && benefit.valueMinor > minMinor) {
				return refusedUnder(
					EDIT_BOXES.benefitValue,
					`no more than ${formatMinorBrief(minMinor, currency)} unless you raise the smallest gift in Goal and amounts first`
				);
			}
			return {
				ok: true,
				content,
				alongside: {
					owned: {
						benefitDescription: benefit?.description ?? null,
						benefitValueMinor: benefit?.valueMinor ?? null
					}
				}
			};
		})
	);
}

const CAMPAIGN_END = defineForm({ id: EDIT_FORMS.campaignEnd, schema: CAMPAIGN_END_INPUT });
async function saveCampaignEnd(db: Db, target: CampaignTarget, body: FormData, gone: string) {
	const submission = parseForm(body, CAMPAIGN_END);
	if (!submission.ok) return invalid(400, submission.reject());
	const { end_date, time_zone } = submission.value;
	return answer(EDIT_FORMS.campaignEnd, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (content) => {
			const ends = readEndDay(end_date, time_zone, Date.now(), content);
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

			return { ok: true, content: { ...content, ...ends.keys } };
		})
	);
}

const CAMPAIGN_MEDIA = defineForm({ id: EDIT_FORMS.campaignMedia, schema: CAMPAIGN_MEDIA_INPUT });

/**
 * Media: the banner (the cover photo, `hero`), by the id the images route
 * (src/routes/_app.admin.images.ts) answered its upload with; a blank box takes it off, and an id
 * no stored photo has is refused under its box. a photo kept keeps its description, and one newly
 * placed is decorative. a photo let go of is freed in the page's write.
 */
export async function saveCampaignMedia(
	db: Db,
	target: CampaignTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, CAMPAIGN_MEDIA);
	if (!submission.ok) return invalid(400, submission.reject());
	const { story, share_message, hero_image_id } = submission.value;
	let json: unknown;
	try {
		json = JSON.parse(story);
	} catch {
		return invalid(
			400,
			submission.reject({
				fieldErrors: {
					[EDIT_BOXES.story]: ['reload the page and enter the description again']
				}
			})
		);
	}
	const read = parseRichText(json);
	const description = (read.ok && isEmptyDocument(read.doc) ? undefined : json) as Page['story'];
	const id = hero_image_id ?? '';
	const box = EDIT_BOXES.heroImageId;
	return answer(EDIT_FORMS.campaignMedia, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (content) => {
			const next = { ...content, story: description, shareMessage: share_message || undefined };
			if (id === '') return { ok: true, content: { ...next, hero: undefined } };
			const checked = photoRule.safeParse({
				imageId: id,
				alt: content.hero?.imageId === id ? content.hero.alt : null
			});
			if (!checked.success) return refusedUnder(box, checked.error.issues[0]?.message ?? id);
			if ((await firstMissingImage(db, [id])) !== null) {
				return refusedUnder(box, NOT_STORED);
			}
			return { ok: true, content: { ...next, hero: checked.data } };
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

/**
 * a banner newly placed is held to the banner's shape (`bannerRefusal`), since the images route
 * its upload went to takes a photo of any. a banner the page lets go of is freed in the same write.
 */
export async function saveDonationPageGeneral(
	db: Db,
	target: DonationPageTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, DONATION_PAGE_GENERAL);
	if (!submission.ok) return invalid(400, submission.reject());
	const { heading, share_message, banner_image_id: banner } = submission.value;
	return answer(EDIT_FORMS.donationPageGeneral, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (content) => {
			const bannerImageId = banner || undefined;
			if (bannerImageId !== undefined && bannerImageId !== content.bannerImageId) {
				const size = await readImageSize(db, bannerImageId);
				const refused = size === null ? NOT_STORED : bannerRefusal(size.width, size.height);
				if (refused !== null) return refusedUnder(EDIT_BOXES.bannerImageId, refused);
			}

			return {
				ok: true,
				content: {
					...content,
					heading: heading ?? '',
					shareMessage: share_message || undefined,
					bannerImageId
				}
			};
		})
	);
}

export async function saveDonationPageAbout(
	db: Db,
	target: DonationPageTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, DONATION_PAGE_ABOUT);
	if (!submission.ok) return invalid(400, submission.reject());
	const { mission, vision } = submission.value;
	return answer(EDIT_FORMS.donationPageAbout, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (content) => ({
			ok: true,
			content: { ...content, mission: mission || undefined, vision: vision || undefined }
		}))
	);
}

export async function saveDonationPageGiving(
	db: Db,
	target: DonationPageTarget,
	body: FormData,
	gone: string
) {
	const submission = parseForm(body, DONATION_PAGE_GIVING);
	if (!submission.ok) return invalid(400, submission.reject());
	const giving = parseFormGiving(submission.value);
	if (!giving.ok) return invalid(400, submission.reject({ fieldErrors: boxErrors(giving.errors) }));
	const { minMinor, maxMinor, suggestedAmounts } = giving.value;
	return answer(EDIT_FORMS.donationPageGiving, submission, gone, () =>
		writeSection(db, target, submittedVersion(body), async (content) => ({
			ok: true,
			content,
			alongside: {
				owned: { minMinor, maxMinor, suggestedAmounts: encodeSuggestedAmounts(suggestedAmounts) }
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
		case EDIT_FORMS.campaignGiving:
			return saveCampaignGiving(db, target, body, gone);
		case EDIT_FORMS.campaignGoal:
			return saveCampaignGoal(db, target, body, gone);
		case EDIT_FORMS.campaignEnd:
			return saveCampaignEnd(db, target, body, gone);
		case EDIT_FORMS.campaignBenefit:
			return saveCampaignBenefit(db, target, body, gone);
		case EDIT_FORMS.campaignSettings:
			return saveDonationBox(db, target, body, gone);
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
			return saveDonationBox(db, target, body, gone);
	}
}
