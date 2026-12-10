import { PLEDGE_RAILS } from '@better-giving/form/embed/rails';
import { MAX_FEE_PERCENT } from '@better-giving/form/fee';
import {
	PAYMENT_METHODS,
	PAYPAL_SDK_PATH,
	type Contribution,
	type FeeRule,
	type Frequency,
	type PayableCoin,
	type PaymentMethod,
	type Provider,
	type Sponsor
} from '@better-giving/form/v1';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { sponsorReadiness } from '../db/schema';
import type { SettleDeps, SettleResult } from '../donations/delivery';
import type { AvailabilityEvent } from '../payments/provider';

// the stored copy of the fiscal sponsor's readiness body: written by its `availability.changed`
// event, which `settleEvent` in ../donations/settle.ts hands here from the signed delivery
// (`/api/sponsor/events`) and from the sweep's pull (../payouts/pull.ts) alike, and read by
// `readPublishedConfig` in ../forms/published-config.ts, so a page view never calls the sponsor.
//
// the body is stored as it arrived, but only where `sponsorStanding` reads a sponsor in it: a body
// naming none leaves the stored row serving. it is judged again when read, and a contribution,
// client list, rail table, cadence table, fee table or coin list this file cannot read is none until
// the next revision the sponsor sends replaces it. a field the body leaves out is "not stated", which
// is null here and is never read as an empty answer.

/** the stored body as a form serves it. */
export type SponsorStanding = {
	readonly sponsor: Sponsor & { readonly deductibilityStatement: string };
	/** null where the body states none, or states one a form would drop. */
	readonly contribution: Contribution | null;
	/**
	 * the browser halves a sponsored site's form starts from, the entries a form could start on and no
	 * others. null where the body states no list, and empty where it states one with no such entry.
	 * `sponsor` is never a name here: the browser sees the processors the sponsor settles through.
	 */
	readonly clients: readonly Provider[] | null;
	/**
	 * the ways to give the sponsor marks ready: `state` active and `offered` true, in the order the
	 * form's vocabulary lists them, crypto included: it settles through the sponsor like every other
	 * rail (`withSponsorRails` in ../forms/offered-rails.ts). null where the body states no table.
	 */
	readonly rails: readonly PaymentMethod[] | null;
	/**
	 * the repeating cadences each way to give takes, as the form's vocabulary spells them: `monthly`
	 * and `yearly` only, since `weekly` and any other word are none a form can offer. a method the body
	 * leaves out takes none. null where the body states no table.
	 */
	readonly intervals: Readonly<Partial<Record<PaymentMethod, readonly RepeatingCadence[]>>> | null;
	/**
	 * what the sponsor charges on each way to give, as a form prices a gift by. a rule this file cannot
	 * price by is left out, so the method keeps the rate a deployment prices it at without a sponsor.
	 * null where the body states no table.
	 */
	readonly feeRules: Readonly<Partial<Record<PaymentMethod, FeeRule>>> | null;
	/** the coins a crypto gift may be sent in, the entries a form could draw. null where the body states no list. */
	readonly coins: readonly PayableCoin[] | null;
};

/** a cadence that repeats, in the form's own vocabulary. */
export type RepeatingCadence = Exclude<Frequency, 'one_time'>;

const REPEATING_CADENCES: readonly RepeatingCadence[] = ['monthly', 'yearly'];

const CLIENT_NAMES: readonly string[] = ['stripe', 'paypal', 'chariot'];

const ROW_ID = 'sponsor';

/**
 * stores one readiness body: one upsert on the singleton row, which replaces it only where the
 * incoming revision is above the stored one. the database holds no such rule
 * (`sponsorReadiness.revision` in ../db/schema.ts), so the `setWhere` is the whole of it, and an
 * older or equal revision writes nothing and returns no row. a body whose sponsor a form would
 * drop writes nothing either, whatever its revision. never throws.
 */
export async function recordReadiness(
	deps: Pick<SettleDeps, 'db'>,
	event: AvailabilityEvent
): Promise<SettleResult> {
	const { revision, sponsor, contribution, clients, rails, intervals, feeRules, coins } =
		event.readiness;
	const columns = {
		revision,
		sponsor: JSON.stringify(sponsor),
		contribution: contribution === null ? null : JSON.stringify(contribution),
		clients: clients === null ? null : JSON.stringify(clients),
		rails: rails === null ? null : JSON.stringify(rails),
		intervals: intervals === null ? null : JSON.stringify(intervals),
		feeRules: feeRules === null ? null : JSON.stringify(feeRules),
		coins: coins === null ? null : JSON.stringify(coins),
		updatedAt: new Date()
	};
	if (sponsorStanding({ sponsor: columns.sponsor }) === null) {
		try {
			console.error(
				'the sponsor’s readiness names no sponsor a form can serve, so it is ignored:',
				{
					id: event.id,
					revision
				}
			);
		} catch {
			// nothing to report it to, and nothing this function may throw.
		}
		return {
			ok: true,
			outcome: 'ignored',
			detail: `readiness revision ${revision} names no sponsor a form can serve; nothing changed.`
		};
	}
	let written: readonly unknown[];
	try {
		written = await deps.db
			.insert(sponsorReadiness)
			.values({ id: ROW_ID, ...columns })
			.onConflictDoUpdate({
				target: sponsorReadiness.id,
				set: columns,
				setWhere: sql`excluded.revision > ${sponsorReadiness.revision}`
			})
			.returning({ id: sponsorReadiness.id });
	} catch (error) {
		try {
			console.error('storing the sponsor’s readiness failed:', error);
		} catch {
			// nothing to report it to, and nothing this function may throw.
		}
		return {
			ok: false,
			reason: 'incomplete',
			detail: `readiness revision ${revision} could not be stored, so it is worth delivering again.`
		};
	}
	if (written.length === 0) {
		return {
			ok: true,
			outcome: 'ignored',
			detail: `readiness revision ${revision} is not newer than the one stored; nothing changed.`
		};
	}
	return { ok: true, outcome: 'updated', detail: `readiness revision ${revision} is stored.` };
}

/** the stored body as a form serves it, or null where there is none or none this file can read. */
export async function readSponsorStanding(db: Db): Promise<SponsorStanding | null> {
	const [row] = await db
		.select({
			sponsor: sponsorReadiness.sponsor,
			contribution: sponsorReadiness.contribution,
			clients: sponsorReadiness.clients,
			rails: sponsorReadiness.rails,
			intervals: sponsorReadiness.intervals,
			feeRules: sponsorReadiness.feeRules,
			coins: sponsorReadiness.coins
		})
		.from(sponsorReadiness)
		.limit(1);
	return row === undefined ? null : sponsorStanding(row);
}

/**
 * the stored JSON read under the rules `readFormConfig` in packages/form/src/config.ts reads a
 * served config by, so nothing is served that the form would drop: a sponsor without a legal name,
 * an EIN with a digit in it and a deductibility statement is no sponsor, and a contribution whose
 * rates are not fractions in [0, 1], or whose `starts_at` names no option, is none. a client is
 * read as `readFormConfig` reads a provider: a name, a publishable key and, where present, an
 * `https:` script address on PayPal's core path, or it is dropped.
 */
export function sponsorStanding(stored: {
	readonly sponsor: string;
	readonly contribution?: string | null;
	readonly clients?: string | null;
	readonly rails?: string | null;
	readonly intervals?: string | null;
	readonly feeRules?: string | null;
	readonly coins?: string | null;
}): SponsorStanding | null {
	const { contribution, clients, rails, intervals, feeRules, coins } = stored;
	const sponsor = record(parsed(stored.sponsor));
	const legalName = text(sponsor?.legal_name);
	const ein = text(sponsor?.ein);
	const deductibilityStatement = text(sponsor?.deductibility_statement);
	if (legalName === null || ein === null || deductibilityStatement === null) return null;
	if (!/\d/.test(ein)) return null;
	return {
		sponsor: { legalName: legalName.trim(), ein, deductibilityStatement },
		contribution:
			contribution === undefined || contribution === null
				? null
				: contributionOf(parsed(contribution)),
		clients: clients === undefined || clients === null ? null : clientsOf(parsed(clients)),
		rails: rails === undefined || rails === null ? null : railsOf(parsed(rails)),
		intervals:
			intervals === undefined || intervals === null ? null : intervalsOf(parsed(intervals)),
		feeRules: feeRules === undefined || feeRules === null ? null : feeRulesOf(parsed(feeRules)),
		coins: coins === undefined || coins === null ? null : coinsOf(parsed(coins))
	};
}

function intervalsOf(value: unknown): SponsorStanding['intervals'] {
	const table = record(value);
	if (table === null) return null;
	const offered: Partial<Record<PaymentMethod, readonly RepeatingCadence[]>> = {};
	for (const method of PAYMENT_METHODS) {
		// a wallet the body leaves out takes card's: the sponsor settles it as a card
		// (`settledRail` in ../payments/sponsor.ts). an explicit `null` is "not offered", as it is for
		// any method.
		const stated =
			method in table ? table[method] : WALLETS.includes(method) ? table.card : undefined;
		const cadences = Array.isArray(stated)
			? REPEATING_CADENCES.filter((cadence) => stated.includes(cadence))
			: [];
		offered[method] = cadences;
	}
	return offered;
}

/** the ways to give the sponsor settles as a card. */
const WALLETS: readonly PaymentMethod[] = ['apple_pay', 'google_pay'];

function feeRulesOf(value: unknown): SponsorStanding['feeRules'] {
	const table = record(value);
	if (table === null) return null;
	const rules: Partial<Record<PaymentMethod, FeeRule>> = {};
	for (const method of PAYMENT_METHODS) {
		// no processor stands behind a pledge rail, so the sponsor prices none (`PLEDGE_FEE_RULE`).
		if ((PLEDGE_RAILS as readonly string[]).includes(method)) continue;
		// a wallet the body leaves out is priced as the card it settles as, as in `intervalsOf`; an
		// explicit `null` states no rule, and the method keeps the deployment's rate.
		const rule = feeRuleOf(
			record(method in table ? table[method] : WALLETS.includes(method) ? table.card : undefined)
		);
		if (rule !== null) rules[method] = rule;
	}
	return rules;
}

/**
 * one rule as `estimateFee` in packages/form/src/fee.ts prices by: a rate that is a fraction no wider
 * than `MAX_FEE_PERCENT`, whole minor units, and a cap or step only where one is stated.
 *
 * the sponsor's `cap_minor` caps the whole fee allowance, the percent part and `fixed_minor` together:
 * the fixed charge is added first, then the cap applied, then any round-up. `FeeRule.capMinor` bounds
 * the percent part alone with the fixed charge added above it, so the stored cap is that cap less the
 * fixed charge. a cap under the fixed charge leaves no percent part and the fee is the cap itself,
 * a flat charge of that size.
 */
function feeRuleOf(source: Record<string, unknown> | null): FeeRule | null {
	if (source === null) return null;
	const { percent, fixed_minor: fixed, cap_minor: cap, round_up_minor: step } = source;
	if (typeof percent !== 'number' || !Number.isFinite(percent)) return null;
	if (percent < 0 || percent > MAX_FEE_PERCENT) return null;
	if (!isWhole(fixed)) return null;
	if (cap !== undefined && cap !== null && !isWhole(cap)) return null;
	if (step !== undefined && step !== null && !(isWhole(step) && step > 0)) return null;
	const capped = cap === undefined || cap === null ? null : (cap as number);
	return {
		percent,
		fixedMinor: capped === null ? fixed : Math.min(fixed, capped),
		...(capped === null ? {} : { capMinor: Math.max(capped - fixed, 0) }),
		...(step === undefined || step === null ? {} : { roundUpMinor: step as number })
	};
}

function isWhole(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** the coins of a readiness body's `coins` list that a form could draw, or null where it is no list. */
export function coinsOf(value: unknown): readonly PayableCoin[] | null {
	if (!Array.isArray(value)) return null;
	return value.flatMap((entry): PayableCoin[] => {
		const source = record(entry);
		const coin = text(source?.coin);
		const ticker = text(source?.ticker);
		const name = text(source?.name);
		const network = text(source?.network);
		if (coin === null || ticker === null || name === null || network === null) return [];
		if (typeof source?.memo_required !== 'boolean') return [];
		const logo = source.logo;
		return [
			{
				coin,
				ticker,
				name,
				network,
				memoRequired: source.memo_required,
				...(typeof logo === 'string' && isHttps(logo) ? { logo } : {}),
				...(typeof source.popular === 'boolean' ? { popular: source.popular } : {}),
				...(typeof source.stablecoin === 'boolean' ? { stablecoin: source.stablecoin } : {})
			}
		];
	});
}

function isHttps(address: string): boolean {
	try {
		return new URL(address).protocol === 'https:';
	} catch {
		return false;
	}
}

function clientsOf(value: unknown): readonly Provider[] | null {
	if (!Array.isArray(value)) return null;
	return value.flatMap((entry): Provider[] => {
		const source = record(entry);
		const name = text(source?.name);
		const publishableKey = text(source?.publishable_key);
		if (name === null || publishableKey === null || !CLIENT_NAMES.includes(name)) return [];
		const sdkUrl = source?.sdk_url;
		if (sdkUrl === undefined || sdkUrl === null) return [{ name, publishableKey }];
		return typeof sdkUrl === 'string' && isPaypalCore(sdkUrl)
			? [{ name, publishableKey, sdkUrl }]
			: [];
	});
}

function isPaypalCore(address: string): boolean {
	try {
		const url = new URL(address);
		return url.protocol === 'https:' && url.pathname === PAYPAL_SDK_PATH;
	} catch {
		return false;
	}
}

function railsOf(value: unknown): readonly PaymentMethod[] | null {
	const table = record(value);
	if (table === null) return null;
	return PAYMENT_METHODS.filter((method) => {
		const rail = record(table[method]);
		return rail?.state === 'active' && rail.offered === true;
	});
}

function contributionOf(value: unknown): Contribution | null {
	const source = record(value);
	const options = source?.options;
	if (!Array.isArray(options) || options.length === 0 || !options.every(isRate)) return null;
	const startsAt = source?.starts_at ?? null;
	if (startsAt === null) return { options };
	return isRate(startsAt) && options.includes(startsAt) ? { options, startsAt } : null;
}

function isRate(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function record(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

function text(value: unknown): string | null {
	return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function parsed(json: string): unknown {
	try {
		return JSON.parse(json);
	} catch {
		return null;
	}
}
