import type { Db } from '../db/client';
import { createPaymentProviders } from './factory';
import { levelWalletDomains } from './wallet-domains';
import { walletHosts } from './wallet-hosts';

// what saving a form's sites does on the processor: every hostname this deployment's forms are on,
// registered for Apple Pay and Google Pay, so a donor on a newly added site is offered them.
//
// called after the form's write and never in front of it: the sites are saved whatever Stripe says.
// the hostnames are the deployment's own and every form's stored sites (./wallet-hosts.ts), never
// anything the body named. `levelWalletDomains` (./wallet-domains.ts) leaves a hostname untouched
// once Stripe holds it switched on with every wallet active, so a save spends one read of the
// account when every hostname is there; a hostname Stripe holds inactive or refuses is pressed
// again on every save until it gets there. nothing is shown on the form screen about how it went:
// what did not land goes to the logs, and Payments' Register all sites press
// (src/routes/_app.admin.payments.$processor.tsx) reads the account and acts on the same set.
//
// a deployment holding no Stripe key does nothing here. it draws no wallet button anywhere, so there
// is nothing for a new site to be short of.

/** register every form's sites for wallet buttons, logging what did not land. */
export async function levelFormWallets(env: unknown, db: Db, requestUrl: string): Promise<void> {
	const processors = createPaymentProviders(env);
	if (!processors.configured.includes('stripe')) return;

	const asked = await walletHosts(env, db, requestUrl);
	const levelled = await levelWalletDomains(processors.for('stripe'), asked.hosts);
	if (levelled.state === 'unreadable') {
		console.error('a form’s sites saved and Stripe could not be read:', levelled.detail);
		return;
	}
	for (const host of levelled.hosts) {
		if (host.standing.state === 'registered' && host.standing.complete) continue;
		console.warn(
			`\`${host.standing.host}\` draws no wallet yet:`,
			host.detail ?? host.standing.state
		);
	}
}
