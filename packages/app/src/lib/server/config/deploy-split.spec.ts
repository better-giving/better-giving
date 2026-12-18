import { DEPLOY_VARS, envLine, setupWebhookCommand } from '@better-giving/operator/deploy-split';
import { describe, expect, it } from 'vitest';
import { AUTH_VAR_NAMES } from '../auth/env';
import { CONFIG_VAR_NAMES } from './env';

// the gate on "the app tells an operator to set a value the way DEPLOY.md says it is set".
//
// every name on `DEPLOY_VARS` is a line in `.env`, and `packages/operator/src/deploy-split.ts`
// builds the instructions the app prints. this spec holds that list to `CONFIG_VAR_NAMES` and
// `AUTH_VAR_NAMES` in both directions: a `satisfies` on the list cannot reach `ConfigEnv` or
// `AuthEnv` from the leaf, so this checks both that nothing read is missing from the list and
// nothing listed goes unread.

describe('the command an operator is told to set a value with', () => {
	/**
	 * the list covers every name the config and auth readers take and invents none. a name they
	 * read that the list does not hold has no command at all, and a name on the list that neither
	 * reads is an instruction to set a variable this deployment never looks at.
	 */
	it('holds every name `CONFIG_VAR_NAMES` and `AUTH_VAR_NAMES` read, and nothing else', () => {
		const read = [...CONFIG_VAR_NAMES, ...AUTH_VAR_NAMES];
		const listed: readonly string[] = DEPLOY_VARS;
		expect(read.filter((name) => !listed.includes(name))).toEqual([]);
		expect(listed.filter((name) => !(read as readonly string[]).includes(name))).toEqual([]);
		expect(new Set(listed).size).toBe(listed.length);
	});

	it('sets a variable with a line in `.env`', () => {
		expect(envLine('SMTP_HOST')).toBe('SMTP_HOST=<value>');
	});

	/**
	 * `run --rm` and never `exec`: the script runs right after the keys go into `.env`, and `exec`
	 * reads the environment the running container started with, so it misses them and exits 1
	 * (DEPLOY.md → Payments).
	 */
	it('registers payment notices in a container that reads `.env` as it is now', () => {
		expect(setupWebhookCommand('stripe')).toBe(
			'docker compose run --rm app node scripts/setup-webhook.ts stripe'
		);
	});
});
