import { describe, expect, it, vi } from 'vitest';
import {
	CONFIG_ROUTE_PATTERN,
	type ConfigCache,
	type ConfigCacheEntry,
	configCacheKey,
	configCacheTtl,
	probeConfigCache
} from './config-cache';

describe('configCacheKey', () => {
	it('keeps two forms on one host apart', () => {
		expect(configCacheKey('https://a.example', 'v1', 'frm_one')).not.toBe(
			configCacheKey('https://a.example', 'v1', 'frm_two')
		);
	});

	it('keeps one form id on two hosts apart', () => {
		expect(configCacheKey('https://a.example', 'v1', 'frm_one')).not.toBe(
			configCacheKey('https://b.example', 'v1', 'frm_one')
		);
	});

	it('keeps two builds apart', () => {
		expect(configCacheKey('https://a.example', 'v1', 'frm_one')).not.toBe(
			configCacheKey('https://a.example', null, 'frm_one')
		);
	});

	it('cannot be spelled by moving a separator between the parts', () => {
		expect(configCacheKey('https://a.example', 'v1', 'x","y')).not.toBe(
			configCacheKey('https://a.example', 'v1","x', 'y')
		);
	});

	it('is the same key for the same three parts', () => {
		expect(configCacheKey('https://a.example', 'v1', 'frm_one')).toBe(
			configCacheKey('https://a.example', 'v1', 'frm_one')
		);
	});
});

describe('configCacheTtl', () => {
	it('is 45 seconds at the bottom of the draw', () => {
		expect(configCacheTtl(() => 0)).toBe(45);
	});

	it('is 60 seconds at the top of the draw', () => {
		expect(configCacheTtl(() => 0.999_999)).toBe(60);
	});

	it('is a whole number of seconds in between', () => {
		expect(configCacheTtl(() => 0.5)).toBe(53);
	});
});

describe('probeConfigCache', () => {
	const stored: ConfigCacheEntry = { status: 200, body: '{}', allowedOrigins: [] };
	const url = 'https://give.example/api/v1/forms/frm_one/config';

	function cacheHolding(entry: ConfigCacheEntry | null = stored) {
		return {
			get: vi.fn(async (_key: string) => entry),
			put: vi.fn(async () => {})
		} satisfies ConfigCache;
	}

	function probe(
		cache: ConfigCache | undefined,
		options: {
			method?: string;
			pattern?: string;
			id?: string | undefined;
			pinned?: string | undefined;
		} = {}
	) {
		const pinned = 'pinned' in options ? options.pinned : 'https://give.example';
		const env = {
			...(cache === undefined ? {} : { CONFIG_CACHE: cache }),
			...(pinned === undefined ? {} : { BETTER_AUTH_URL: pinned })
		} as Env;
		return probeConfigCache(env, {
			request: new Request(url, { method: options.method ?? 'GET' }),
			pattern: options.pattern ?? CONFIG_ROUTE_PATTERN,
			params:
				'id' in options ? (options.id === undefined ? {} : { id: options.id }) : { id: 'frm_one' }
		});
	}

	it('hands back the stored entry under the pinned origin’s key', async () => {
		const cache = cacheHolding();
		const found = await probe(cache);

		expect(found?.entry).toBe(stored);
		expect(found?.key).toBe(cache.get.mock.calls[0]?.[0]);
		expect(found?.key).toContain('https://give.example');
		expect(found?.key).toContain('frm_one');
	});

	it('reads a HEAD as it reads a GET', async () => {
		expect((await probe(cacheHolding(), { method: 'HEAD' }))?.entry).toBe(stored);
	});

	it('takes the route’s pattern with or without a leading slash', async () => {
		expect((await probe(cacheHolding(), { pattern: 'api/v1/forms/:id/config' }))?.entry).toBe(
			stored
		);
	});

	it.each([
		['no cache bound', { cache: false }],
		['a POST', { method: 'POST' }],
		['another route', { pattern: '/api/v1/forms/:id/estimate' }],
		['no id in the params', { id: undefined }],
		['no pinned origin', { pinned: undefined }],
		['a pin that is not an address', { pinned: 'not a url' }]
	])('is null for %s, and never asks the cache', async (_, options) => {
		const cache = cacheHolding();
		const { cache: bound, ...rest } = { cache: true, ...options };
		expect(await probe(bound ? cache : undefined, rest)).toBeNull();
		expect(cache.get).not.toHaveBeenCalled();
	});

	it('is a miss, still carrying the cache, where the cache cannot be read', async () => {
		const cache = { get: () => Promise.reject(new Error('down')), put: vi.fn(async () => {}) };
		const found = await probe(cache);

		expect(found?.entry).toBeNull();
		expect(found?.cache).toBe(cache);
	});
});
