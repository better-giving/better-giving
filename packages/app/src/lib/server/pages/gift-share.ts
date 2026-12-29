import { eq } from 'drizzle-orm';
import { href } from 'react-router';
import { giveToProgram } from '../../donate/copy';
import { titleHeading } from '../../donate/page-view';
import type { ShareSubject } from '../../donate/sections/share';
import type { PageSharing } from '../../donate/sections/types';
import { hasEnded } from '../../page/ended';
import { isFundraiserEnded } from '../../supporters/end-date';
import { publishedOrigin, readAuthEnv, readPin } from '../auth/env';
import type { Db } from '../db/client';
import { type Page as PageRow, page, supporterPage } from '../db/schema';
import type { GiftTarget } from '../matching/views';
import { readProgram } from '../programs/queries';
import { readContent, type StoredDocument } from './document';
import { readDonationPage } from './donation-page';
import { campaignName } from './page-writer';

// the public page a donor shares from /gift/{token}, never the capability address itself: the
// live fundraiser, running campaign or active program the gift went to, else the deployment's
// Donation page at `/`. every address uses `publishedOrigin` so pinned `BETTER_AUTH_URL` and
// non-loopback https upgrades stay consistent across return paths; a page's custom share message
// wins over its heading and fallback title, a fundraiser uses its title, and a program uses
// `giveToProgram(name)`.

export type PublicShareTarget = {
	readonly sharing: PageSharing;
	readonly subject: ShareSubject;
};

function shareMessage(
	read: StoredDocument | null,
	fallback: Parameters<typeof titleHeading>[1]
): string {
	if (read?.ok) {
		const custom = read.page.shareMessage?.trim();
		if (custom) return custom;
		return titleHeading(read.page.heading, fallback);
	}
	return titleHeading('', fallback);
}

/**
 * resolves the public share target for a gift whose pointers have already been read.
 *
 * `now` is the request's clock for checking whether a fundraiser or campaign has ended.
 */
export async function resolveGiftPublicShare(
	db: Db,
	env: Env,
	gift: GiftTarget,
	request: Request,
	orgName: string,
	{ now }: { readonly now: number }
): Promise<PublicShareTarget> {
	const requestUrl = new URL(request.url);
	const origin = publishedOrigin(requestUrl, readPin(readAuthEnv(env)));
	const shareUrl = (path: string) => `${origin}${path}`;
	let donationPage: PageRow | null = null;

	if (gift.supporterPageId !== null) {
		const [fundraiser] = await db
			.select({
				slug: supporterPage.slug,
				title: supporterPage.title,
				status: supporterPage.status,
				endsAt: supporterPage.endsAt,
				publishedAt: supporterPage.publishedAt,
				hiddenAt: supporterPage.hiddenAt
			})
			.from(supporterPage)
			.where(eq(supporterPage.id, gift.supporterPageId))
			.limit(1);
		if (
			fundraiser !== undefined &&
			fundraiser.hiddenAt === null &&
			fundraiser.publishedAt !== null &&
			fundraiser.status === 'live' &&
			!isFundraiserEnded(fundraiser, now)
		) {
			return {
				sharing: {
					url: shareUrl(href('/f/:slug', { slug: fundraiser.slug })),
					message: fundraiser.title
				},
				subject: 'campaign'
			};
		}
	} else if (gift.formId !== null) {
		const [foundPage] = await db.select().from(page).where(eq(page.formId, gift.formId)).limit(1);
		if (foundPage?.type === 'donation_page') {
			donationPage = foundPage;
		} else if (
			foundPage !== undefined &&
			foundPage.type === 'campaign' &&
			foundPage.published &&
			foundPage.slug !== null &&
			!hasEnded(foundPage, now)
		) {
			return {
				sharing: {
					url: shareUrl(href('/:slug', { slug: foundPage.slug })),
					message: shareMessage(readContent(foundPage), {
						type: 'campaign',
						pageName: campaignName(foundPage),
						org: { name: orgName }
					})
				},
				subject: 'campaign'
			};
		}
	}

	if (gift.programId !== null) {
		const found = await readProgram(db, gift.programId);
		if (found !== null && found.archivedAt === null) {
			return {
				sharing: {
					url: shareUrl(href('/programs/:id', { id: found.id })),
					message: giveToProgram(found.name)
				},
				subject: 'program'
			};
		}
	}

	const fallbackPage = donationPage ?? (await readDonationPage(db));
	const read = fallbackPage === null ? null : readContent(fallbackPage);
	return {
		sharing: {
			url: shareUrl('/'),
			message: shareMessage(read, {
				type: 'donation_page',
				pageName: null,
				org: { name: orgName }
			})
		},
		subject: 'donate-page'
	};
}
