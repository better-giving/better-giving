import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { href } from 'react-router';
import { formatMinor } from '../../donations/money';
import type { RecurringPlanStatus } from '../../recurring/statuses';
import type { ListedOwnRecurring, RecurringTab } from '../../supporter/dashboard/recurring';
import type { Db } from '../db/client';
import { inPage } from '../db/id-set';
import {
	donation,
	form,
	page,
	program,
	type RecurringInterval,
	recurringPlan,
	supporterPage
} from '../db/schema';
import type { Processors } from '../payments/factory';
import { isProcessor } from '../payments/provider';
import { type CancelFailure, cancelForDonor } from '../recurring/stop';
import { donorContactIds } from './own-gifts';

// Recurring gifts for the signed-in user dashboard: every recurring commitment across all
// unarchived contacts matching the signed-in email, with supports resolution and donor cancel
// delegated to `cancelForDonor` (../recurring/stop.ts).
//
// never selects `providerSubscriptionId`, `providerCustomerId`, or `contactId` onto the wire.

export type OwnRecurring = {
	readonly id: string;
	readonly status: RecurringPlanStatus;
	readonly interval: RecurringInterval;
	readonly amountMinor: number;
	readonly currency: string;
	readonly supports: { readonly name: string; readonly href: string | null };
	/** null unless active and strictly in the future relative to `now`. */
	readonly nextChargeAt: Date | null;
	readonly startedAt: Date;
	readonly endedAt: Date | null;
	/** true when this deployment cannot reach the plan's processor, so cancel is held from the start. */
	readonly unreachable: boolean;
};

export type CancelOwnRecurringResult =
	| { readonly ok: true }
	| { readonly ok: false; readonly reason: 'not_found' | CancelFailure };

/** read the Recurring gifts tab from the page URL (`active` default). */
export function readRecurringTab(search: URLSearchParams): RecurringTab {
	const raw = search.get('tab');
	if (raw === 'cancelled' || raw === 'all') return raw;
	return 'active';
}

/**
 * list every recurring plan belonging to any unarchived contact matching `email` (case ignored),
 * ordered as the Recurring gifts table shows them:
 *   1. lapsed (Payments failed), newest first
 *   2. active with a future nextChargeAt, earliest nextChargeAt first
 *   3. active with no future nextChargeAt, newest first
 *   4. cancelled, newest endedAt (or startedAt) first
 */
export async function listOwnRecurring(
	db: Db,
	processors: Processors,
	email: string,
	orgName: string,
	now: Date = new Date()
): Promise<OwnRecurring[]> {
	const contactIds = await donorContactIds(db, email);
	if (contactIds.length === 0) return [];

	const rows = await db
		.select({
			id: recurringPlan.id,
			status: recurringPlan.status,
			interval: recurringPlan.interval,
			amountMinor: recurringPlan.amountMinor,
			currency: recurringPlan.currency,
			provider: recurringPlan.provider,
			startedAt: recurringPlan.startedAt,
			nextChargeAt: recurringPlan.nextChargeAt,
			endedAt: recurringPlan.endedAt,
			supporterPageTitle: supporterPage.title,
			supporterPageSlug: supporterPage.slug,
			supporterPageStatus: supporterPage.status,
			supporterPagePublishedAt: supporterPage.publishedAt,
			supporterPageHiddenAt: supporterPage.hiddenAt,
			pageType: page.type,
			pageName: page.name,
			pageSlug: page.slug,
			pagePublished: page.published,
			formProgramId: form.programId,
			formProgramName: program.name,
			formProgramArchivedAt: program.archivedAt
		})
		.from(recurringPlan)
		.leftJoin(supporterPage, eq(supporterPage.formId, recurringPlan.formId))
		.leftJoin(page, eq(page.formId, recurringPlan.formId))
		.leftJoin(form, eq(form.id, recurringPlan.formId))
		.leftJoin(program, eq(program.id, form.programId))
		.where(inPage(recurringPlan.contactId, contactIds));

	if (rows.length === 0) return [];

	// Read each plan's latest donation program for non-supporter, non-campaign plans so a later
	// form re-pin does not rewrite what an existing recurring commitment supports.
	const needsDonationProgram = rows
		.filter(
			(r) => r.supporterPageTitle === null && !(r.pageType === 'campaign' && r.pageName !== null)
		)
		.map((r) => r.id);

	const donationPrograms = new Map<
		string,
		{ readonly id: string; readonly name: string; readonly archivedAt: Date | null }
	>();
	if (needsDonationProgram.length > 0) {
		const progRows = await db
			.select({
				recurringId: donation.recurringId,
				programId: program.id,
				programName: program.name,
				programArchivedAt: program.archivedAt
			})
			.from(donation)
			.innerJoin(program, eq(program.id, donation.programId))
			.where(and(inPage(donation.recurringId, needsDonationProgram), isNotNull(donation.programId)))
			.orderBy(desc(donation.receivedAt), desc(donation.id));
		for (const row of progRows) {
			if (row.recurringId !== null && !donationPrograms.has(row.recurringId)) {
				donationPrograms.set(row.recurringId, {
					id: row.programId,
					name: row.programName,
					archivedAt: row.programArchivedAt
				});
			}
		}
	}

	const nowMs = now.getTime();
	const plans: OwnRecurring[] = rows.map((row) => {
		const nextChargeAt =
			row.status === 'active' && row.nextChargeAt !== null && row.nextChargeAt.getTime() > nowMs
				? row.nextChargeAt
				: null;
		const unreachable = !isProcessor(row.provider) || processors.unset(row.provider).length > 0;
		return {
			id: row.id,
			status: row.status,
			interval: row.interval,
			amountMinor: row.amountMinor,
			currency: row.currency,
			supports: resolveSupports(row, donationPrograms.get(row.id) ?? null, orgName),
			nextChargeAt,
			startedAt: row.startedAt,
			endedAt: row.endedAt,
			unreachable
		};
	});

	plans.sort(compareOwnRecurring);
	return plans;
}

function resolveSupports(
	row: {
		readonly supporterPageTitle: string | null;
		readonly supporterPageSlug: string | null;
		readonly supporterPageStatus: string | null;
		readonly supporterPagePublishedAt: Date | null;
		readonly supporterPageHiddenAt: Date | null;
		readonly pageType: string | null;
		readonly pageName: string | null;
		readonly pageSlug: string | null;
		readonly pagePublished: boolean | null;
		readonly formProgramId: string | null;
		readonly formProgramName: string | null;
		readonly formProgramArchivedAt: Date | null;
	},
	donationProgram: {
		readonly id: string;
		readonly name: string;
		readonly archivedAt: Date | null;
	} | null,
	orgName: string
): OwnRecurring['supports'] {
	if (row.supporterPageTitle !== null) {
		const publicSupporter =
			row.supporterPageSlug !== null &&
			row.supporterPageHiddenAt === null &&
			row.supporterPageStatus !== 'pending' &&
			row.supporterPagePublishedAt !== null;
		return {
			name: row.supporterPageTitle,
			href:
				publicSupporter && row.supporterPageSlug !== null
					? href('/f/:slug', { slug: row.supporterPageSlug })
					: null
		};
	}
	if (row.pageType === 'campaign' && row.pageName !== null) {
		return {
			name: row.pageName,
			href:
				row.pagePublished && row.pageSlug !== null ? href('/:slug', { slug: row.pageSlug }) : null
		};
	}
	if (donationProgram !== null) {
		return {
			name: donationProgram.name,
			href:
				donationProgram.archivedAt === null
					? href('/programs/:id', { id: donationProgram.id })
					: null
		};
	}
	if (row.formProgramId !== null && row.formProgramName !== null) {
		return {
			name: row.formProgramName,
			href:
				row.formProgramArchivedAt === null ? href('/programs/:id', { id: row.formProgramId }) : null
		};
	}
	return { name: orgName, href: href('/') };
}

function rankOf(plan: OwnRecurring): number {
	if (plan.status === 'lapsed') return 0;
	if (plan.status === 'active') return plan.nextChargeAt !== null ? 1 : 2;
	return 3;
}

function compareOwnRecurring(a: OwnRecurring, b: OwnRecurring): number {
	const rankDiff = rankOf(a) - rankOf(b);
	if (rankDiff !== 0) return rankDiff;
	if (rankOf(a) === 1 && a.nextChargeAt !== null && b.nextChargeAt !== null) {
		const nextDiff = a.nextChargeAt.getTime() - b.nextChargeAt.getTime();
		if (nextDiff !== 0) return nextDiff;
		return a.id.localeCompare(b.id);
	}
	if (a.status === 'cancelled') {
		const aAt = (a.endedAt ?? a.startedAt).getTime();
		const bAt = (b.endedAt ?? b.startedAt).getTime();
		if (aAt !== bAt) return bAt - aAt;
		return b.id.localeCompare(a.id);
	}
	const startDiff = b.startedAt.getTime() - a.startedAt.getTime();
	if (startDiff !== 0) return startDiff;
	return b.id.localeCompare(a.id);
}

/**
 * cancel one recurring plan belonging to the signed-in person's contacts, delegating to
 * `cancelForDonor`. another donor's plan answers `not_found` without touching any processor.
 */
export async function cancelOwnRecurring(
	db: Db,
	processors: Processors,
	email: string,
	planId: string
): Promise<CancelOwnRecurringResult> {
	const contactIds = await donorContactIds(db, email);
	if (contactIds.length === 0) return { ok: false, reason: 'not_found' };

	const [owned] = await db
		.select({ id: recurringPlan.id })
		.from(recurringPlan)
		.where(and(eq(recurringPlan.id, planId), inPage(recurringPlan.contactId, contactIds)))
		.limit(1);
	if (owned === undefined) return { ok: false, reason: 'not_found' };

	const failed = await cancelForDonor(db, processors, owned.id);
	return failed === null ? { ok: true } : { ok: false, reason: failed };
}

export function serializeOwnRecurring(plans: readonly OwnRecurring[]): ListedOwnRecurring[] {
	return plans.map((plan) => ({
		id: plan.id,
		status: plan.status,
		interval: plan.interval,
		amount: formatMinor(plan.amountMinor, plan.currency),
		supports: plan.supports,
		nextChargeAt: plan.nextChargeAt === null ? null : plan.nextChargeAt.toISOString(),
		nextChargeOn: plan.nextChargeAt === null ? null : plan.nextChargeAt.toISOString().slice(0, 10),
		unreachable: plan.unreachable
	}));
}
