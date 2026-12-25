import { carriesCredentials, parseAddress } from '../webhooks/destination-input';

// where a donor lands after giving, as an operator types it. one rule for the browser's pass and
// for `parseFormAppeal` in `$lib/server/forms/form-input.ts`, which stores what this reads.

/** well past any page a site links to. */
const MAX_LANDING_URL = 2048;

/**
 * the address as it is stored, or what it must be. an empty box is an answer: the donor stays on
 * the form's own thank-you screen.
 *
 * `https` alone, with an address typed without a scheme taken as one, and a host with a dot in it,
 * since a single word parses as a host and is nobody's page. text starting with `/` or `.` is a
 * relative path and refused, since its first segment would parse as the host.
 */
export function readLandingUrl(
	typed: string
): { url: string | null; problem: null } | { url: null; problem: string } {
	if (typed.trim() === '') return { url: null, problem: null };
	const url = parseAddress(typed);
	if (url !== null && url.protocol !== 'https:') {
		return { url: null, problem: 'must start with https://' };
	}
	if (url === null || !url.hostname.includes('.') || /^[/.]/.test(typed.trim())) {
		return { url: null, problem: 'must be a web address, like www.example.org/thank-you' };
	}
	if (carriesCredentials(typed)) {
		return { url: null, problem: 'can’t carry a user name or password' };
	}
	if (url.href.length > MAX_LANDING_URL) {
		return { url: null, problem: `must be at most ${MAX_LANDING_URL} characters` };
	}
	return { url: url.href, problem: null };
}
