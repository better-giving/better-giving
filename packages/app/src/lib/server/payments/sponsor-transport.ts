// runtime-supplied transport for a site whose fiscal sponsor is reached over an authenticated host
// binding (such as a Cloudflare Service Binding in `ctx.props.PARTNER`) rather than
// `SPONSOR_API_KEY` and `SPONSOR_EVENTS_SECRET`.
//
// held on `env` under a private symbol so no string env var, secret, request or header can set or
// forge it. kept in a zero-dependency leaf module so `config/env.ts`, `config/readiness.ts`,
// `forms/readiness.ts`, `payments/factory.ts` and `routes/api.sponsor.events.ts` can all read it
// without circular imports.

/**
 * how a host-authenticated deployment talks to its fiscal sponsor and distinguishes inbound
 * sponsor-event deliveries from public traffic.
 */
export interface SponsorTransport {
	/**
	 * sends a Partner API request (`https://better.giving/api/partner/v1/...`). the host binding
	 * authenticates this site itself, so no `Authorization` header is added.
	 */
	readonly fetch: typeof globalThis.fetch;
	/**
	 * `true` only when the current inbound request arrived over the host's authenticated
	 * sponsor-event channel (for example `ctx.props.sponsorEvent === true` on
	 * `POST /api/sponsor/events`). absent or `false` on public requests and other internal calls.
	 */
	readonly eventAuthenticated?: boolean | undefined;
	/**
	 * stable cache key for `readSponsorBalanceCached`, such as the tenant id. when omitted,
	 * balance reads are not cached in process memory.
	 */
	readonly cacheKey?: string | undefined;
}

const SPONSOR_TRANSPORT = Symbol('the sponsor transport');

/**
 * `env` carrying `transport` under a private symbol. enumerable so spreading `env` (for example
 * when composing multiple host capabilities) keeps it intact.
 */
export function carryingSponsorTransport<Source extends object>(
	env: Source,
	transport: SponsorTransport
): Source {
	return { ...env, [SPONSOR_TRANSPORT]: transport };
}

/** the host-supplied sponsor transport `source` carries, or `null` when using env secrets. */
export function sponsorTransport(source: unknown): SponsorTransport | null {
	if (typeof source !== 'object' || source === null || !(SPONSOR_TRANSPORT in source)) return null;
	return Reflect.get(source, SPONSOR_TRANSPORT) as SponsorTransport;
}
