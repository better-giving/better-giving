import { safeNext } from './next';
import { AUTHORIZE_PATH } from './provider-plugins';

// where Better Giving's sign-in resumes for a member who first has to accept their invitation.
// `src/routes/oauth2.authorize.ts` finds no session and sends the browser to `/login?next=`; a
// member who has not accepted yet opens the mailed `/join?token=` link instead, often in another
// tab, which carries no `next`. so authorize also leaves its own request in this cookie, and
// `src/routes/join.tsx` sends the member there once they accept. an hour, then gone: Better
// Giving's own sign-in attempt is not kept longer than that.
//
// a value naming anything but this site's authorize request is ignored, so the cookie can only
// ever send a browser to a request authorize checks again in full. `__Host-` on https, so a sibling
// host cannot plant one with `Domain=`.

const MAX_AGE_SECONDS = 60 * 60;

function cookieName(secure: boolean): string {
	return secure ? '__Host-bg_authorize_resume' : 'bg_authorize_resume';
}

function attributes(secure: boolean, maxAge: number): string {
	return `Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/** the `Set-Cookie` value that keeps the authorize request `path` (pathname and query). */
export function authorizeResumeCookie(path: string, secure: boolean): string {
	return `${cookieName(secure)}=${encodeURIComponent(path)}; ${attributes(secure, MAX_AGE_SECONDS)}`;
}

/** the `Set-Cookie` value that ends it. */
export function clearAuthorizeResume(secure: boolean): string {
	return `${cookieName(secure)}=; ${attributes(secure, 0)}`;
}

/** the authorize request `headers` carry in the cookie, or `null` where they carry none. */
export function readAuthorizeResume(headers: Headers, secure: boolean): string | null {
	const name = cookieName(secure);
	for (const pair of headers.get('cookie')?.split(';') ?? []) {
		const at = pair.indexOf('=');
		if (at === -1 || pair.slice(0, at).trim() !== name) continue;
		let value: string;
		try {
			value = decodeURIComponent(pair.slice(at + 1).trim());
		} catch {
			return null;
		}
		const path = safeNext(value);
		return path?.startsWith(`${AUTHORIZE_PATH}?`) ? path : null;
	}
	return null;
}
