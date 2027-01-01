// the spam check every donation submission and supporter campaign start owes: the self-hosted
// ALTCHA proof of work (./altcha.ts).

import type { Altcha } from './altcha';

/** a submission's claim to have cleared the spam check. */
export type ChallengeCheck = {
	/** `QuoteRequest.altchaPayload`, the widget's base64 payload, trusted for nothing yet. */
	readonly altchaPayload: string | undefined;
};

/**
 * `rejected` is the donor's payload, which a fresh challenge fixes; `unavailable` is a spend store
 * outage, which no fresh challenge fixes. `detail` and `operatorFix` are separate fields because
 * they have two readers: `detail` may reach a 4xx body on `rejected`, while `operatorFix` is for
 * the deployment's log and never echoed to a donor (`challengeRefusal` in ../donations/quote.ts).
 */
export type ChallengeResult =
	| { readonly ok: true }
	| {
			readonly ok: false;
			readonly reason: 'rejected' | 'unavailable';
			readonly detail: string;
			readonly operatorFix: string | null;
	  };

/** what a donor's page does about a refused challenge. */
export const CHALLENGE_RETRY_FIX =
	'Solve a fresh challenge from `GET /api/v1/forms/{formId}/challenge` and send its payload ' +
	'as `altchaPayload`. A challenge clears one submission.';

/** what a caller does about a check that could not be made. */
export const CHALLENGE_UNAVAILABLE_FIX =
	'Nothing about the request is wrong and nothing was charged. Try again shortly; if it ' +
	'persists, the store this deployment records spent ALTCHA solutions in is not answering, and ' +
	'the cause is in its logs.';

/** runs this deployment's ALTCHA spam check against `check`. never throws. */
export function verifyChallenge(check: ChallengeCheck, altcha: Altcha): Promise<ChallengeResult> {
	return altcha.verify(check.altchaPayload);
}
