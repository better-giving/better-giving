/**
 * `pnpm db:provision` — the facts a person types on the setup screens, written to the database at
 * `DATABASE_URL` with nobody at a terminal: the organisation's details, a starter donation form
 * allowed on the website, the first member's invitation, and one connector key. what a run writes,
 * and what a rerun does to a database already set up, is ../src/lib/server/provision.ts's header.
 * run it after `pnpm db:migrate`.
 *
 * everything it prints is on stdout, including the invitation link and the connector key, each shown
 * once and never again; pnpm adds its own banner there unless silenced, which the root `db:provision`
 * forwarder does and `pnpm run` from inside this package does not. a refusal or a missing value
 * is on stderr with exit status 1, and an invocation it cannot read is status 2.
 *
 * it loads that module through vite, which resolves the `$lib` alias and the extensionless imports
 * the app's own modules are written with, where the other scripts import only modules node resolves
 * as they are. so it runs from a checkout, where vite is installed, and not from the production image
 * (`Dockerfile`), which carries the built server and no vite.
 */

import { resolve } from 'node:path';
import { createServer } from 'vite';

/** the part of `runProvision` this file calls, stated here because a type import would pull the app's graph into this program's check. */
type Provision = {
	runProvision(
		argv: readonly string[],
		env: Readonly<Record<string, string | undefined>>
	): Promise<
		{ ok: true; lines: readonly string[] } | { ok: false; message: string; status: 1 | 2 }
	>;
};

const vite = await createServer({
	root: resolve(import.meta.dirname, '..'),
	appType: 'custom',
	logLevel: 'error',
	server: { middlewareMode: true, hmr: false, ws: false, watch: null }
});
try {
	const { runProvision } = (await vite.ssrLoadModule('/src/lib/server/provision.ts')) as Provision;
	const result = await runProvision(process.argv.slice(2), process.env);
	if (result.ok) {
		for (const line of result.lines) console.log(line);
	} else {
		console.error(result.message);
		process.exitCode = result.status;
	}
} finally {
	await vite.close();
}
