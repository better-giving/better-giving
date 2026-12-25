import { describe, expect, it } from 'vitest';
import { withForwardedProto } from './forwarded-proto';
import { lazyRequest } from './request.testing';

/** a request as it reaches the server over plain HTTP, carrying `headers`. */
function arrived(headers: Record<string, string>, init: RequestInit = {}) {
	return new Request('http://donate.example.org/login?next=%2Fadmin', { ...init, headers });
}

describe('the scheme a request is read with', () => {
	it('is the connection’s when no proxy header is configured, whatever x-forwarded-proto says', () => {
		const request = withForwardedProto(arrived({ 'x-forwarded-proto': 'https' }), undefined);

		expect(request.url).toBe('http://donate.example.org/login?next=%2Fadmin');
	});

	it('is the first x-forwarded-proto value when a proxy header is configured', () => {
		const request = withForwardedProto(
			arrived({ 'x-forwarded-proto': 'HTTPS, http' }),
			'x-forwarded-for'
		);

		expect(request.url).toBe('https://donate.example.org/login?next=%2Fadmin');
	});

	it('is the connection’s when the proxy sends no x-forwarded-proto', () => {
		const request = withForwardedProto(arrived({}), 'fly-client-ip');

		expect(request.url).toBe('http://donate.example.org/login?next=%2Fadmin');
	});

	it('accepts http from x-forwarded-proto over an https connection', () => {
		const request = withForwardedProto(
			new Request('https://donate.example.org/login?next=%2Fadmin', {
				headers: { 'x-forwarded-proto': 'http' }
			}),
			'fly-client-ip'
		);

		expect(request.url).toBe('http://donate.example.org/login?next=%2Fadmin');
	});

	it('is the connection’s when the configured header name is blank', () => {
		const request = withForwardedProto(arrived({ 'x-forwarded-proto': 'https' }), '   ');

		expect(request.url).toBe('http://donate.example.org/login?next=%2Fadmin');
	});

	it('returns the original request unchanged when the scheme already matches', () => {
		const original = arrived({ 'x-forwarded-proto': 'http' });
		expect(withForwardedProto(original, 'fly-client-ip')).toBe(original);
	});

	it.each(['ftp', 'https:', ''])('is the connection’s when x-forwarded-proto is %j', (value) => {
		const request = withForwardedProto(arrived({ 'x-forwarded-proto': value }), 'fly-client-ip');

		expect(request.url).toBe('http://donate.example.org/login?next=%2Fadmin');
	});

	it.each([
		['no trusted proxy', undefined, {}],
		['a proxy that forwards no scheme', 'fly-client-ip', {}],
		['a second proxy that forwards its own http', 'fly-client-ip', { 'x-forwarded-proto': 'http' }]
	])('is https for a post from an https page on its own host, behind %s', (_, trusted, sent) => {
		const request = withForwardedProto(
			arrived({ origin: 'https://donate.example.org', ...sent }, { method: 'POST' }),
			trusted
		);

		expect(request.url).toBe('https://donate.example.org/login?next=%2Fadmin');
	});

	it.each(['https://evil.example', 'https://donate.example.org:8443', 'null'])(
		'is the connection’s for a post whose origin is %j',
		(origin) => {
			const request = withForwardedProto(arrived({ origin }, { method: 'POST' }), undefined);

			expect(request.url).toBe('http://donate.example.org/login?next=%2Fadmin');
		}
	);

	it('keeps the method, the headers and the body', async () => {
		const request = withForwardedProto(
			arrived(
				{ 'x-forwarded-proto': 'https', 'content-type': 'text/plain' },
				{
					method: 'POST',
					body: 'amount=10'
				}
			),
			'fly-client-ip'
		);

		expect(request.method).toBe('POST');
		expect(request.headers.get('content-type')).toBe('text/plain');
		expect(await request.text()).toBe('amount=10');
	});

	it('clones a Request-prototype lazy wrapper through cloneRequest', () => {
		const request = withForwardedProto(
			lazyRequest('http://donate.example.org/login?next=%2Fadmin', {
				headers: { 'x-forwarded-proto': 'https' }
			}),
			'fly-client-ip'
		);
		expect(request.url).toBe('https://donate.example.org/login?next=%2Fadmin');
	});
});
