import { href, redirect } from 'react-router';
import { APP_NAME } from '../../app-name';
import type { SiteNavAccount } from '../../donate/site-nav';
import { initialsOf } from '../../initials';
import type { SupporterOrg } from '../../supporter/area/shell';
import { type ChallengeResult, verifyChallenge } from '../api/challenge';
import { readAuthEnv, readPin } from '../auth/env';
import type { Db } from '../db/client';
import { notFound } from '../db/load-failure';
import { unsentBecause } from '../email/alert';
import { createEmailProvider } from '../email/factory';
import { sendSupporterSignInEmail } from '../email/supporter-sign-in';
import { redirectWithFlash, SUPPORTER_SIGN_IN_FLASH } from '../flash';
import { readOrgProfile, readOrgProfileLogo } from '../org/queries';
import { endedFooter, pageTakesGifts } from '../pages/view';
import type { SendLink } from './links';
import {
	countOwnFundraisers,
	type OwnFundraiser,
	type OwnFundraiserListing,
	readOwnFundraiser
} from './pages';
import { readSupporterSession, requireSupporter, type SignedInSupporter } from './session';

// what the routes under /fundraise share: the organisation as every supporter screen names it, the
// mail a link goes out in, the spam check a start runs, and the signed-in supporter. the rules are
// ./links.ts's, ./start.ts's and ./session.ts's; this binds them to a request.

/** where a supporter signs in, and where every guarded supporter route sends a caller with none. */
export const SIGN_IN_PATH = href('/fundraise/sign-in');

/**
 * the organisation as a supporter screen's site nav and site footer draw it. the footer names no
 * one before a profile is stored, never `APP_NAME`: its line is who a gift is made to.
 */
export async function readSupporterOrg(db: Db): Promise<SupporterOrg> {
	const [profile, logo] = await Promise.all([readOrgProfile(db), readOrgProfileLogo(db)]);
	return {
		name: profile?.legalName ?? APP_NAME,
		logo,
		brandColour: profile?.brandColour ?? null,
		footer: endedFooter(profile)
	};
}

/** the 303 a link used, expired or unknown gets: on to the sign-in screen's expired state. */
export function toExpiredLink(request: Request): Promise<Response> {
	return redirectWithFlash(request, SUPPORTER_SIGN_IN_FLASH, SIGN_IN_PATH, 'expired');
}

/**
 * the origin a supporter's link is built on: the one `BETTER_AUTH_URL` pins (`readPin` in
 * ../auth/env.ts), never the request's, so a request naming another `Host` cannot put that host in
 * a mailed sign-in link. why there is none where the pin is unset or names no origin.
 */
export function supporterLinkOrigin(
	env: Env
): { readonly ok: true; readonly origin: string } | { readonly ok: false; readonly why: string } {
	const pin = readPin(readAuthEnv(env));
	if (!pin.ok) return { ok: false, why: pin.message };
	if (pin.origin === null) {
		return {
			ok: false,
			why:
				'`BETTER_AUTH_URL` is unset, so no supporter sign-in or confirm link can be mailed: a ' +
				'link built on the request’s own host would carry whatever host the request named. Set it ' +
				'to the address the deployment answers on (`https://give.example.org`, docs/configuration.md).'
		};
	}
	return { ok: true, origin: pin.origin };
}

/**
 * the address a supporter shares their page at: on the pinned origin where `BETTER_AUTH_URL` names
 * one, and the request's own where it does not. it is drawn to the supporter who asked, never
 * mailed.
 */
export function supporterShareUrl(env: Env, request: Request, path: string): string {
	const pinned = supporterLinkOrigin(env);
	return `${pinned.ok ? pinned.origin : new URL(request.url).origin}${path}`;
}

/**
 * mails a link, its address built on `supporterLinkOrigin`. where that names none, nothing is mailed
 * and the reason is logged for whoever runs the server; a send that fails is logged too. either way
 * nothing else: the screen that asked has already answered the same for every address
 * (`requestSignInLink` in ./links.ts).
 */
export function linkMailer(db: Db, env: Env): SendLink {
	return async (mail) => {
		const pinned = supporterLinkOrigin(env);
		if (!pinned.ok) {
			console.error('a supporter’s link was not mailed:', pinned.why);
			return;
		}
		const { origin } = pinned;
		const profile = await readOrgProfile(db);
		const sent = await sendSupporterSignInEmail(
			{ email: createEmailProvider(env) },
			{
				to: mail.to,
				link: `${origin}${href('/fundraise/open')}?${new URLSearchParams({ token: mail.token })}`,
				signInUrl: `${origin}${SIGN_IN_PATH}`,
				orgName: profile?.legalName ?? APP_NAME,
				arm: mail.arm
			}
		);
		if (!sent.ok) console.error('a supporter’s link could not be sent:', unsentBecause(sent));
	};
}

/**
 * the spam check a donation submission runs (`verifyChallenge` in ../api/challenge.ts), over what a
 * start posted in `CHALLENGE_FIELD` ($lib/supporter/area/forms.ts), solved on this deployment's own host.
 */
export function startChallenge(
	env: Env,
	request: Request,
	posted: FormDataEntryValue | null
): () => Promise<ChallengeResult> {
	const answer = typeof posted === 'string' && posted !== '' ? posted : undefined;
	return () =>
		verifyChallenge(
			{
				secretKey: env.TURNSTILE_SECRET_KEY,
				siteKey: env.TURNSTILE_SITE_KEY,
				token: answer,
				altchaPayload: answer,
				allowedHostnames: [new URL(request.url).hostname],
				request
			},
			env.ALTCHA
		);
}

/** the signed-in supporter, or the 303 to the sign-in a guarded supporter route answers with. */
export function signedInSupporter(db: Db, request: Request): Promise<SignedInSupporter> {
	return requireSupporter(db, request, new Date(), SIGN_IN_PATH);
}

/** where a signed-in supporter with a campaign lands. */
export const DASHBOARD_PATH = href('/fundraise/pages');

/** where a signed-in donor with no campaign lands. */
export const GIFTS_PATH = '/fundraise/gifts';

/** My campaigns for someone with a campaign, otherwise My gifts. */
export async function landingPath(db: Db, supporterId: string): Promise<string> {
	return (await countOwnFundraisers(db, supporterId)) > 0 ? DASHBOARD_PATH : GIFTS_PATH;
}

/**
 * what the public header's account slot needs when a person is signed in, and null otherwise.
 * carries only their initials, photo id and landing link — never their name or email — so a shared
 * screen does not display them.
 */
export async function readSiteNavAccount(db: Db, request: Request): Promise<SiteNavAccount | null> {
	const signedIn = await readSupporterSession(db, request, new Date());
	if (signedIn === null) return null;
	return {
		initials: initialsOf(signedIn.name),
		photoId: signedIn.photoId,
		href: await landingPath(db, signedIn.supporterId)
	};
}

/**
 * whether a visitor who opens a supporter's page at its address is shown it, as
 * ../../../routes/f.$slug.tsx answers: an ended page once it was published, and a live one while
 * the organisation can take a gift through it. never one staff have hidden or never approved.
 */
export async function visitorsCanOpen(
	db: Db,
	env: Env,
	request: Request,
	page: Pick<OwnFundraiserListing, 'status' | 'hidden' | 'publishedAt' | 'formId'>,
	now = Date.now()
): Promise<boolean> {
	if (page.publishedAt === null || page.hidden) return false;
	if (page.status === 'ended') return true;
	return pageTakesGifts(db, env, page.formId, request, { now });
}

/** a supporter's page that has not ended, so its supporter may still edit it. */
type EditableFundraiser = OwnFundraiser & { readonly status: 'pending' | 'live' };

/** what a supporter is told at a page id that is not theirs, or not anyone's. */
export const NOT_YOUR_PAGE = 'No campaign of yours is at this address.';

/**
 * the signed-in supporter and their page `id`, whatever its state: a 404 thrown where the page is
 * not theirs.
 */
export async function ownPage(
	db: Db,
	request: Request,
	id: string,
	now: Date = new Date()
): Promise<{ signedIn: SignedInSupporter; page: OwnFundraiser }> {
	const signedIn = await signedInSupporter(db, request);
	const page = await readOwnFundraiser(db, signedIn.supporterId, id, now);
	if (page === null) notFound(NOT_YOUR_PAGE);
	return { signedIn, page };
}

/**
 * the signed-in supporter and their page `id` as an editable post takes it: a 404 thrown where the
 * page is not theirs, and a 303 to its edit address where it has ended, whose loader leads on to
 * the public page, or to My campaigns while staff have hidden it.
 */
export async function editablePage(
	db: Db,
	request: Request,
	id: string,
	now: Date = new Date()
): Promise<{ signedIn: SignedInSupporter; page: EditableFundraiser }> {
	const { signedIn, page } = await ownPage(db, request, id, now);
	const { status } = page;
	if (status === 'ended') throw redirect(href('/fundraise/pages/:id', { id }), 303);
	return { signedIn, page: { ...page, status } };
}
