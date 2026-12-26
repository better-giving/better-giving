import type { Frequency } from '@better-giving/form/v1';
import {
	type ChoosableMethod,
	choosableAmong,
	type GivingChoice,
	repeatsAGift,
	WALLETS,
	type Wallet
} from '../../forms/giving-choice';
import { readConfigEnv } from '../config/env';
import type { Db } from '../db/client';
import { tickersReplacedAtStatement } from '../donations/tickers';
import { cachedCadences } from '../forms/cadence-cache';
import { cachedCoins } from '../forms/coin-cache';
import { ONE_TIME_ONLY } from '../forms/offered-cadences';
import { offeredPledgeRails, railsHere } from '../forms/published-config';
import { cachedRails } from '../forms/rail-cache';
import { createPaymentProviders, servedProcessors } from './factory';
import { givingChoiceOf, givingChoiceStatement } from './giving-choice';
import { pledgeRailsStatement } from './pledge-rails';

/** what the site can take today, and what staff chose of it. */
export type SiteOffer = {
	/** the methods a gift can be taken by, in the order a site that chose none offers them. */
	readonly methods: readonly ChoosableMethod[];
	/** the cadences one of them can be given at. */
	readonly frequencies: readonly Frequency[];
	/** the site's saved choice, or null where there is none. */
	readonly choice: GivingChoice | null;
	/** the wallets a card gift can be made with here. */
	readonly wallets: readonly Wallet[];
};

/**
 * the methods and cadences staff choose between, read as a form's served config reads them
 * (`readPublishedConfig` in ../forms/published-config.ts), off `origin`, the origin the request
 * arrived on. never throws over a processor: each cached read answers for one that did not.
 */
export async function readSiteOffer(db: Db, env: unknown, origin: string): Promise<SiteOffer> {
	const processors = createPaymentProviders(env);
	const [[pledgeRailRows, tickerRows, choices], rails, cadences, coins] = await Promise.all([
		db.batch([pledgeRailsStatement(db), tickersReplacedAtStatement(db), givingChoiceStatement(db)]),
		cachedRails(processors, origin),
		cachedCadences(processors, origin),
		cachedCoins(processors, origin)
	]);
	const here = railsHere({
		rails,
		ready: servedProcessors(readConfigEnv(env)).ready,
		coins,
		pledgeRails: offeredPledgeRails(pledgeRailRows, tickerRows)
	});
	return {
		methods: choosableAmong(here),
		frequencies: here.some(repeatsAGift) ? cadences : ONE_TIME_ONLY,
		choice: givingChoiceOf(choices),
		wallets: WALLETS.filter((wallet) => here.includes(wallet))
	};
}
