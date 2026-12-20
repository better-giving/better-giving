import { describe, expect, it } from 'vitest';
import type { ConfigCache } from '../api/config-cache';
import { readEnv } from './env';
import { specRateLimiters } from './rate-limiter.testing';

// `CONFIG_CACHE` and `GOOGLE_AUTH_ADAPTER` are host bindings passed to `readEnv` as arguments,
// never strings read from the source: each key is present only when the host passes one.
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

	// read only by name, so a name left off the list is a value the deployment never sees.
	it('carries the shared QuickBooks return address and site label through', () => {
		const env = readEnv(
			{
				QUICKBOOKS_REDIRECT_URI: 'https://give.example.net/quickbooks/callback',
				QUICKBOOKS_SITE_LABEL: 'hope-house'
			},
			specRateLimiters()
		);
		expect(env.QUICKBOOKS_REDIRECT_URI).toBe('https://give.example.net/quickbooks/callback');
		expect(env.QUICKBOOKS_SITE_LABEL).toBe('hope-house');
	});
});
