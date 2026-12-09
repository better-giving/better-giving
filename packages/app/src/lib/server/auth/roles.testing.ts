import type { Client, InStatement } from '@libsql/client';
import { run, stmt } from '$lib/server/db/database.testing';

/**
 * a stored role no `ROLES` entry will ever name, for the cases that prove a role the map lacks
 * grants nothing. a real role is a bare word; this one is not, so adding a role cannot turn it
 * into one (`roles.spec.ts` asserts it is not a key of the map).
 */
export const UNMAPPED_ROLE = 'unmapped (test only)';

/**
 * `on`, except that the first write sent through it is preceded by demoting `userId` to `member`:
 * the race the in-statement guards exist for, an admin losing the role between the read that let
 * them ask and the write that acts on it. reads go straight through.
 */
export function losesRoleBeforeWrite(on: Client, userId: string): Client {
	let flipped = false;
	const flip = async () => {
		if (flipped) return;
		flipped = true;
		await run(stmt("update auth_user set role = 'member' where id = ?", userId));
	};
	return new Proxy(on, {
		get(target, key) {
			if (key === 'batch') {
				return async (...args: Parameters<Client['batch']>) => {
					await flip();
					return target.batch(...args);
				};
			}
			if (key === 'execute') {
				return async (statement: InStatement) => {
					const sql = typeof statement === 'string' ? statement : statement.sql;
					if (/^\s*(update|insert|delete)\b/i.test(sql)) await flip();
					return target.execute(statement);
				};
			}
			const value = Reflect.get(target, key, target);
			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
}
