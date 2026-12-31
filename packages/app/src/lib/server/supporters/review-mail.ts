import { supporterReview as letters } from '@better-giving/emails';
import { renderEmail } from '@better-giving/emails/render';
import { and, eq, lt } from 'drizzle-orm';
import { href } from 'react-router';
import { APP_NAME } from '../../app-name';
import type { Db } from '../db/client';
import { supporter, supporterPage, supporterReview } from '../db/schema';
import { mailOperator, unsentBecause } from '../email/alert';
import { createEmailProvider } from '../email/factory';
import { readOrgProfile } from '../org/queries';
import { pageTakesGifts } from '../pages/view';
import { supporterLinkOrigin } from './area';
import { type Review, SEND_LIMIT, waitingSql } from './review';
import { sendHeld } from './review-views';

async function campaign(db: Db, review: Review) {
	const [row] = await db
		.select({
			name: supporter.name,
			to: supporter.email,
			slug: supporterPage.slug,
			formId: supporterPage.formId,
			hiddenAt: supporterPage.hiddenAt,
			currency: supporterPage.currency
		})
		.from(supporterPage)
		.innerJoin(supporter, eq(supporter.id, supporterPage.supporterId))
		.where(eq(supporterPage.id, review.pageId));
	if (!row) throw new Error('Campaign missing during notification');
	const edit =
		(await db.$count(
			supporterReview,
			and(
				eq(supporterReview.pageId, review.pageId),
				lt(supporterReview.version, review.version),
				eq(supporterReview.status, 'approved')
			)
		)) > 0;
	return { ...row, edit, title: review.title };
}

export async function sendArrival(db: Db, env: Env, review: Review) {
	if (!review.notification) return;
	try {
		const pin = supporterLinkOrigin(env);
		if (!pin.ok) throw new Error(pin.why);
		const orgName = (await readOrgProfile(db))?.legalName ?? APP_NAME;
		const deps = { db, email: createEmailProvider(env) };
		if (review.notification === 'first') {
			const { name, title, edit, currency } = await campaign(db, review);
			await mailOperator(
				deps,
				letters.request({
					orgName,
					name,
					title,
					edit,
					currency,
					goalMinor: review.goalMinor,
					smart: review.goalSmart,
					endsAt: review.endsAt,
					endsZone: review.endsZone,
					url: pin.origin + href('/admin/supporter-pages/:id/review', { id: review.pageId })
				})
			);
		} else {
			const rows = await db
				.select({ published: supporterPage.publishedAt })
				.from(supporterReview)
				.innerJoin(supporterPage, eq(supporterPage.id, supporterReview.pageId))
				.where(waitingSql(db, new Date()));
			if (rows.length)
				await mailOperator(
					deps,
					letters.summary({
						orgName,
						total: rows.length,
						changes: rows.filter((row) => row.published).length,
						url: `${pin.origin + href('/admin/campaigns')}?tab=supporters`
					})
				);
		}
	} catch (e) {
		console.error('Staff campaign notification failed:', e);
	}
}

export async function sendDecisions(db: Db, env: Env, reviews: Review[]) {
	const pin = supporterLinkOrigin(env);
	for (const review of reviews) {
		try {
			const orgName = (await readOrgProfile(db))?.legalName ?? APP_NAME;
			const { to, name, title, edit, slug, formId, hiddenAt } = await campaign(db, review);
			const approved = review.status === 'approved';
			// a page off public view takes no changes either (`insertReview` in ./review.ts).
			const held =
				hiddenAt !== null ||
				(await sendHeld(db, new Date(), review.supporterId, review.version)) !== null;
			// an approved page answers 404 until the organisation can take a gift through it.
			const opens =
				!pin.ok ||
				(await pageTakesGifts(db, env, formId, new Request(pin.origin), { now: Date.now() }));
			const path = approved
				? href('/f/:slug', { slug })
				: href('/fundraise/pages/:id', { id: review.pageId });
			const message = await renderEmail(
				letters.decision({
					orgName,
					name,
					title,
					edit,
					approved,
					opens,
					message: review.message,
					remaining: held ? 0 : SEND_LIMIT - review.version,
					url: pin.ok && (approved ? opens : !held) ? pin.origin + path : null
				})
			);
			const sent = await createEmailProvider(env).send({ to, ...message });
			if (!sent.ok) console.error('Campaign decision email failed:', unsentBecause(sent));
		} catch (e) {
			console.error('Campaign decision email failed:', e);
		}
	}
}
