import { solveChallenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
import type { Challenge } from 'altcha-lib/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	ALTCHA_LIFETIME_SECONDS,
	createAltcha,
	createInProcessSpendStore,
	type SpendStore
} from './altcha';

// the proof of work the donation form solves where no Turnstile pair is set. each case solves a real
// challenge with the library's own solver, the one the widget runs, so a payload here is a payload a
// browser would send.

async function solve(challenge: Challenge): Promise<string> {
	const solution = await solveChallenge({ challenge, deriveKey });
	if (solution === null) throw new Error('the challenge did not solve');
	return btoa(JSON.stringify({ challenge, solution }));
}

afterEach(() => {
	vi.useRealTimers();
});

describe('verify', () => {
	it('accepts a solved challenge it issued', async () => {
		const altcha = createAltcha();
		const payload = await solve(await altcha.challenge());

		expect(await altcha.verify(payload)).toEqual({ ok: true });
	});

	it('refuses a wrong solution', async () => {
		const altcha = createAltcha();
		const challenge = await altcha.challenge();
		const payload = btoa(
			JSON.stringify({ challenge, solution: { counter: 1, derivedKey: '00'.repeat(32) } })
		);

		expect(await altcha.verify(payload)).toMatchObject({ ok: false, reason: 'rejected' });
	});

	it('refuses the same solution a second time', async () => {
		const altcha = createAltcha();
		const payload = await solve(await altcha.challenge());

		expect(await altcha.verify(payload)).toEqual({ ok: true });
		expect(await altcha.verify(payload)).toMatchObject({ ok: false, reason: 'rejected' });
	});

	it('refuses a solution submitted twice at once, once', async () => {
		const altcha = createAltcha();
		const payload = await solve(await altcha.challenge());

		const answers = await Promise.all([altcha.verify(payload), altcha.verify(payload)]);
		expect(answers.filter((answer) => answer.ok)).toHaveLength(1);
	});

	it('refuses a challenge past its lifetime', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const altcha = createAltcha();
		const payload = await solve(await altcha.challenge());

		vi.setSystemTime(Date.now() + (ALTCHA_LIFETIME_SECONDS + 1) * 1000);
		expect(await altcha.verify(payload)).toMatchObject({ ok: false, reason: 'rejected' });
	});

	it('refuses a challenge another process issued', async () => {
		const payload = await solve(await createAltcha().challenge());

		expect(await createAltcha().verify(payload)).toMatchObject({ ok: false, reason: 'rejected' });
	});

	it('accepts, once, a challenge a sibling issued on the same secret and the same store', async () => {
		const spent = createInProcessSpendStore();
		const issuer = createAltcha({ signingSecret: 'shared', spendStore: spent });
		const verifier = createAltcha({ signingSecret: 'shared', spendStore: spent });
		const payload = await solve(await issuer.challenge());

		expect(await verifier.verify(payload)).toEqual({ ok: true });
		expect(await verifier.verify(payload)).toMatchObject({ ok: false, reason: 'rejected' });
		expect(await issuer.verify(payload)).toMatchObject({ ok: false, reason: 'rejected' });
	});

	it('refuses a challenge signed on another secret, whatever store it shares', async () => {
		const spent = createInProcessSpendStore();
		const payload = await solve(
			await createAltcha({ signingSecret: 'one', spendStore: spent }).challenge()
		);

		expect(
			await createAltcha({ signingSecret: 'other', spendStore: spent }).verify(payload)
		).toMatchObject({ ok: false, reason: 'rejected' });
	});

	it('refuses rather than throws when the spend store fails, handing it the challenge’s own nonce and expiry', async () => {
		const spend = vi.fn<SpendStore['spend']>(() => Promise.reject(new Error('store unreachable')));
		const altcha = createAltcha({ spendStore: { spend } });
		const challenge = await altcha.challenge();

		expect(await altcha.verify(await solve(challenge))).toMatchObject({
			ok: false,
			reason: 'unavailable'
		});
		expect(spend).toHaveBeenCalledTimes(1);
		expect(spend).toHaveBeenCalledWith(challenge.parameters.nonce, challenge.parameters.expiresAt);
	});

	it('tells a store that failed from a solution already used', async () => {
		const failing = createAltcha({
			spendStore: { spend: () => Promise.reject(new Error('store unreachable')) }
		});
		const failed = await failing.verify(await solve(await failing.challenge()));

		const used = createAltcha({ spendStore: { spend: async () => false } });
		const replayed = await used.verify(await solve(await used.challenge()));

		// the store's outage is not the donor's to fix, so it reads as `unavailable`, the reason a
		// fresh challenge does not answer (`challenge_unavailable` in ../donations/quote.ts).
		expect(failed).toMatchObject({ ok: false, reason: 'unavailable' });
		expect(replayed).toMatchObject({ ok: false, reason: 'rejected' });
	});

	it('refuses, and carries the error, where the spend store throws before returning a promise', async () => {
		const altcha = createAltcha({
			spendStore: {
				spend: () => {
					throw new Error('store misconfigured');
				}
			}
		});

		const failed = await altcha.verify(await solve(await altcha.challenge()));

		expect(failed).toMatchObject({ ok: false, reason: 'unavailable' });
		expect(failed.ok || failed.detail).toContain('store misconfigured');
	});

	it('carries the spend store’s own error in an outage’s detail, for the log', async () => {
		const failing = createAltcha({
			spendStore: { spend: () => Promise.reject(new Error('store unreachable')) }
		});

		const failed = await failing.verify(await solve(await failing.challenge()));

		expect(failed.ok || failed.detail).toContain('store unreachable');
	});

	it('does not spend a nonce on a solution that fails verification', async () => {
		const spend = vi.fn<SpendStore['spend']>(async () => true);
		const altcha = createAltcha({ spendStore: { spend } });
		const challenge = await altcha.challenge();
		const payload = btoa(
			JSON.stringify({ challenge, solution: { counter: 1, derivedKey: '00'.repeat(32) } })
		);

		expect(await altcha.verify(payload)).toMatchObject({ ok: false, reason: 'rejected' });
		expect(spend).not.toHaveBeenCalled();
	});

	it.each([
		['no payload', undefined],
		['a payload that is not base64 JSON', 'not a payload'],
		['a payload of the wrong shape', btoa(JSON.stringify({ challenge: 1, solution: 2 }))],
		['an oversized payload', 'a'.repeat(10_000)]
	])('refuses %s', async (_, payload) => {
		expect(await createAltcha().verify(payload)).toMatchObject({ ok: false, reason: 'rejected' });
	});
});

describe('the in-process spend store', () => {
	it('spends a nonce once while its challenge lives', async () => {
		const store = createInProcessSpendStore();
		const until = Date.now() / 1000 + 60;

		expect(await store.spend('n1', until)).toBe(true);
		expect(await store.spend('n1', until)).toBe(false);
		expect(await store.spend('n2', until)).toBe(true);
	});

	it('forgets a nonce once its challenge has expired, so the map stays bounded', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const store = createInProcessSpendStore();
		const until = Date.now() / 1000 + 60;
		await store.spend('n1', until);

		vi.setSystemTime(Date.now() + 61_000);
		expect(await store.spend('n2', until + 3_600)).toBe(true);
		// n1 was swept by the spend above, so the same nonce reads as unspent.
		expect(await store.spend('n1', until + 3_600)).toBe(true);
	});

	it('answers true to one of two concurrent spends of a nonce', async () => {
		const store = createInProcessSpendStore();
		const until = Date.now() / 1000 + 60;

		const answers = await Promise.all([store.spend('n', until), store.spend('n', until)]);
		expect(answers.filter(Boolean)).toHaveLength(1);
	});
});
