import { describe, expect, it } from 'vitest';
import { COOKIE_SCHEME_HEADER, cookiesSecure, stampCookieScheme } from './cookie-scheme';

/** a request as it reaches the server over plain HTTP, carrying `headers`. */
const arrived = (headers: Record<string, string> = {}) =>
	new Request('http://give.example.org/fundraise/open', { headers });

/** a request whose headers cannot be mutated in place, as in a Workers fetch handler. */
function immutableRequest(url: string, init: RequestInit = {}): Request {
	const request = new Request(url, init);
	const immutableHeaders = new Proxy(request.headers, {
		get(target, prop) {
			if (prop === 'set' || prop === 'delete' || prop === 'append') {
				return () => {
					throw new TypeError("Can't modify immutable headers");
				};
			}
			const value = Reflect.get(target, prop, target);
			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
	Object.defineProperty(request, 'headers', { get: () => immutableHeaders });
	return request;
}

/** a non-undici Request subclass (such as `@remix-run/node-fetch-server`'s `BoundLazyRequest`). */
function lazyRequest(url: string, headers?: HeadersInit): Request {
	class FakeLazyRequest {
		readonly #url = url;
		readonly #headers = new Headers(headers);
		readonly #signal = new AbortController().signal;
		get url() {
			return this.#url;
		}
		get method() {
			return 'GET';
		}
		get headers() {
			return this.#headers;
		}
		get body() {
			return null;
		}
		get signal() {
			return this.#signal;
		}
	}
	Object.setPrototypeOf(FakeLazyRequest.prototype, Request.prototype);
	return new FakeLazyRequest() as unknown as Request;
}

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
		const stamped = stampCookieScheme(
			immutableRequest('http://give.example.org/fundraise/open', {
				headers: { [COOKIE_SCHEME_HEADER]: 'http:' }
			}),
			'https://give.example.org'
		);
		expect(cookiesSecure(stamped)).toBe(true);
		const cleared = stampCookieScheme(
			immutableRequest('http://give.example.org/fundraise/open', {
				headers: { [COOKIE_SCHEME_HEADER]: 'https:' }
			}),
			null
		);
		expect(cookiesSecure(cleared)).toBe(false);
	});

	it('clones a Request-prototype lazy wrapper without touching undici private state', () => {
		const stamped = stampCookieScheme(
			lazyRequest('http://give.example.org/fundraise/open'),
			'https://give.example.org'
		);
		expect(cookiesSecure(stamped)).toBe(true);

		const cleared = stampCookieScheme(
			lazyRequest('http://give.example.org/fundraise/open', {
				[COOKIE_SCHEME_HEADER]: 'https:'
			}),
			null
		);
		expect(cookiesSecure(cleared)).toBe(false);
	});
});
