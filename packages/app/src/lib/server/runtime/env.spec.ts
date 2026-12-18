import { describe, expect, it } from 'vitest';
import type { ConfigCache } from '../api/config-cache';
import type { GoogleAuthAdapter } from '../auth/google';
import { readEnv } from './env';
import { specRateLimiters } from './rate-limiter.testing';

describe('readEnv', () => {
	const cache: ConfigCache = { get: async () => null, put: async () => {} };
	const googleAdapter: GoogleAuthAdapter = {
		start: async () => ({ ok: false, reason: 'unconfigured' }),
		verify: async () => ({ ok: false, reason: 'unconfigured' })
	};

	it('carries the host’s config cache through as CONFIG_CACHE', () => {
		expect(readEnv({}, specRateLimiters(), undefined, cache).CONFIG_CACHE).toBe(cache);
	});

	it('has no CONFIG_CACHE key where the host passes none', () => {
		expect('CONFIG_CACHE' in readEnv({}, specRateLimiters())).toBe(false);
	});

	it('carries GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET when present', () => {
		const env = readEnv(
			{ GOOGLE_CLIENT_ID: 'client-id', GOOGLE_CLIENT_SECRET: 'client-secret' },
			specRateLimiters()
		);
		expect(env.GOOGLE_CLIENT_ID).toBe('client-id');
		expect(env.GOOGLE_CLIENT_SECRET).toBe('client-secret');
	});

	it('carries an injected adapter through as GOOGLE_AUTH_ADAPTER', () => {
		expect(
			readEnv({}, specRateLimiters(), undefined, undefined, googleAdapter).GOOGLE_AUTH_ADAPTER
		).toBe(googleAdapter);
	});

	it('has no GOOGLE_AUTH_ADAPTER key when omitted, even if present on string source', () => {
		const env = readEnv(
			{ GOOGLE_AUTH_ADAPTER: 'not-an-adapter' } as Record<string, string | undefined>,
			specRateLimiters()
		);
		expect('GOOGLE_AUTH_ADAPTER' in env).toBe(false);
	});
});
