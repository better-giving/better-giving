import { cloneRequest } from './clone-request';

// which scheme a request is read with, decided once by the server entry, beside the client address
// (./client-ip.ts) and on the same trust: with `TRUSTED_PROXY_HEADER` unset the scheme is the
// connection's, and `x-forwarded-proto` is never read. with it set, the first `x-forwarded-proto`
// value is taken where it is `http` or `https`, and anything else leaves the connection's.
//
// one case comes first and needs no trust: an `Origin` of `https` on the request's own host. a
// browser sends it from a page this deployment served over TLS, so a proxy ended that TLS whatever
// the header says: where one proxy ends TLS and a second forwards its own scheme, it says `http`.
// react router refuses an action whose `Origin` differs from `request.url` in scheme or host
// (`throwIfPotentialCSRFAttack` in react-router/dist/development/lib/actions.js), so read as `http:`
// every form such a page posts would be refused, sign-in included. another host's `Origin` changes
// nothing here and is still refused there.
//
// the proxy in front ends TLS, so without this every request reads as `http:` and whatever builds
// an absolute address or a secure cookie from `request.url` builds the wrong one.

/** the header a TLS-ending proxy states the caller's scheme in. */
const FORWARDED_PROTO_HEADER = 'x-forwarded-proto';

/** the scheme the trusted proxy forwarded, or `null` where none is trusted or it named neither. */
function forwardedScheme(request: Request, trustedHeader: string | undefined) {
	if (!trustedHeader?.trim()) return null;
	const forwarded = request.headers
		.get(FORWARDED_PROTO_HEADER)
		?.split(',')[0]
		?.trim()
		.toLowerCase();
	return forwarded === 'http' || forwarded === 'https' ? forwarded : null;
}

/** `https` where the request came from an `https` page on its own host, or `null`. */
function pageScheme(request: Request, url: URL) {
	return request.headers.get('origin') === `https://${url.host}` ? 'https' : null;
}

/**
 * `request`, or a copy of it whose URL carries the scheme the caller's browser used, where the
 * page's own `Origin` or the proxy states one. `trustedHeader` is `TRUSTED_PROXY_HEADER` as
 * configured, unset or blank meaning none.
 */
export function withForwardedProto(request: Request, trustedHeader: string | undefined): Request {
	const url = new URL(request.url);
	const scheme = pageScheme(request, url) ?? forwardedScheme(request, trustedHeader);
	if (scheme === null || url.protocol === `${scheme}:`) return request;
	url.protocol = scheme;
	return cloneRequest(request, { url });
}
