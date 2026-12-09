-- a role on each member (`auth_user`) and on each invitation (`auth_member_invitation`), as text with
-- no check: the set of roles is the app's code, so a new role changes neither table, and a stored
-- role the code does not know grants nothing. `src/lib/server/db/auth-schema.ts` argues it beside
-- `authUser.role`.
--
-- neither table is rebuilt: one native `ADD COLUMN` each. a rebuild would `DROP TABLE auth_user`,
-- and `auth_session` and `auth_account` cascade from it, so every session and every member's
-- password would go with it.
--
-- every member already there becomes `admin`. the deployer's row, at the fixed id `STAFF_USER_ID`
-- in `src/lib/server/auth/staff-plugin.ts`, is not a member and keeps `member`. every invitation
-- already there takes the default, `member`.
ALTER TABLE `auth_member_invitation` ADD `role` text DEFAULT 'member' NOT NULL;--> statement-breakpoint
ALTER TABLE `auth_user` ADD `role` text DEFAULT 'member' NOT NULL;--> statement-breakpoint
UPDATE `auth_user` SET `role` = 'admin' WHERE `id` <> '019fb1c4-3a51-7c9e-9f2a-6f0b7e5d84c1';
