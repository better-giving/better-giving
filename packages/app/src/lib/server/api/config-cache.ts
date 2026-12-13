// a shared cache in front of `GET /api/v1/forms/{id}/config`, for a host that serves many
// deployments and builds its own `Env` with one through `readEnv` (../runtime/env.ts). the server
// entry (../../../../server/start.ts) passes none, so a deployment it starts reads the form on
// every request.
//
// an entry is the answer's status and body and the form's `allowed_origins`, never its headers: the
// CORS echo depends on each request's own `Origin`, so `corsHeaders` in ./cors.ts builds it afresh
// from the stored list on a hit exactly as on a miss. the browser is still told `no-store`; this
// cache is the host's, not the browser's.
//
// an entry lives up to 60 seconds from its put (`configCacheTtl` below), and the put is deferred
// past the response to the read that produced it (`loader` in
// ../../../routes/api.v1.forms.$id.config.ts), so a read begun before an edit can put after a
// fresher read's entry and replace it. an answer can therefore trail a change to the database for
// up to 60 seconds plus the longest read and put in flight when it changed: an edited form or
// `allowed_origins`, a campaign's amount labels republished, a publish still answered 409 as a
// draft, an unpublish, retirement or ended campaign still answered 200, and a 503 for unset
// processor keys or an unsaved profile still answered after `.env` is fixed and the server
// restarted, since the build in the key does not change. the processor-sourced parts (cadences,
// rails, coins) enter an entry only from a read every processor answered, already up to their own
// caches' 300 seconds old (../forms/cadence-cache.ts, rail-cache.ts, coin-cache.ts), so they can
// trail the processor by that on top. the submission reads the form afresh (`mintQuote` in
// ../donations/quote.ts), so no gift is taken on a stale answer.

import { readAuthEnv, readPin } from '../auth/env';

/** one cached answer of the config route. */
export interface ConfigCacheEntry {
	readonly status: number;
	/** the JSON body exactly as served. */
	readonly body: string;
	readonly allowedOrigins: readonly string[];
}

/** the store a host passes. either method may throw; the route then reads the form uncached. */
export interface ConfigCache {
	get(key: string): Promise<ConfigCacheEntry | null>;
	put(key: string, entry: ConfigCacheEntry, ttlSeconds: number): Promise<void>;
}

/**
 * the key one form's config is kept under: the origin the deployment serves, the build that
 * rendered it, and the form id. JSON-encoded, so no part can borrow another's separator.
 */
export function configCacheKey(servedOrigin: string, build: string | null, formId: string): string {
	return JSON.stringify(['api/v1/config', servedOrigin, build, formId]);
}

/**
 * how long an entry lives: a whole number of seconds drawn uniformly from 45 to 60, so entries put
 * in the same second do not all expire in the same second.
 */
export function configCacheTtl(random: () => number = Math.random): number {
	return 45 + Math.floor(random() * 16);
}

/**
 * the config route's path, so the meter on the layout can tell a config read from every other
 * request on the surface. `src/routes.spec.ts` holds it to the route file's resolved path.
 */
export const CONFIG_ROUTE_PATTERN = '/api/v1/forms/:id/config';

/** what the meter found for a config read, handed to the route on `configCacheProbe` (src/context.ts). */
export interface ConfigCacheProbe {
	readonly cache: ConfigCache;
	readonly key: string;
	/** the stored answer, or null on a miss and where the cache could not be read. */
	readonly entry: ConfigCacheEntry | null;
}

/**
 * looks a request up in the host's cache, or null where nothing may be cached for it: no cache, not
 * a `GET` or `HEAD` of the config route, or a deployment whose `BETTER_AUTH_URL` pins no origin —
 * the key is the origin the deployment serves, never one the request names.
 */
export async function probeConfigCache(
	env: Env,
	{
		request,
		pattern,
		params
	}: { readonly request: Request; readonly pattern: string; readonly params: { id?: string } }
): Promise<ConfigCacheProbe | null> {
	const cache = env.CONFIG_CACHE;
	// react router's `pattern` joins the matched routes' own paths, which carry no leading slash.
	const path = `/${pattern.replace(/^\/+/, '')}`;
	if (cache === undefined || path !== CONFIG_ROUTE_PATTERN || params.id === undefined) return null;
	if (request.method !== 'GET' && request.method !== 'HEAD') return null;
	const pin = readPin(readAuthEnv(env));
	if (!pin.ok || pin.origin === null) return null;

	const key = configCacheKey(pin.origin, __BETTER_GIVING_VERSION__, params.id);
	try {
		return { cache, key, entry: await cache.get(key) };
	} catch {
		return { cache, key, entry: null };
	}
}
