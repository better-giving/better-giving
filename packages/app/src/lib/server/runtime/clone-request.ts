// request cloning from explicit properties rather than `new Request(request, init)`.
//
// `@remix-run/node-fetch-server`'s `BoundLazyRequest` chains its prototype onto `Request.prototype`
// without undici's private `#state` internal field, so passing `request` as the first argument to
// `new Request(...)` — or passing `request` as `RequestInit` when getters like `cache` fall back
// to `Request.prototype` — throws `TypeError: Cannot read private member #state`.

/**
 * returns a genuine `Request` copied from `request`'s method, headers, signal and body (when
 * present), overriding `url` or `headers` when supplied. omitting `body` when `null` keeps
 * `GET`/`HEAD` requests valid across runtimes, and setting `duplex: 'half'` preserves an unread
 * stream body.
 */
export function cloneRequest(
	request: Request,
	over: { readonly url?: URL | string; readonly headers?: Headers } = {}
): Request {
	const body = request.body;
	const init: RequestInit & { duplex?: 'half' } = {
		method: request.method,
		headers: over.headers ?? request.headers,
		signal: request.signal,
		...(body !== null ? { body, duplex: 'half' as const } : {})
	};
	return new Request(over.url ?? request.url, init);
}
