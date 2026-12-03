import { describe, expect, it } from 'vitest';
import { configCacheKey, configCacheTtl } from './config-cache';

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
