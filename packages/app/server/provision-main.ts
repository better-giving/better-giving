/**
 * the provisioning command itself: runs `runProvision` with `process.argv`, `process.env` and a
 * reader of `../migrations`, and prints. `scripts/provision.ts` is this file in a checkout,
 * loaded through vite; in the production image it is this file bundled (`Dockerfile`), so there is
 * one implementation of the command and two ways to load it. what a run does is
 * ../src/lib/server/provision.ts's header.
 */

import { resolve } from 'node:path';
import { readMigrations } from '../src/lib/server/db/migrate.ts';
import { runProvision } from '../src/lib/server/provision.ts';

const result = await runProvision(process.argv.slice(2), process.env, new Date(), () =>
	readMigrations(resolve(import.meta.dirname, '../migrations'))
);
if (result.ok) {
	for (const line of result.lines) console.log(line);
} else {
	console.error(result.message);
	process.exitCode = result.status;
}
