/**
 * probe the running site's /login action because the app exposes no auth router (AGENTS.md).
 * the form requires an identifier (src/routes/login.tsx), so a 400 on the password alone
 * tells the operator nothing about the password or the database.
 */

/** the one screen that signs staff in, and the only surface that reads a password. */
const SIGN_IN_PATH = '/login';

/**
 * the probe. obviously junk, fixed, and committed in the clear — this script must
 * never read, prompt for, print or transmit a real password. all it needs from the
 * deployment is a refusal, so the one property required of this string is that nobody
 * would ever set it as their admin password.
 */
const PROBE_PASSWORD = 'doctor-probe-not-a-real-password';

/** a deployment that cannot answer in this long is not healthy either way. */
const TIMEOUT_MS = 15_000;

process.exit(await main());

async function main() {
	// `pnpm run doctor https://…` appends the URL after the script path.
	const target = process.argv[2] ?? process.env.DEPLOYMENT_URL;
	if (!target) return usage('no deployment URL given.');

	const endpoint = signInUrl(target);
	if (!endpoint) return usage(`\`${target}\` is not an http(s) URL.`);

	let res;
	try {
		res = await fetch(endpoint, {
			method: 'POST',
			// the form's own encoding: the action reads the body with `request.formData()`,
			// and a JSON body reaches it as a parse failure rather than as a wrong password.
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ password: PROBE_PASSWORD }),
			// manual, so a redirect is reported rather than silently followed. fetch turns a
			// followed 301/302 into a GET, which would come back as a confusing 404/405
			// instead of "you gave me http:// and it moved to https://".
			redirect: 'manual',
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
	} catch (err) {
		console.error(`FAILED: could not reach ${endpoint}`);
		console.error(`  ${err instanceof Error ? err.message : String(err)}`);
		console.error('  Check the site address and confirm the app is running.');
		return 1;
	}

	if (res.status === 401) {
		console.log(`OK: ${endpoint.origin} rejected the test sign-in.`);
		return 0;
	}

	// a sign-in that lands redirects to the destination carrying its session cookie, so a
	// redirect with one on it is the junk literal above having authenticated. it is public,
	// so this deployment is open.
	if (res.status >= 300 && res.status < 400) {
		if (res.headers.getSetCookie().length > 0) {
			console.error('FAILED: The sign-in page redirected and set a cookie.');
			console.error(
				'  Check the app logs. If the public test password worked, change ADMIN_PASSWORD immediately and recreate the app.'
			);
			return 1;
		}
		console.error(`FAILED: ${endpoint} redirected (${res.status}).`);
		const location = res.headers.get('location');
		if (location)
			console.error(`  Check the redirect to ${location} before running doctor on that host.`);
		return 1;
	}

	if (res.status === 429) {
		// login.tsx rate-limits this path, and a probe spends one attempt. this is the
		// endpoint working, not a fault — it just cannot answer right now.
		console.error('FAILED: rate limited.');
		console.error('  Wait a minute, then repeat the command with the same site address.');
		return 1;
	}

	if (res.status === 400) {
		console.error(`FAILED: ${endpoint} rejected the test request (400).`);
		console.error(
			'  This check sends no username. Verify sign-in at /login, and check the app logs if it fails.'
		);
		return 1;
	}

	if (res.status === 404) {
		console.error(`FAILED: ${endpoint} returned 404.`);
		console.error('  Check the site address and confirm the app is running.');
		return 1;
	}

	console.error(`FAILED: ${endpoint} returned an unexpected status (${res.status}).`);
	console.error('  Check the app logs for configuration or database errors.');
	return 1;
}

/**
 * the sign-in screen on `target`, or `undefined` if `target` is not a usable URL.
 *
 * @param {string} target
 * @returns {URL | undefined}
 */
function signInUrl(target) {
	let base;
	try {
		base = new URL(target);
	} catch {
		return undefined;
	}
	if (base.protocol !== 'http:' && base.protocol !== 'https:') return undefined;
	// keep any path the operator passed (a deployment can sit under a subpath) but do
	// not let a trailing slash double up.
	return new URL(base.pathname.replace(/\/+$/, '') + SIGN_IN_PATH, base);
}

/**
 * @param {string} problem
 * @returns {number}
 */
function usage(problem) {
	console.error(`FAILED: ${problem}`);
	console.error('');
	console.error('  usage: pnpm run doctor https://give.example.org');
	console.error('  (or set DEPLOYMENT_URL and run `pnpm run doctor`)');
	return 1;
}
