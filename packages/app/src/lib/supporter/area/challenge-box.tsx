import { createChallenge } from '@better-giving/form/embed/challenge';
import type { FormConfig } from '@better-giving/form/v1';
import { useEffect, useRef, useState } from 'react';
import { CHALLENGE_FIELD } from './forms';

// the spam check a start runs: the ALTCHA check a donation runs, wired through the donation form's
// own challenge module.

/** the value the challenge module reads off a served config to fetch its challenge. */
export type ChallengeConfig = Pick<FormConfig, 'altchaChallengeUrl'>;

/**
 * the donation form's spam check, wired into the start form with its answer in `CHALLENGE_FIELD`.
 * a payload clears one post, so each new `answer` from the action starts another.
 */
export function ChallengeBox({
	config,
	answer
}: {
	readonly config: ChallengeConfig;
	readonly answer: unknown;
}) {
	const mount = useRef<HTMLDivElement>(null);
	const widget = useRef<ReturnType<typeof createChallenge> | null>(null);
	const [token, setToken] = useState('');
	const challengeUrl = config.altchaChallengeUrl;
	// keyed on the URL string so a fresh config object from loader revalidation does not restart
	// the check.
	useEffect(() => {
		const node = mount.current;
		if (node === null) return;
		// `createChallenge` reads `altchaChallengeUrl` off a served config
		// (packages/form/src/embed/challenge.ts).
		const started = createChallenge(
			{ altchaChallengeUrl: challengeUrl } as FormConfig,
			node,
			setToken,
			() => setToken(''),
			{ configUrl: node.ownerDocument.URL }
		);
		widget.current = started;
		return () => {
			started.stop();
			widget.current = null;
		};
	}, [challengeUrl]);
	useEffect(() => {
		if (answer === undefined) return;
		setToken('');
		widget.current?.reset();
	}, [answer]);
	// ALTCHA runs invisible and draws nothing into `mount`, so the mount gets no 65px widget box and
	// the provider's line stands alone in the slot (spam-check-css.usage.md).
	return (
		<div className="ds-spam-slot">
			<div ref={mount} />
			<span className="ds-spam-check-by">
				Protected by <a href="https://altcha.org/">ALTCHA</a>
			</span>
			<input type="hidden" name={CHALLENGE_FIELD} value={token} />
		</div>
	);
}
