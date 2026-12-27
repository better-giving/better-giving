// the section cards a page's edit screen draws, the campaign's and the Donation page's: each card's
// form id, the name each of its boxes posts under, its input schema, and the seed its loader hands
// it. the cards post these ($lib/admin/), the saves parse them ($lib/server/pages/section-saves.ts),
// and the loaders seed them ($lib/server/pages/section-seeds.ts), each from here.
//
// every card's Save writes the page, at once what donors see where it is published. the presses on
// the whole page are ./publish-form.ts's.
//
// each schema is flat (AGENTS.md → Forms). a row editor posts two lists side by side — `amount[i]`
// beside `amount_label[i]` — and an emptied one posts no key. what a schema can say without the
// page in hand it says here, so the browser says it before a round trip: a box's shape, its length,
// how many rows. what needs the stored page — the benefit’s value against the smallest gift, a photo
// stored, a link nobody else holds — is the save's.
//
// pure and not under `$lib/server/**`: a component imports every name here.
import { z } from 'zod';
import { FORM_CURRENCY, readAmount, suggestedEntries } from '../forms/amounts';
import {
	amountBound,
	boundsRule,
	FORM_BENEFIT_FIELDS,
	FORM_GIVING_FIELDS,
	FORM_PROGRAM_FIELDS,
	PAGE_SWITCH_FIELDS,
	pinnedProgramRule,
	REQUIRED,
	suggestedAmountsRule
} from '../forms/input-schema';
import { readBenefit } from '../forms/benefit';
import { FORM_CHOICE_FIELDS, formChoiceRule, type FormGiving } from '../forms/giving-choice-input';
import type { ProgramMode } from '../forms/program-modes';
import { plainText, type RichTextDocument, richTextDocument } from '../rich-text/document';
import {
	AMOUNT_LABEL_MAX,
	CAMPAIGN_AMOUNTS_MAX,
	GOAL_MINOR_MAX,
	HEADING_MAX,
	SHARE_MESSAGE_MAX,
	STATEMENT_MAX
} from './catalog';
import type { PageState } from './keys';
import type { MonthlyOff } from './settings-form';

export { AMOUNT_LABEL_MAX, CAMPAIGN_AMOUNTS_MAX };

/** a campaign's description, in characters of its plain text: the editor's rule, never `parsePage`'s. */
export const STORY_MAX = 3000;

/** each card's form id, which its body names under `WHICH_FORM` and its rejection travels back on. */
export const EDIT_FORMS = {
	campaignGeneral: 'campaign-general',
	campaignMedia: 'campaign-media',
	campaignGoal: 'campaign-goal',
	campaignGiving: 'campaign-giving',
	campaignBenefit: 'campaign-benefit',
	campaignEnd: 'campaign-end',
	campaignSettings: 'campaign-settings',
	donationPageGeneral: 'donation-page-general',
	donationPageAbout: 'donation-page-about',
	donationPageGiving: 'donation-page-giving',
	donationPageSettings: 'donation-page-settings'
} as const;

export const CAMPAIGN_EDIT_FORM_IDS = [
	EDIT_FORMS.campaignGeneral,
	EDIT_FORMS.campaignMedia,
	EDIT_FORMS.campaignGoal,
	EDIT_FORMS.campaignGiving,
	EDIT_FORMS.campaignBenefit,
	EDIT_FORMS.campaignEnd,
	EDIT_FORMS.campaignSettings
] as const;
export type CampaignEditFormId = (typeof CAMPAIGN_EDIT_FORM_IDS)[number];

export const DONATION_PAGE_EDIT_FORM_IDS = [
	EDIT_FORMS.donationPageGeneral,
	EDIT_FORMS.donationPageAbout,
	EDIT_FORMS.donationPageGiving,
	EDIT_FORMS.donationPageSettings
] as const;
export type DonationPageEditFormId = (typeof DONATION_PAGE_EDIT_FORM_IDS)[number];

export type EditFormId = CampaignEditFormId | DonationPageEditFormId;

/**
 * the name each box posts under and each schema reads it by. a row's box adds its place —
 * `amount[1]`.
 */
export const EDIT_BOXES = {
	name: 'name',
	slug: 'slug',
	/** yes to moving a published campaign's link, which donors may hold. */
	move: 'move',
	/** yes to taking the link an ended campaign holds. */
	takeover: 'takeover',
	/** the description: the rich-text box's document as JSON. */
	story: 'story',
	heroImageId: 'hero_image_id',
	goalMode: 'goal_mode',
	/** the goal in major units of the page's currency, as an amount box reads one. */
	goalAmount: 'goal_amount',
	amount: 'amount',
	amountLabel: 'amount_label',
	programMode: 'program_mode',
	programId: 'program_id',
	minMinor: 'min_minor',
	maxMinor: 'max_minor',
	benefitDescription: 'benefit_description',
	benefitValue: 'benefit_value_minor',
	suggestedAmounts: 'suggested_amounts',
	openOnMonthly: 'open_on_monthly',
	dedicationOn: 'dedication_on',
	shareMessage: 'share_message',
	endDate: 'end_date',
	timeZone: 'time_zone',
	heading: 'heading',
	mission: 'mission',
	vision: 'vision',
	bannerImageId: 'banner_image_id'
} as const;

export const GOAL_MODES = ['none', 'fixed'] as const;
export type GoalMode = (typeof GOAL_MODES)[number];

const atMost = (max: number) => `at most ${max.toLocaleString('en-US')} characters`;

/** a share message as its box posts it: blank says the page's title instead. */
const shareMessageBox = z
	.string()
	.trim()
	.max(SHARE_MESSAGE_MAX, atMost(SHARE_MESSAGE_MAX))
	.optional();

/**
 * the description's plain text held to `STORY_MAX`. a post that is not a document is left to the
 * save, which refuses it under the same box by the rich-text rule.
 */
function storyLength(posted: string): string | null {
	let json: unknown;
	try {
		json = JSON.parse(posted);
	} catch {
		return null;
	}
	const doc = richTextDocument.safeParse(json);
	if (!doc.success) return null;
	return plainText(doc.data).length > STORY_MAX ? atMost(STORY_MAX) : null;
}

/**
 * General: the name and the link. `move` and `takeover` are absent until the save
 * has asked its question, and the resubmission ticks the one answered yes. the link's case is
 * repaired rather than refused: the router matches an address in any case.
 */
export const CAMPAIGN_GENERAL_INPUT = z.object({
	[EDIT_BOXES.name]: z
		.string(REQUIRED)
		.trim()
		.min(1, REQUIRED)
		.max(HEADING_MAX, atMost(HEADING_MAX)),
	[EDIT_BOXES.slug]: z.string(REQUIRED).trim().toLowerCase(),
	[EDIT_BOXES.move]: z.boolean().optional(),
	[EDIT_BOXES.takeover]: z.boolean().optional()
});

/** Media: the description, share message, and banner by its upload's id. */
export const CAMPAIGN_MEDIA_INPUT = z.object({
	[EDIT_BOXES.story]: z.string(REQUIRED).check((ctx) => {
		const said = storyLength(ctx.value);
		if (said !== null) ctx.issues.push({ code: 'custom', input: ctx.value, message: said });
	}),
	[EDIT_BOXES.shareMessage]: shareMessageBox,
	[EDIT_BOXES.heroImageId]: z.string().trim().optional()
});

/** an amount box's text read in the form currency: its problem, or null where it reads. */
const amountProblem = (text: string) => readAmount(text.trim(), FORM_CURRENCY).problem;

export const CAMPAIGN_GOAL_INPUT = z
	.object({
		[EDIT_BOXES.goalMode]: z.enum(GOAL_MODES, { error: REQUIRED }),
		[EDIT_BOXES.goalAmount]: z.string().trim().optional()
	})
	.check((ctx) => {
		const { goal_mode, goal_amount } = ctx.value;
		if (goal_mode === 'fixed') {
			const said =
				goal_amount === undefined || goal_amount === ''
					? REQUIRED
					: (amountProblem(goal_amount) ??
						((readAmount(goal_amount, FORM_CURRENCY).minor ?? 0) > GOAL_MINOR_MAX
							? 'must be a smaller amount'
							: null));
			if (said !== null) {
				ctx.issues.push({
					code: 'custom',
					input: goal_amount,
					path: [EDIT_BOXES.goalAmount],
					message: said,
					continue: true
				});
			}
		}
	});

export const CAMPAIGN_GIVING_INPUT = z
	.object({
		[EDIT_BOXES.minMinor]: amountBound(),
		[EDIT_BOXES.maxMinor]: amountBound(),
		[EDIT_BOXES.amount]: z.array(z.string().default('')).prefault([]),
		[EDIT_BOXES.amountLabel]: z
			.array(z.string().trim().max(AMOUNT_LABEL_MAX, atMost(AMOUNT_LABEL_MAX)).default(''))
			.prefault([])
	})
	.check(boundsRule)
	.check((ctx) => {
		const { amount } = ctx.value;
		if (suggestedEntries(amount).length > CAMPAIGN_AMOUNTS_MAX) {
			ctx.issues.push({
				code: 'custom',
				input: amount,
				path: [EDIT_BOXES.amount],
				message: `at most ${CAMPAIGN_AMOUNTS_MAX}`,
				continue: true
			});
			return;
		}
		amount.forEach((text, at) => {
			const said = text.trim() === '' ? null : amountProblem(text);
			if (said !== null) {
				ctx.issues.push({
					code: 'custom',
					input: text,
					path: [EDIT_BOXES.amount, at],
					message: said,
					continue: true
				});
			}
		});
	});

export const CAMPAIGN_SETTINGS_INPUT = z
	.object({ ...FORM_PROGRAM_FIELDS, ...PAGE_SWITCH_FIELDS, ...FORM_CHOICE_FIELDS })
	.check(pinnedProgramRule)
	.check(formChoiceRule);

export const CAMPAIGN_BENEFIT_INPUT = z.object(FORM_BENEFIT_FIELDS).check((ctx) => {
	const { benefit_description, benefit_value_minor } = ctx.value;
	const { problems } = readBenefit(benefit_description, benefit_value_minor);
	if (problems.description)
		ctx.issues.push({
			code: 'custom',
			input: benefit_description,
			path: [EDIT_BOXES.benefitDescription],
			message: problems.description
		});
	if (problems.value)
		ctx.issues.push({
			code: 'custom',
			input: benefit_value_minor,
			path: [EDIT_BOXES.benefitValue],
			message: problems.value
		});
});

/** the chosen day and the IANA zone of the browser that chose it, both blank for none. */
export const CAMPAIGN_END_INPUT = z.object({
	[EDIT_BOXES.endDate]: z.string().trim().optional(),
	[EDIT_BOXES.timeZone]: z.string().trim().optional()
});

/** the Donation page's General: its banner, share message and title over the donation box. */
export const DONATION_PAGE_GENERAL_INPUT = z.object({
	[EDIT_BOXES.bannerImageId]: z.string().trim().optional(),
	[EDIT_BOXES.shareMessage]: shareMessageBox,
	[EDIT_BOXES.heading]: z.string().trim().max(HEADING_MAX, atMost(HEADING_MAX)).optional()
});

/**
 * a mission or vision as its box posts it, blank for none. a posted form breaks its lines with
 * CRLF, stored as the LF the box holds, so what was saved reads as unchanged.
 */
const statementBox = z
	.string()
	.overwrite((typed) => typed.replace(/\r\n?/g, '\n'))
	.trim()
	.max(STATEMENT_MAX, atMost(STATEMENT_MAX))
	.optional();

/** the Donation page's About us: the mission and the vision. */
export const DONATION_PAGE_ABOUT_INPUT = z.object({
	[EDIT_BOXES.mission]: statementBox,
	[EDIT_BOXES.vision]: statementBox
});

/** up to `MAX_SUGGESTED_AMOUNTS` suggestions with no labels. */
export const DONATION_PAGE_GIVING_INPUT = z
	.object(FORM_GIVING_FIELDS)
	.check(boundsRule)
	.check(suggestedAmountsRule);

export const DONATION_PAGE_SETTINGS_INPUT = z
	.object({ ...FORM_PROGRAM_FIELDS, ...PAGE_SWITCH_FIELDS })
	.check(pinnedProgramRule);

/** what a card's Save answers once its write lands: the card it was. */
export type SectionSaved = { readonly saved: EditFormId };

type ProgramOption = { readonly value: string; readonly label: string };

/** the choices in either page's program select. */
export type ProgramChoices = {
	/** every active program. */
	readonly programs: readonly ProgramOption[];
	/** the archived program the page is still pinned to, which the select carries until changed. */
	readonly retired: ProgramOption | null;
};

/** a placed photo as a card draws it. */
export type PlacedPhoto = { readonly imageId: string; readonly src: string };

export type CampaignGeneralSeed = {
	readonly boxes: { readonly name: string; readonly slug: string };
};
export type CampaignMediaSeed = {
	readonly boxes: { readonly hero_image_id: string; readonly share_message: string };
	readonly hero: PlacedPhoto | null;
	/** the description's document, for the rich-text box; it posts the JSON of what it holds. */
	readonly story: RichTextDocument;
};

export type CampaignGoalSeed = {
	readonly boxes: {
		readonly goal_mode: GoalMode;
		readonly goal_amount: string;
	};
	readonly currency: string;
};
export type CampaignGivingSeed = {
	readonly boxes: {
		readonly min_minor: string;
		readonly max_minor: string;
		readonly amount: readonly string[];
		readonly amount_label: readonly string[];
	};
	/** the three-letter code every amount on the card is in. */
	readonly currency: string;
};

export type CampaignBenefitSeed = {
	readonly boxes: { readonly benefit_description: string; readonly benefit_value_minor: string };
	readonly currency: string;
};

export type CampaignEndSeed = {
	/** `YYYY-MM-DD` in the zone it was chosen in, or `''` for none. */
	readonly boxes: { readonly end_date: string };
};

export type DonationPageGeneralSeed = {
	readonly boxes: {
		readonly heading: string;
		readonly banner_image_id: string;
		readonly share_message: string;
	};
	readonly banner: PlacedPhoto | null;
};

export type DonationPageAboutSeed = {
	readonly boxes: { readonly mission: string; readonly vision: string };
};

export type DonationPageGivingSeed = {
	readonly boxes: {
		readonly min_minor: string;
		readonly max_minor: string;
		readonly suggested_amounts: readonly string[];
	};
	readonly currency: string;
};

export type DonationPageSettingsSeed = ProgramChoices & {
	readonly boxes: {
		readonly program_mode: ProgramMode;
		readonly program_id: string;
		readonly open_on_monthly: boolean;
		readonly dedication_on: boolean;
	};
	/** why the whole site takes no monthly gift now, or null. the checkbox is saved either way. */
	readonly monthlyOff: MonthlyOff | null;
};

export type CampaignSettingsSeed = DonationPageSettingsSeed & {
	readonly giving: FormGiving;
	readonly hasBenefit: boolean;
};

/** where a page stands, for the presses its editor draws ($lib/server/pages/section-seeds.ts). */
export type PageStatus = {
	readonly state: PageState;
	/** a campaign's Published switch, independent of its end date. */
	readonly published: boolean;
	/** the date still applies while the campaign is unpublished. */
	readonly ended: boolean;
	/** where donors reach the page — `/winter-coats`, `/` — or null where it holds no address. */
	readonly address: string | null;
	/** the preview route. */
	readonly preview: string;
	/** End campaign is offered: a campaign that has been published and has not ended. */
	readonly endable: boolean;
	/** Delete campaign is offered: a campaign never published. */
	readonly deletable: boolean;
};
