import { eq } from 'drizzle-orm';
import { groupedEntry } from '../../forms/amounts';
import { siteOffers } from '../../forms/giving-choice';
import type { SettingsSeed } from '../../page/settings-form';
import type { Db } from '../db/client';
import { type Page, program } from '../db/schema';
import { readSiteOffer } from '../payments/site-offer';
import type { StoredForm } from '../forms/queries';
import { readActivePrograms } from '../programs/queries';
import { readableContent, readContent } from './document';
import { readOwnedRow } from './queries';

// what a page's edit screen reads beside its cards' seeds (./section-seeds.ts): whether the page
// reads at all, and its donation settings.
//
// **the donation settings** are the owned settings row's, drawn as a form's program and giving
// groups are drawn, with the page's two switches beside them, which are the document's `switches`
// and never the row's: where the box opens is a fact about the page, and a form has no such
// setting.

/** whether the read rule refuses `row`'s content, so its editor is a notice in place of its cards. */
export function isUnreadable(row: Page): boolean {
	return !readContent(row).ok;
}

/**
 * the donation settings as the edit screen's cards are seeded with them. `monthlyOff` is the whole
 * site's, never one campaign's: what the site can take, off `origin`, the origin the request arrived
 * on, less what staff left out under Payments.
 */
export async function readEditorSettings(
	db: Db,
	env: unknown,
	row: Page,
	origin: string
): Promise<SettingsSeed> {
	const [settings, active, offer] = await Promise.all([
		readOwnedRow(db, row),
		readActivePrograms(db),
		readSiteOffer(db, env, origin)
	]);
	const programs = active.map((cause) => ({ value: cause.id, label: cause.name }));
	const pinned = settings.programId;
	let retired: SettingsSeed['retired'] = null;
	if (pinned !== null && !programs.some((cause) => cause.value === pinned)) {
		const [held] = await db
			.select({ value: program.id, label: program.name })
			.from(program)
			.where(eq(program.id, pinned));
		retired = held ?? null;
	}
	const offered = siteOffers(offer);
	return {
		boxes: settingsBoxes(settings),
		giving: { offered, wallets: offer.wallets, own: settings.givingChoice },
		currency: settings.currency,
		programs,
		retired,
		switches: switchBoxes(row),
		monthlyOff: !offer.frequencies.includes('monthly')
			? 'no_account'
			: offered.some(({ frequencies }) => frequencies.includes('monthly'))
				? null
				: 'not_chosen'
	};
}

function switchBoxes(row: Page): SettingsSeed['switches'] {
	const { openOnMonthly, dedicationOn } = readableContent(row).switches;
	return { open_on_monthly: openOnMonthly, dedication_on: dedicationOn };
}

function settingsBoxes(settings: StoredForm): SettingsSeed['boxes'] {
	const entry = (minor: number | null) =>
		minor === null ? '' : groupedEntry(minor, settings.currency);
	const amounts = settings.suggestedAmounts.map(entry);
	return {
		program_mode: settings.programMode,
		program_id: settings.programId ?? '',
		min_minor: entry(settings.minMinor),
		max_minor: entry(settings.maxMinor),
		benefit_description: settings.benefitDescription ?? '',
		benefit_value_minor: entry(settings.benefitValueMinor),
		// one blank row where none are suggested, as the form screen opens one: a box to type in.
		suggested_amounts: amounts.length > 0 ? amounts : ['']
	};
}
