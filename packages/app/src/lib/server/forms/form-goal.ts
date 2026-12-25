import type { FormConfig } from '@better-giving/form/v1';
import type { Db } from '../db/client';
import { readRaisedThroughForm } from '../ledger/queries';
import type { FormRecord } from './form-input';

/**
 * `config` with the form's goal and what has been given toward it, and as it came where the form has
 * none. the figure is the one a campaign's bar states (`campaignRaised` in ../pages/goal.ts).
 *
 * kept off `publishedConfig`, which the quote reads too: the sum is for a screen that draws it. a
 * config that went through here with a goal on it holds a total, so nothing may cache it.
 */
export async function withGoal(
	db: Db,
	form: Pick<FormRecord, 'id' | 'goalMinor'>,
	config: FormConfig
): Promise<FormConfig> {
	if (form.goalMinor === null) return config;
	const raised = await readRaisedThroughForm(db, form.id);
	return { ...config, goal: { goalMinor: form.goalMinor, raisedMinor: raised?.raisedMinor ?? 0 } };
}
