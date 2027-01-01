import { describe, expect, it } from 'vitest';
import type { Failure } from '../checkout.machine';
import type { FormConfig } from '../v1';
import { UNCHALLENGEABLE } from './altcha';
import { createChallenge } from './challenge';

// what this seam decides: resolving the served ALTCHA challenge address against the config URL,
// or reporting the form unchallengeable when no address is served. ./altcha.spec.ts holds the
// fetch, retry, solve and refresh behavior.

const CONFIG: FormConfig = {
	formId: 'frm_a8x2k9',
	providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [2500],
			feeRules: {
				card: { percent: 0.029, fixedMinor: 30 },
				ach: { percent: 0.008, fixedMinor: 0 },
				apple_pay: { percent: 0.029, fixedMinor: 30 },
				google_pay: { percent: 0.029, fixedMinor: 30 },
				paypal: { percent: 0.0349, fixedMinor: 49 },
				venmo: { percent: 0.0349, fixedMinor: 49 },
				daf: { percent: 0.029, fixedMinor: 0, roundUpMinor: 100 },
				crypto: { percent: 0.01, fixedMinor: 0 },
				stock: { percent: 0, fixedMinor: 0 },
				ira_qcd: { percent: 0, fixedMinor: 0 }
			}
		}
	],
	minAmountMinor: 500,
	maxAmountMinor: 5_000_000,
	frequencies: ['one_time'],
	paymentMethods: ['card'],
	feeCoverage: 'optional',
	locale: 'en-US',
	orgLegalName: 'Acme Relief Fund',
	ein: '12-3456789',
	deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
};

const CONFIG_URL = 'https://give.example.org/api/v1/forms/frm_a8x2k9/config';

function seam() {
	const asked: string[] = [];
	const altcha = {
		fetch: ((input: RequestInfo | URL) => {
			asked.push(String(input));
			return new Promise<Response>(() => {});
		}) as typeof fetch
	};
	return { asked, seam: { altcha } };
}

describe('creating the form challenge', () => {
	it('reads the ALTCHA challenge from the served path, resolved against the config’s address', async () => {
		const { asked, seam: challengeSeam } = seam();
		const config = { ...CONFIG, altchaChallengeUrl: '/api/v1/forms/frm_a8x2k9/challenge' };
		const failures: Failure[] = [];

		createChallenge(
			config,
			document.createElement('div'),
			() => {},
			(failure) => failures.push(failure),
			{
				configUrl: CONFIG_URL,
				seam: challengeSeam
			}
		);
		await Promise.resolve();

		expect(asked).toEqual(['https://give.example.org/api/v1/forms/frm_a8x2k9/challenge']);
		expect(failures).toEqual([]);
	});

	it.each([
		['missing', undefined],
		['blank', '   ']
	])('reports unavailable without fetching when altchaChallengeUrl is %s', async (_, value) => {
		const { asked, seam: challengeSeam } = seam();
		const config = value === undefined ? CONFIG : { ...CONFIG, altchaChallengeUrl: value };
		const failures: Failure[] = [];

		const challenge = createChallenge(
			config,
			document.createElement('div'),
			() => {},
			(failure) => failures.push(failure),
			{
				configUrl: CONFIG_URL,
				seam: challengeSeam
			}
		);
		await Promise.resolve();
		challenge.reset();
		challenge.stop();

		expect(asked).toEqual([]);
		expect(failures).toHaveLength(1);
		expect(failures[0]?.message).toBe(UNCHALLENGEABLE);
		expect(failures[0]?.fix).toContain('altchaChallengeUrl');
	});
});
