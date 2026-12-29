import { createChallenge } from '@better-giving/form/embed/challenge';
import type { FormConfig } from '@better-giving/form/v1';
import { useEffect, useRef, useState } from 'react';
import { CHALLENGE_FIELD } from './forms';

// the spam check a start runs: the one a donation runs, Turnstile where both its keys are set and
// ALTCHA otherwise, drawn by the donation form's own widget.

/** the two values the widget reads off a served config to pick its check and draw it. */
export type ChallengeConfig = Pick<FormConfig, 'turnstileSiteKey' | 'altchaChallengeUrl'>;

/**
 * the donation form's spam check, drawn into the start form with its answer in `CHALLENGE_FIELD`.
 * a token or a payload clears one post, so each new `answer` from the action starts another.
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
	useEffect(() => {
		const node = mount.current;
		if (node === null) return;
		// the widget reads these two of a served config and nothing else (`createChallenge` in
		// packages/form/src/embed/challenge.ts and ./turnstile.ts).
		const started = createChallenge(config as FormConfig, node, setToken, () => setToken(''), {
			configUrl: node.ownerDocument.URL
		});
		widget.current = started;
		return () => {
			started.stop();
			widget.current = null;
		};
	}, [config]);
	useEffect(() => {
		if (answer === undefined) return;
		setToken('');
		widget.current?.reset();
	}, [answer]);
	// both checks run invisible: ALTCHA draws nothing into `mount`, and Turnstile draws only once it
	// needs an interaction (`appearance` in packages/form/src/embed/turnstile.ts). so the mount gets
	// no 65px widget box and the provider's line stands alone in the slot (spam-check-css.usage.md).
	const provider = PROVIDER_LINE[config.altchaChallengeUrl === undefined ? 'turnstile' : 'altcha'];
	return (
		<div className="ds-spam-slot">
			<div ref={mount} />
			<span className="ds-spam-check-by">
				Protected by <a href={provider.href}>{provider.name}</a>
			</span>
			<input type="hidden" name={CHALLENGE_FIELD} value={token} />
		</div>
	);
}

const PROVIDER_LINE = {
	altcha: { name: 'ALTCHA', href: 'https://altcha.org/' },
	turnstile: {
		name: 'Cloudflare Turnstile',
		href: 'https://www.cloudflare.com/products/turnstile/'
	}
} as const;
