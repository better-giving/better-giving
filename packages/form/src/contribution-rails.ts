import type { Frequency, PaymentMethod } from './v1';

/**
 * the rails that take no contribution: a fund's grant, a coin and the two pledges
 * (`QuoteRequest.contributionMinor` in ./v1.ts).
 *
 * a file of its own, so a fork that takes a contribution on another rail edits no flow code here; its
 * quote endpoint has to take one on that rail too. it is outside ./v1.ts, whose lists never lose a
 * member, and is not in the package's `exports`.
 */
export const RAILS_WITHOUT_CONTRIBUTION: readonly PaymentMethod[] = [
	'daf',
	'crypto',
	'stock',
	'ira_qcd'
];

/** the cadences that take no contribution, a list here for the same reason. */
export const CADENCES_WITHOUT_CONTRIBUTION: readonly Frequency[] = ['monthly', 'yearly'];
