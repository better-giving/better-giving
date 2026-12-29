import type { Db } from '../db/client';
import { donorAddressSetting } from '../db/schema';

// site-wide switch deciding whether every donation form asks donors for their postal address.
// every read and write of `donor_address_setting` is here, so the table object stays inside this file.

const ID = 'default';

/** whether donation forms ask for a donor postal address. absent row is `false`. */
export async function readDonorAddressEnabled(db: Db): Promise<boolean> {
	return donorAddressEnabledOf(await donorAddressSettingStatement(db));
}

/**
 * `readDonorAddressEnabled`'s select as a statement, for a caller reading it inside its own
 * `batch()` (../forms/published-config.ts); `donorAddressEnabledOf` maps the rows.
 */
export function donorAddressSettingStatement(db: Db) {
	return db.select().from(donorAddressSetting);
}

/** `readDonorAddressEnabled`'s answer off the rows `donorAddressSettingStatement` returned. */
export function donorAddressEnabledOf(
	rows: Awaited<ReturnType<typeof donorAddressSettingStatement>>
): boolean {
	const [row] = rows;
	return row?.enabled === true;
}

/** upsert the singleton switch (`id = 'default'`). drizzle stamps `updated_at` on both arms. */
export async function setDonorAddressEnabled(db: Db, enabled: boolean): Promise<void> {
	await db
		.insert(donorAddressSetting)
		.values({ id: ID, enabled })
		.onConflictDoUpdate({ target: donorAddressSetting.id, set: { enabled } });
}
