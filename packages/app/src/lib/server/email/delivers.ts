import { MAIL_SMTP_VARS, readConfigEnv } from '../config/env';

// whether every `MAIL_SMTP_VARS` variable is set on this deployment's env.
//
// presence only, never value sniffing: `readConfigEnv` in ../config/env.ts drops blanks and trims
// the rest, so a missing name and an empty one both read as unset. matches `smtp` in
// ../config/readiness.ts.

/** true when every `MAIL_SMTP_VARS` variable is present in `source`. */
export function mailDelivers(source: unknown): boolean {
	const env = readConfigEnv(source);
	return MAIL_SMTP_VARS.every((name) => Boolean(env[name]));
}
