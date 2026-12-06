/**
 * `pnpm db:provision` — the facts a person types on the setup screens, written to the database at
 * `DATABASE_URL` with nobody at a terminal: the organisation's details, a starter donation form
 * allowed on the website, the first member's invitation, and one connector key. what a run writes,
 * and what a rerun does to a database already set up, is ../src/lib/server/provision.ts's header.
 * it applies the pending migrations first, so an empty database file is enough.
 *
 * on a deployed host: `docker compose run --rm app node scripts/provision.ts <the same flags>`,
 * which runs the bundle the image carries (../server/provision-main.ts), with no checkout and no vite.
 *
 * everything it prints is on stdout, including the invitation link and the connector key, each shown
 * once and never again; pnpm adds its own banner there unless silenced, which the root `db:provision`
 * forwarder does and `pnpm run` from inside this package does not. a refusal or a missing value
 * is on stderr with exit status 1, and an invocation it cannot read is status 2.
 *
 * in a checkout this file loads ../server/provision-main.ts through vite, which resolves the `$lib` alias
 * and the extensionless imports the app's own modules are written with. the image's copy of this
 * name is that file bundled, so none of this file's text is in it.
 */

import { resolve } from 'node:path';
import { createServer } from 'vite';

const vite = await createServer({
	root: resolve(import.meta.dirname, '..'),
	appType: 'custom',
	logLevel: 'error',
	server: { middlewareMode: true, hmr: false, ws: false, watch: null }
});
try {
	await vite.ssrLoadModule('/server/provision-main.ts');
} finally {
	await vite.close();
}
