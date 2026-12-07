import type { Client, InStatement } from '@libsql/client';
import { run, stmt } from '$lib/server/db/database.testing';

/**
 * `on`, except that the first write sent through it is preceded by taking `userId`'s money access
 * away: the race the in-statement guards exist for, a holder losing access between the read that
 * let them ask and the write that acts on it. reads go straight through.
 */
export function losesAccessBeforeWrite(on: Client, userId: string): Client {
	let flipped = false;
	const flip = async () => {
		if (flipped) return;
		flipped = true;
		await run(stmt('update auth_user set money_access = 0 where id = ?', userId));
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
