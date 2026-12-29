import { data, href } from 'react-router';
import { giveToProgram } from '$lib/donate/copy';
import { donorPageRateLimitRefusal } from '$lib/server/api/rate-limit';
import type { Db } from '$lib/server/db/client';
import { readRunningCampaigns } from '$lib/server/pages/campaign';
import { ensureDonationPage } from '$lib/server/pages/donation-page';
import { programGoal } from '$lib/server/pages/goal';
import { loadProgramFrame, refusedPage } from '$lib/server/pages/view';
import { readProgram } from '$lib/server/programs/queries';
import { readSiteNavAccount } from '$lib/server/supporters/area';

// what one program's public page answers (src/routes/programs.$id.tsx, whose header argues each
// answer), and the address it is at.

export async function loadProgramPage({
	db,
	env,
	overLimit,
	programId,
	request
}: {
	readonly db: Db;
	readonly env: unknown;
	/** the verdict `meterDonorPage` in $lib/server/api/meter.ts put on the request. */
	readonly overLimit: boolean;
	readonly programId: string;
	readonly request: Request;
}) {
	if (overLimit) return donorPageRateLimitRefusal();
	const now = Date.now();
	const donationPage = await ensureDonationPage(db);
	const frame = await loadProgramFrame(db, env, donationPage.formId, request, { now });
	if (frame === null) return refusedPage();
	const { org, logo, look, config, reserve, money } = frame;
	const [found, account] = await Promise.all([
		readProgram(db, programId),
		readSiteNavAccount(db, request)
	]);
	if (found === null || found.archivedAt !== null) {
		return data({ kind: 'closed', org, logo, look, account } as const, {
			status: 404,
			headers: { 'cache-control': 'no-store' }
		});
	}
	const [goal, campaigns] = await Promise.all([
		programGoal(db, found, money.currency),
		readRunningCampaigns(db, now, found.id)
	]);
	const url = new URL(request.url);
	const program = {
		id: found.id,
		name: found.name,
		description: found.description,
		photoImageId: found.imageId
	};
	return data(
		{
			kind: 'program',
			program,
			goal,
			campaigns,
			money,
			org,
			logo,
			look,
			sharing: {
				message: giveToProgram(program.name),
				url: programPageUrl(url.origin, program.id)
			},
			config,
			reserve,
			account
		} as const,
		{ headers: { 'cache-control': 'no-store' } }
	);
}

/** a program's public page as an absolute address on `origin`: what its page shares and its editor shows. */
export function programPageUrl(origin: string, programId: string): string {
	return `${origin}${href('/programs/:id', { id: programId })}`;
}
