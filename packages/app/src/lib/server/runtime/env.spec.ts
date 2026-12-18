import { describe, expect, it } from 'vitest';
import type { ConfigCache } from '../api/config-cache';
import { readEnv } from './env';
import { specRateLimiters } from './rate-limiter.testing';

// pin: no other spec holds that `CONFIG_CACHE` comes through only when the host passes one, or
// that a `GOOGLE_AUTH_ADAPTER` arriving as a string is dropped. both are host bindings rather than
// strings.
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
