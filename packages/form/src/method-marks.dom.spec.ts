import { describe, expect, it } from 'vitest';
import { followsInk, methodMark } from './method-marks';
import apple from './registry/styles/payment-logos/apple.svg?raw';
import chariot from './registry/styles/payment-logos/chariot.svg?raw';
import paypal from './registry/styles/payment-logos/paypal.svg?raw';

describe('methodMark', () => {
	it('inlines the registry’s Apple mark so it takes the ink around it', () => {
		const mark = methodMark(document, 'apple_pay');

		expect(mark.tagName.toLowerCase()).toBe('svg');
		expect(mark.getAttribute('viewBox')).toBe(/viewBox="([^"]+)"/.exec(apple)?.[1]);
		expect(mark.getAttribute('fill')).toBe('currentColor');
		expect(mark.getAttribute('aria-hidden')).toBe('true');
		expect(mark.querySelector('path')?.getAttribute('d')).toBe(/ d="([^"]+)"/.exec(apple)?.[1]);
		expect(followsInk('apple_pay')).toBe(true);
	});

	it('draws a multi-colour brand as the registry’s file, decorative', () => {
		for (const [method, file] of [
			['paypal', paypal],
			['daf', chariot]
		] as const) {
			const mark = methodMark(document, method) as HTMLImageElement;

			expect(mark.tagName.toLowerCase()).toBe('img');
			expect(mark.alt).toBe('');
			expect(decodeURIComponent(mark.src.replace('data:image/svg+xml,', ''))).toBe(file);
			expect(followsInk(method)).toBe(false);
		}
	});

	// a file that brings its own ground says so, and its shape, so a disc can stand back for it
	// (./styles/seams.css); a bare figure says nothing and keeps the disc's ground.
	it('marks the two files that bring their own ground with that ground’s shape', () => {
		const tiles = (
			[
				'card',
				'ach',
				'apple_pay',
				'google_pay',
				'paypal',
				'venmo',
				'daf',
				'crypto',
				'stock',
				'ira_qcd'
			] as const
		).flatMap((method) => {
			const tile = (methodMark(document, method) as HTMLElement).dataset.tile;
			return tile === undefined ? [] : [[method, tile]];
		});

		expect(tiles).toEqual([
			['daf', 'square'],
			['crypto', 'round']
		]);
	});

	it('keeps one stroke glyph for card, bank, stocks and IRA', () => {
		for (const method of ['card', 'ach', 'stock', 'ira_qcd'] as const) {
			const mark = methodMark(document, method);
			expect(mark.tagName.toLowerCase()).toBe('svg');
			expect(mark.getAttribute('stroke')).toBe('currentColor');
		}
	});
});
