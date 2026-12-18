/** a request whose headers cannot be mutated in place, as in a fetch handler with immutable headers. */
export function immutableRequest(url: string, init: RequestInit = {}): Request {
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

/** a non-undici `Request` subclass (such as `@remix-run/node-fetch-server`'s `BoundLazyRequest`). */
export function lazyRequest(
	url: string,
	init: {
		readonly method?: string;
		readonly headers?: HeadersInit;
		readonly body?: ReadableStream<Uint8Array> | null;
		readonly signal?: AbortSignal;
	} = {}
): Request {
	class FakeLazyRequest {
		readonly #url = url;
		readonly #method = init.method ?? 'GET';
		readonly #headers = new Headers(init.headers);
		readonly #body = init.body ?? null;
		readonly #signal = init.signal ?? new AbortController().signal;
		get url() {
			return this.#url;
		}
		get method() {
			return this.#method;
		}
		get headers() {
			return this.#headers;
		}
		get body() {
			return this.#body;
		}
		get signal() {
			return this.#signal;
		}
	}
	Object.setPrototypeOf(FakeLazyRequest.prototype, Request.prototype);
	return new FakeLazyRequest() as unknown as Request;
}
