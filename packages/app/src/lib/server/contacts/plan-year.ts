import { FORM_CURRENCY } from '../../forms/amounts';
import type { RecurringPlan } from '../db/schema';
import { monthKey, monthStart, SERIES_MONTHS } from '../months';

// what recurring plans billed and have still to collect, for a donor's own page (./donor-page.ts)
// and the subscribers list (./subscribers.ts) alike.
//
// a month is a UTC calendar month, as ../months.ts has it, and `now` is the caller's.

type YearPlan = Pick<
	RecurringPlan,
	'id' | 'amountMinor' | 'currency' | 'interval' | 'startedAt' | 'nextChargeAt' | 'endedAt'
> & {
	readonly active: boolean;
};

/** a gift money arrived on, by the plan it was a payment of and what is left of it after a refund. */
type PlanGift = {
	readonly planId: string | null;
	readonly receivedAt: Date;
	readonly amountMinor: number;
	/**
	 * whether every cent went back, for a reader whose `amountMinor` is then the whole gift
	 * (./donor-page.ts): it bills nothing.
	 */
	readonly refunded?: boolean;
};

/** one month of the year's plans, in minor units of the site's currency. */
export type PlanMonth = {
	readonly billedMinor: number;
	/** what the active plans still have to collect in it. */
	readonly pendingMinor: number;
	/** what the plans stopped in the current month would have collected in it. */
	readonly cancelledMinor: number;
};

/**
 * the plans' year, January to December of the one `now` is in: what each month billed, and what it
 * has still to bring in. a month a plan was charged in is done for it, whatever was refunded since.
 */
export function planYear(plans: readonly YearPlan[], gifts: readonly PlanGift[], now: Date) {
	const current = now.getUTCMonth();
	const billed = new Map<string, number>();
	for (const gift of gifts) {
		if (gift.planId === null) continue;
		const key = `${gift.planId} ${monthKey(gift.receivedAt)}`;
		billed.set(key, (billed.get(key) ?? 0) + (gift.refunded ? 0 : gift.amountMinor));
	}

	const months = Array.from({ length: SERIES_MONTHS }, (_, index): PlanMonth => {
		const key = monthKey(monthStart(now, index - current));
		const month = { billedMinor: 0, pendingMinor: 0, cancelledMinor: 0 };
		for (const plan of plans) {
			if (plan.currency !== FORM_CURRENCY) continue;
			const paid = billed.get(`${plan.id} ${key}`);
			if (paid !== undefined) month.billedMinor += paid;
			else if (plan.active && index >= current && chargesIn(plan, key))
				month.pendingMinor += plan.amountMinor;
			else if (index === current && stoppedIn(plan, key)) month.cancelledMinor += plan.amountMinor;
		}
		return month;
	});

	return {
		months,
		billedMonthMinor: months[current]?.billedMinor ?? 0,
		pendingMonthMinor: months[current]?.pendingMinor ?? 0,
		pendingYearMinor: months.reduce((sum, month) => sum + month.pendingMinor, 0)
	};
}

/** whether an active plan has a charge to come in the month `key`: a yearly one has a single month. */
function chargesIn(plan: YearPlan, key: string): boolean {
	if (plan.interval === 'monthly') return true;
	return plan.nextChargeAt !== null && monthKey(plan.nextChargeAt) === key;
}

/** whether a plan stopped in the month `key`, and so kept that month's charge from coming. */
function stoppedIn(plan: YearPlan, key: string): boolean {
	if (plan.endedAt === null || monthKey(plan.endedAt) !== key) return false;
	// `nextChargeAt` is cleared when a plan ends, so a yearly one's month is the one it began in.
	return plan.interval === 'monthly' || plan.startedAt.getUTCMonth() === plan.endedAt.getUTCMonth();
}
