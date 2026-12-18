import { describe, expect, it } from 'vitest';
import { COOKIE_SCHEME_HEADER, cookiesSecure, stampCookieScheme } from './cookie-scheme';
import { immutableRequest, lazyRequest } from './request.testing';

/** a request as it reaches the server over plain HTTP, carrying `headers`. */
const arrived = (headers: Record<string, string> = {}) =>
	new Request('http://give.example.org/fundraise/open', { headers });

describe('whether a cookie is Secure', () => {
	it('is the pin’s scheme, whatever the connection’s', () => {
		const https = stampCookieScheme(arrived(), 'https://give.example.org');
		expect(cookiesSecure(https)).toBe(true);

		const http = stampCookieScheme(
			new Request('https://give.example.org/'),
			'http://give.example.org'
		);
		expect(cookiesSecure(http)).toBe(false);
	});

	it('is the request’s scheme where nothing is pinned, whatever the caller sent', () => {
		const request = stampCookieScheme(arrived({ [COOKIE_SCHEME_HEADER]: 'https:' }), null);
		expect(cookiesSecure(request)).toBe(false);
		expect(cookiesSecure(new Request('https://give.example.org/'))).toBe(true);
	});

	it('returns a stamped copy without mutating immutable request headers', () => {
		const original = immutableRequest('http://give.example.org/fundraise/open', {
			headers: { [COOKIE_SCHEME_HEADER]: 'http:' }
		});
		const stamped = stampCookieScheme(original, 'https://give.example.org');
		expect(cookiesSecure(stamped)).toBe(true);
		expect(original.headers.get(COOKIE_SCHEME_HEADER)).toBe('http:');

		const toClear = immutableRequest('http://give.example.org/fundraise/open', {
			headers: { [COOKIE_SCHEME_HEADER]: 'https:' }
		});
		const cleared = stampCookieScheme(toClear, null);
		expect(cookiesSecure(cleared)).toBe(false);
		expect(toClear.headers.get(COOKIE_SCHEME_HEADER)).toBe('https:');
	});

	it('clears the header when the pin is not http(s)', () => {
		const cleared = stampCookieScheme(
			arrived({ [COOKIE_SCHEME_HEADER]: 'https:' }),
			'ftp://give.example.org'
		);
		expect(cookiesSecure(cleared)).toBe(false);
		expect(cleared.headers.has(COOKIE_SCHEME_HEADER)).toBe(false);
	});

	it('returns the original request unchanged when the stamped scheme already matches or is absent', () => {
		const matching = arrived({ [COOKIE_SCHEME_HEADER]: 'https:' });
		expect(stampCookieScheme(matching, 'https://give.example.org')).toBe(matching);

		const absent = arrived();
		expect(stampCookieScheme(absent, null)).toBe(absent);
	});

	it('clones a Request-prototype lazy wrapper through cloneRequest', () => {
		const stamped = stampCookieScheme(
			lazyRequest('http://give.example.org/fundraise/open'),
			'https://give.example.org'
		);
		expect(cookiesSecure(stamped)).toBe(true);

		const cleared = stampCookieScheme(
			lazyRequest('http://give.example.org/fundraise/open', {
				headers: { [COOKIE_SCHEME_HEADER]: 'https:' }
			}),
			null
		);
		expect(cookiesSecure(cleared)).toBe(false);
	});
});
