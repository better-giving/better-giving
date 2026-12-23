import { beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../db/client';
import { client, run, stmt } from '../db/database.testing';
import { readDirectoryEin } from './directory-ein';
import { saveProfile } from './profile.testing';

// the read `pnpm setup-webhook:chariot` makes of the profile, over the row the settings save writes,
// so a column the save stops writing is a red here rather than a deployer told no EIN is saved.

beforeEach(async () => {
	await run(stmt('delete from org_profile'));
});

describe('readDirectoryEin', () => {
	it('reads the EIN the profile holds', async () => {
		await saveProfile(createDb(client), { tax_id: '98-7654321' });

		expect(await readDirectoryEin(client)).toBe('98-7654321');
	});

	it('reads none where no profile is saved', async () => {
		expect(await readDirectoryEin(client)).toBeNull();
	});
});
