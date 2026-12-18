import { describe, expect, it } from 'vitest';
import type { ConfigCache } from '../api/config-cache';
import { readEnv } from './env';
import { specRateLimiters } from './rate-limiter.testing';

// pin: `CONFIG_CACHE` forwarding/omission and ignoring a string-sourced `GOOGLE_AUTH_ADAPTER`
// are non-string host-binding seams that no other spec checks directly.
describe('readEnv', () => {
	const cache: ConfigCache = { get: async () => null, put: async () => {} };

	it('carries the host’s config cache through as CONFIG_CACHE', () => {
		expect(readEnv({}, specRateLimiters(), undefined, cache).CONFIG_CACHE).toBe(cache);
	});

	it('has no CONFIG_CACHE key where the host passes none', () => {
		expect('CONFIG_CACHE' in readEnv({}, specRateLimiters())).toBe(false);
	});

	it('has no GOOGLE_AUTH_ADAPTER key when omitted, even if present on string source', () => {
		const env = readEnv(
			{ GOOGLE_AUTH_ADAPTER: 'not-an-adapter' } as Record<string, string | undefined>,
			specRateLimiters()
		);
		expect('GOOGLE_AUTH_ADAPTER' in env).toBe(false);
	});
});
