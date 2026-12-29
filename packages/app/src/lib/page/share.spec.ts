import { describe, expect, it } from 'vitest';
import { shareHref } from './share';

// node pool: each channel's encoded share destination.

const URL = 'https://give.example.org/winter-drive?ref=a&b=1#top';
const URL_Q = 'https%3A%2F%2Fgive.example.org%2Fwinter-drive%3Fref%3Da%26b%3D1%23top';
const MESSAGE = 'Help Sam’s drive & match #1?';
const MESSAGE_Q = 'Help%20Sam%E2%80%99s%20drive%20%26%20match%20%231%3F';
const SAID_Q = `${MESSAGE_Q}%20${URL_Q}`;

describe('shareHref', () => {
	it.each([
		['email', `mailto:?body=${SAID_Q}`],
		['facebook', `https://www.facebook.com/sharer/sharer.php?u=${URL_Q}`],
		['whatsapp', `https://wa.me/?text=${SAID_Q}`],
		['linkedin', `https://www.linkedin.com/feed/?shareActive=true&text=${SAID_Q}`],
		['x', `https://x.com/intent/tweet?text=${MESSAGE_Q}&url=${URL_Q}`]
	] as const)(
		'encodes the share destination for %s when a message is given',
		(channel, expected) => {
			expect(shareHref(channel, { url: URL, message: MESSAGE })).toBe(expected);
		}
	);

	it.each([
		['email', `mailto:?body=${URL_Q}`],
		['facebook', `https://www.facebook.com/sharer/sharer.php?u=${URL_Q}`],
		['whatsapp', `https://wa.me/?text=${URL_Q}`],
		['linkedin', `https://www.linkedin.com/feed/?shareActive=true&text=${URL_Q}`],
		['x', `https://x.com/intent/tweet?url=${URL_Q}`]
	] as const)(
		'sends the address alone for %s when the message is empty or whitespace',
		(channel, expected) => {
			expect(shareHref(channel, { url: URL, message: '' })).toBe(expected);
			expect(shareHref(channel, { url: URL, message: '   ' })).toBe(expected);
		}
	);

	it('trims outer whitespace from a non-empty message', () => {
		expect(shareHref('x', { url: URL, message: '  Warm coats  ' })).toBe(
			`https://x.com/intent/tweet?text=Warm%20coats&url=${URL_Q}`
		);
		expect(shareHref('linkedin', { url: URL, message: '  Warm coats  ' })).toBe(
			`https://www.linkedin.com/feed/?shareActive=true&text=Warm%20coats%20${URL_Q}`
		);
	});
});
