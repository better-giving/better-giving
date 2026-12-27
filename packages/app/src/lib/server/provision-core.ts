import { NEW_FORM } from '../forms/new-form';

/** what the starter form offers a donor: the tiles in major units, and the bounds around them. */
export const STARTER_GIVING = {
	suggested_amounts: NEW_FORM.suggested_amounts,
	min_minor: '1',
	max_minor: '10000'
};

/**
 * the website as the origins a form is embedded from: the origin as given and its `www.` sibling,
 * which is skipped where the host already starts with `www.` and where there is no name to put it
 * in front of (an address by number, `localhost`). only `https` is accepted, and never an `http`
 * origin written down: `readOriginList` refuses one on the same ground.
 */
export function websiteOrigins(value: string): { origins: string[] } | { problem: string } {
	const url = URL.parse(value.trim());
	if (url === null || url.protocol !== 'https:') {
		return { problem: 'must be an https address, like https://give.example.org' };
	}
	const named = url.hostname.includes('.') && !isIpHostname(url.hostname);
	const sibling = named && !url.hostname.startsWith('www.') ? [`https://www.${url.host}`] : [];
	return { origins: [url.origin, ...sibling] };
}

function isIpHostname(hostname: string): boolean {
	if (hostname.startsWith('[') && hostname.endsWith(']')) return true;
	const parts = hostname.split('.');
	return (
		parts.length === 4 &&
		parts.every((part) => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)
	);
}
