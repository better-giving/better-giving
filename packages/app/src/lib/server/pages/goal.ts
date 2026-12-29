import { eq, inArray } from 'drizzle-orm';
import type { PageGoal } from '../../donate/sections/types';
import type { Page } from '../../page/catalog';
import { endDayOf } from '../../page/end-date';
import type { Db } from '../db/client';
import { form, page as pageTable } from '../db/schema';
import {
	type RaisedThroughForm,
	readRaisedForProgram,
	readRaisedThroughForm,
	readRaisedThroughForms
} from '../ledger/queries';

// what a goal bar says has been given toward the goal: settled gifts, net of what was given back,
// recurring charges included and pending excluded, which is the dashboard's own raised figure
// (`readRaisedByMonth` in ../ledger/queries.ts) over fewer gifts. a campaign's are those made
// through its owned settings row; a program's are those that credit it, through any form or none.
//
// a `SUM` over the books on every draw, never stored and never cached (AGENTS.md → Ledger, gifts,
// and schema; → Storage). the process's response cache (../runtime/response-cache.ts) holds a
// capability or immutable bytes; this is a number, and a cached one would tell a donor a refunded
// gift still counts. ./goal.db.spec.ts reads `campaignRaised` across a settle and a refund to hold
// that.

/** what has been raised through the campaign whose owned settings row is `formId`. */
export async function campaignRaised(db: Db, formId: string): Promise<RaisedThroughForm> {
	const raised = await readRaisedThroughForm(db, formId);
	if (raised === null) {
		throw new Error(
			`form ${formId} is not in this database, and a page's owned row is its foreign key`
		);
	}
	return raised;
}

/**
 * `campaignRaised` for every campaign at once, by the campaign's owned settings row: one statement
 * however many campaigns there are, so a list of them asks once.
 */
export async function raisedByCampaignForm(db: Db): Promise<ReadonlyMap<string, number>> {
	const rows = await readRaisedThroughForms(
		db,
		inArray(
			form.id,
			db.select({ id: pageTable.formId }).from(pageTable).where(eq(pageTable.type, 'campaign'))
		)
	);
	return new Map(rows.map((row) => [row.formId, row.raisedMinor]));
}

/**
 * the goal bar's figures for a page whose document sets a goal, or null where it sets none — which
 * the read rule (`parsePage` in ../../page/catalog.ts) holds to campaigns alone. `formId` is the
 * page's owned settings row, and `locale` the served config's, which words the last day.
 */
export async function pageGoal(
	db: Db,
	formId: string,
	page: Page,
	locale: string
): Promise<PageGoal | null> {
	if (page.goalMinor === undefined && !page.goalSmart) return null;
	const { raisedMinor } = await campaignRaised(db, formId);
	const day = endDayOf(page);
	return {
		raisedMinor,
		goalMinor: page.goalMinor ?? smartGoal(raisedMinor),
		endsAt: day === null ? null : worded(day, locale)
	};
}

/**
 * the goal bar's figures for a program, or null where it has no goal: every settled gift crediting
 * the program, on a campaign's terms and through whatever form. a program has no last day.
 */
export async function programGoal(
	db: Db,
	program: {
		readonly id: string;
		readonly goalMinor: number | null;
		readonly goalSmart: boolean;
	},
	currency: string
): Promise<PageGoal | null> {
	if (program.goalMinor === null && !program.goalSmart) return null;
	const raisedMinor = await readRaisedForProgram(db, program.id, currency);
	return { raisedMinor, goalMinor: program.goalMinor ?? smartGoal(raisedMinor), endsAt: null };
}

/**
 * the goal that moves up as gifts come in: $100, doubled until it is over what is raised. so it is
 * never reached, and a refund can bring it back down.
 */
export function smartGoal(raisedMinor: number): number {
	let goalMinor = 100_00;
	while (goalMinor <= raisedMinor) goalMinor *= 2;
	return goalMinor;
}

/**
 * a day, `YYYY-MM-DD`, as a page states it: "December 31". the day's own midnight, worded in UTC,
 * so the words name that day whatever zone the server or the donor is in.
 */
function worded(day: string, locale: string): string {
	return new Intl.DateTimeFormat(locale, {
		month: 'long',
		day: 'numeric',
		timeZone: 'UTC'
	}).format(Date.parse(day));
}
