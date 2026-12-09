import {
	PAYMENT_METHODS,
	PAYPAL_SDK_PATH,
	type Contribution,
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
// client list or rail table this file cannot read is none until the next revision the sponsor sends
// replaces it.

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
	 * form's vocabulary lists them. null where the body states no table. only the rails the sponsor
	 * settles decide anything: a sponsored site's crypto is NOWPayments' reading alone
	 * (`withSponsorRails` in ../forms/offered-rails.ts).
	 */
	readonly rails: readonly PaymentMethod[] | null;
};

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
	const { revision, sponsor, contribution, clients, rails } = event.readiness;
	const columns = {
		revision,
		sponsor: JSON.stringify(sponsor),
		contribution: contribution === null ? null : JSON.stringify(contribution),
		clients: clients === null ? null : JSON.stringify(clients),
		rails: rails === null ? null : JSON.stringify(rails),
		updatedAt: new Date()
	};
	if (sponsorStanding(columns.sponsor, null, null, null) === null) {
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
			rails: sponsorReadiness.rails
		})
		.from(sponsorReadiness)
		.limit(1);
	return row === undefined
		? null
		: sponsorStanding(row.sponsor, row.contribution, row.clients, row.rails);
}

/**
 * the stored JSON read under the rules `readFormConfig` in packages/form/src/config.ts reads a
 * served config by, so nothing is served that the form would drop: a sponsor without a legal name,
 * an EIN with a digit in it and a deductibility statement is no sponsor, and a contribution whose
 * rates are not fractions in [0, 1], or whose `starts_at` names no option, is none. a client is
 * read as `readFormConfig` reads a provider: a name, a publishable key and, where present, an
 * `https:` script address on PayPal's core path, or it is dropped.
 */
export function sponsorStanding(
	sponsorJson: string,
	contributionJson: string | null,
	clientsJson: string | null,
	railsJson: string | null
): SponsorStanding | null {
	const sponsor = record(parsed(sponsorJson));
	const legalName = text(sponsor?.legal_name);
	const ein = text(sponsor?.ein);
	const deductibilityStatement = text(sponsor?.deductibility_statement);
	if (legalName === null || ein === null || deductibilityStatement === null) return null;
	if (!/\d/.test(ein)) return null;
	return {
		sponsor: { legalName: legalName.trim(), ein, deductibilityStatement },
		contribution: contributionJson === null ? null : contributionOf(parsed(contributionJson)),
		clients: clientsJson === null ? null : clientsOf(parsed(clientsJson)),
		rails: railsJson === null ? null : railsOf(parsed(railsJson))
	};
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
