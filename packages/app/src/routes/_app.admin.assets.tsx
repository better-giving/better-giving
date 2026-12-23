import { Column } from '@better-giving/operator/components/shell/Layout';
import { QrCode } from '$lib/admin/assets/qr-code';
import { ScreenHeading } from '$lib/admin/crumbs';
import { screenTitle } from '$lib/admin/screen-title';
import { imageSrc } from '$lib/page/image-src';
import { publishedOrigin, readAuthEnv, readPin } from '$lib/server/auth';
import { loadFailed } from '$lib/server/db/load-failure';
import { readOrgProfile } from '$lib/server/org/queries';
import { database, platform } from '../context';
import type { Route } from './+types/_app.admin.assets';

// what an organization prints and shares: a QR code for its home page, where donors give.

const SCREEN_TITLE = 'Assets';

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request }: Route.LoaderArgs) {
	let profile: Awaited<ReturnType<typeof readOrgProfile>>;
	try {
		profile = await readOrgProfile(context.get(database));
	} catch (e) {
		console.error('loading the assets page failed:', e);
		loadFailed('This page');
	}
	const logoId = profile?.logoImageId ?? null;
	return {
		// the pinned address where there is one: a printed code outlives the host it was opened on.
		origin: publishedOrigin(new URL(request.url), readPin(readAuthEnv(context.get(platform).env))),
		logo: logoId === null ? null : imageSrc(logoId)
	};
}

export default function AssetsPage({ loaderData }: Route.ComponentProps) {
	const { origin, logo } = loaderData;
	return (
		<Column wide stack={false}>
			<ScreenHeading title={SCREEN_TITLE} />
			<div className="adm-assets">
				<QrCode name="Home page" address={`${origin}/`} fileId="home" logo={logo} />
			</div>
		</Column>
	);
}
