import type { State } from './connect';

/**
 * whether the donor's part of the gift is over on `state`, which is when a form with a `landingUrl`
 * (./v1.ts) sends them to it.
 *
 * the thank-you, a gift the processor is still settling, and a pledge the donor has said they sent.
 * a pledge or a coin gift still waiting on the donor stays, because its screen holds the only
 * instructions they have, and so does every refusal.
 */
export function donorIsDone(state: State): boolean {
	return (
		state.step === 'success' ||
		state.step === 'processing' ||
		(state.step === 'pledged' && state.phase === 'told')
	);
}
