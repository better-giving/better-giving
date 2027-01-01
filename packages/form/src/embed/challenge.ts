// the anti-abuse check a donation form runs: ALTCHA, read from the address the served config names
// (`FormConfig.altchaChallengeUrl` in ../v1.ts).
//
// `../../package.json` exports this module as `./embed/challenge`, for the deployment's own
// fundraiser sign-up (src/routes/fundraise._index.tsx in packages/app) to use the same seam the
// embedded runtime (./runtime.ts) does rather than answer the question a second time.

import type { Failure } from '../checkout.machine';
import type { FormChallenge } from '../element';
import type { FormConfig } from '../v1';
import { createAltchaChallenge, UNCHALLENGEABLE, type AltchaSeam } from './altcha';

export type ChallengeSeams = {
	readonly altcha?: AltchaSeam;
};

export type ChallengeOptions = {
	/**
	 * the address the config was read from, which the served challenge path is resolved against.
	 *
	 * required rather than defaulted to the page's own address: on a host's page that is a stranger's
	 * site, and the challenge is the deployment's.
	 */
	readonly configUrl: string;
	/** the challenge entering interactive mode and leaving it, where a check has one. */
	readonly onInteractive?: (needed: boolean) => void;
	readonly seam?: ChallengeSeams;
};

/** a challenge that draws nothing and mints nothing, used when the config names no address. */
const DRAWS_NOTHING: FormChallenge = { reset: () => {}, stop: () => {} };

const NO_CHALLENGE_URL_FIX =
	'This deployment serves no ALTCHA challenge address (`altchaChallengeUrl`), so the form can ' +
	'run no security check and its donation endpoint refuses every gift. Serve the challenge ' +
	'endpoint and include `altchaChallengeUrl` in the form config.';

/** the form's spam check, started; its solved payload travels out through `onToken`. */
export function createChallenge(
	config: FormConfig,
	_mount: HTMLElement,
	onToken: (token: string) => void,
	onUnavailable: (failure: Failure) => void,
	options: ChallengeOptions
): FormChallenge {
	const challengePath = config.altchaChallengeUrl?.trim() ?? '';
	if (challengePath === '') {
		onUnavailable({ message: UNCHALLENGEABLE, fix: NO_CHALLENGE_URL_FIX });
		return DRAWS_NOTHING;
	}
	const url = new URL(challengePath, options.configUrl).href;
	return createAltchaChallenge(url, onToken, onUnavailable, options.seam?.altcha);
}
