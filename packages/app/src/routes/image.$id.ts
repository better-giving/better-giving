import { eq } from 'drizzle-orm';
import { image, supporterPage, supporterReview, supporter } from '$lib/server/db/schema';
import { staffSession } from '$lib/server/auth/gate';
import { readSupporterSession } from '$lib/server/supporters/session';
import {
	imageRateLimitKey,
	imageRateLimitRefusal,
	isRateLimited
} from '$lib/server/api/rate-limit';
import { d1BytesPort } from '$lib/server/images/bytes';
import { servedImage } from '$lib/server/images/served';
import { database, platform } from '../context';
import type { Route } from './+types/image.$id';

// one image's bytes by its id, which is every address an image has: the path names an id and never
// where the bytes are kept, so moving them behind another adapter of the port changes nothing here
// ($lib/server/images/bytes.ts argues the port). the answer and its headers are
// $lib/server/images/served.ts's. an id matching no row, malformed ones included, is a 404 with no
// body, saying nothing about what is stored.
//
// a resource route (https://reactrouter.com/how-to/resource-routes): no default export, so the
// loader's `Response` is the answer. react router sends `GET` and `HEAD` alike to it.
//
// only a view the cache does not hold is charged: the meter protects the database, and a view
// answered from the process's cache never reaches it. so a caller over the limit is still drawn
// every photo already kept, and is refused only the read.
export async function loader({ context, params, request }: Route.LoaderArgs): Promise<Response> {
	const { env, deferred } = context.get(platform);
	return servedImage(
		d1BytesPort(context.get(database)),
		deferred,
		{ origin: new URL(request.url).origin, id: params.id },
		{
			beforeRead: async () => {
				if (await isRateLimited(env.API_RATE_LIMITER, imageRateLimitKey(request)))
					return imageRateLimitRefusal();
				const db = context.get(database);
				// A campaign upload stays private through submission and withdrawal. Only approved photos may reach shared caches.
				const [row] = await db
					.select({
						upload: image.supporterOwnerId,
						profile: supporter.id,
						owner: supporterPage.supporterId,
						published: supporterPage.publishedAt,
						review: supporterReview.supporterId
					})
					.from(image)
					.leftJoin(supporterPage, eq(supporterPage.photoId, image.id))
					.leftJoin(supporterReview, eq(supporterReview.photoId, image.id))
					.leftJoin(supporter, eq(supporter.photoId, image.id))
					.where(eq(image.id, params.id))
					.limit(1);
				if (!row || row.published || row.profile) return null;
				const owner = row.owner ?? row.review ?? row.upload;
				if (!owner) return null;
				const now = new Date();
				if ((await readSupporterSession(db, request, now))?.supporterId === owner) return 'private';
				if (
					row.review &&
					request.headers.has('cookie') &&
					(await staffSession(context, request, new URL(request.url))).session
				)
					return 'private';
				return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
			}
		}
	);
}
