import type { Db } from '$lib/server/db/client';
import { signInAsDeployer } from './staff-session.testing';
import { run, stmt } from '$lib/server/db/database.testing';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// what the program route specs share, and nothing else: a real staff session, and the write that puts
// a cause in the table past the queries under test.
//
// a module of its own rather than a helper inside one of the specs, because several files need it —
// the same shape ./route-request.testing.ts is under, and it sits here for the same reason that one
// does: **every file directly under ./routes/ is an address to `flatRoutes`**, which passes over
// `*.spec.*` and nothing else (./routes.ts). a helper put beside the routes it serves would be
// served.

/** the origin every request in these files arrives on. not loopback, so the cookie is `__Host-`. */
export const ORIGIN = 'https://donations.example.workers.dev';

/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
export const PASSWORD = 'a-long-enough-password';

/** a real session, as the `Cookie` header a browser would send back. */
export function signIn(db: Db): Promise<string> {
	return signInAsDeployer(db, { env, password: PASSWORD, origin: ORIGIN });
}

/**
 * a cause, written past drizzle so a fixture is not also exercising the queries under test.
 *
 * `createdAt` is what the list orders by. `archived` writes both halves of the retirement —
 * `status` and `archived_at` — because a row holding one without the other is a state no write in
 * this app produces.
 */
export async function insertProgram(options: {
	id: string;
	name: string;
	description?: string | null;
	archived?: boolean;
	createdAt?: number;
}): Promise<string> {
	const { id, name, description = null, archived = false, createdAt = 0 } = options;
	await run(
		stmt(
			`insert into program (id, name, description, status, created_at, updated_at, archived_at)
		 values (?, ?, ?, ?, ?, 0, ?)`,
			id,
			name,
			description,
			archived ? 'archived' : 'active',
			createdAt,
			archived ? 0 : null
		)
	);
	return id;
}
