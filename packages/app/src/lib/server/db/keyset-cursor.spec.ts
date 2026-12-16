import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
	cursorText,
	cutBatch,
	keysetCursorText,
	parseCursor,
	parseKeysetCursor
} from './keyset-cursor';

// the texts a batch's cursor travels as, read back or refused, and where a batch ends.

const encoded = (text: string) => Buffer.from(text).toString('base64url');

describe('a cursor over a time and an id', () => {
	it('reads back the place it was written from', () => {
		const place = { at: 1_783_123_200_000, id: '019fb300-0000-7000-8000-000000000001' };
		expect(parseKeysetCursor(keysetCursorText(place))).toEqual(place);
	});

	it('reads back a place before 1970, which a gift may be dated', () => {
		const place = { at: Date.UTC(1969, 11, 31), id: 'g1' };
		expect(parseKeysetCursor(keysetCursorText(place))).toEqual(place);
	});

	it.each([
		['nothing', ''],
		['plain text', 'page-2'],
		['a place with no id', encoded('1783123200000.')],
		['a time that is not a number', encoded('yesterday.g1')],
		['a time past what a number holds', encoded('99999999999999999999.g1')]
	])('answers null for %s', (_, text) => {
		expect(parseKeysetCursor(text)).toBeNull();
	});
});

describe('a cursor over more than a time and an id', () => {
	const PARTS = z.tuple([z.string(), z.number().int(), z.string()]);

	it('reads back the parts it was written from, whatever is in them', () => {
		const parts = ['Ada "of" Łódź, 1.5', 0, 'c1'];
		expect(parseCursor(cursorText(parts), PARTS)).toEqual(parts);
	});

	it.each([
		['nothing', ''],
		['text that is not JSON', encoded('not json')],
		['another list’s parts', cursorText(['Ada', 'c1'])]
	])('answers null for %s', (_, text) => {
		expect(parseCursor(text, PARTS)).toBeNull();
	});
});

describe('cutBatch', () => {
	const cursorOf = (row: string) => `past-${row}`;

	it('drops the row read past the limit and hands out the cursor past the last it keeps', () => {
		expect(cutBatch(['a', 'b', 'c'], 2, cursorOf)).toEqual({ batch: ['a', 'b'], next: 'past-b' });
	});

	it('hands out no cursor where a full batch is the last', () => {
		expect(cutBatch(['a', 'b'], 2, cursorOf)).toEqual({ batch: ['a', 'b'], next: null });
	});
});
