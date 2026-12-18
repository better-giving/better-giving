import { describe, expect, it } from 'vitest';
import { cloneRequest } from './clone-request';
import { immutableRequest, lazyRequest } from './request.testing';

describe('cloneRequest()', () => {
	it.each(['GET', 'HEAD'] as const)('clones a %s request with no body', (method) => {
		const original = new Request('https://donate.example.org/login', {
			method,
			headers: { accept: 'text/html' }
		});

		const cloned = cloneRequest(original);

		expect(cloned).not.toBe(original);
		expect(cloned.method).toBe(method);
		expect(cloned.url).toBe('https://donate.example.org/login');
		expect(cloned.headers.get('accept')).toBe('text/html');
		expect(cloned.body).toBeNull();
	});

	it('preserves an unread stream body on POST', async () => {
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode('amount=10'));
				controller.close();
			}
		});
		const original = new Request('https://donate.example.org/api/v1/forms/frm_a/donations', {
			method: 'POST',
			headers: { 'content-type': 'text/plain' },
			body,
			duplex: 'half'
		} as RequestInit & { duplex: 'half' });

		const cloned = cloneRequest(original);

		expect(cloned.method).toBe('POST');
		expect(cloned.headers.get('content-type')).toBe('text/plain');
		expect(await cloned.text()).toBe('amount=10');
	});

	it('preserves the abort signal', () => {
		const controller = new AbortController();
		const cloned = cloneRequest(
			new Request('https://donate.example.org/login', { signal: controller.signal })
		);

		expect(cloned.signal.aborted).toBe(false);
		controller.abort('client disconnected');
		expect(cloned.signal.aborted).toBe(true);
		expect(cloned.signal.reason).toBe('client disconnected');
	});

	it('applies url and headers overrides without mutating immutable original headers', () => {
		const original = immutableRequest('http://donate.example.org/login', {
			headers: { 'x-before': '1' }
		});
		const headers = new Headers(original.headers);
		headers.set('x-after', '2');

		const cloned = cloneRequest(original, {
			url: new URL('https://donate.example.org/login'),
			headers
		});

		expect(cloned.url).toBe('https://donate.example.org/login');
		expect(cloned.headers.get('x-before')).toBe('1');
		expect(cloned.headers.get('x-after')).toBe('2');
		expect(original.headers.has('x-after')).toBe(false);
	});

	it('clones a Request-prototype lazy wrapper without touching undici private state', async () => {
		const get = cloneRequest(
			lazyRequest('http://donate.example.org/login', { headers: { 'x-test': '1' } })
		);
		expect(get.method).toBe('GET');
		expect(get.headers.get('x-test')).toBe('1');

		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode('ok'));
				controller.close();
			}
		});
		const post = cloneRequest(
			lazyRequest('https://donate.example.org/login', { method: 'POST', body })
		);
		expect(post.method).toBe('POST');
		expect(await post.text()).toBe('ok');
	});
});
