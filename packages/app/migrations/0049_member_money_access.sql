-- money access, the one member permission: a boolean on each member (`auth_user`) and on each
-- invitation (`auth_member_invitation`). a further permission is one more column like these.
-- `src/lib/server/db/auth-schema.ts` argues it beside `authUser.moneyAccess`.
--
-- neither table is rebuilt: one native `ADD COLUMN` each, with its check on the column, which sqlite
-- tests against every row already there. the rebuild drizzle-kit drafts for a check would
-- `DROP TABLE auth_user`, and `auth_session` and `auth_account` cascade from it, so every session
-- and every member's password would go with it. the checks are unqualified, so they survive a later
-- rename of either table.
--
-- every member already there gets money access. the deployer's row, at the fixed id
-- `STAFF_USER_ID` in `src/lib/server/auth/staff-plugin.ts`, is not a member and keeps 0. every
-- invitation already there takes the default, 0.
ALTER TABLE `auth_user` ADD `money_access` integer DEFAULT false NOT NULL CONSTRAINT "auth_user_money_access_bool_check" CHECK("money_access" in (0, 1));
--> statement-breakpoint
ALTER TABLE `auth_member_invitation` ADD `money_access` integer DEFAULT false NOT NULL CONSTRAINT "auth_member_invitation_money_access_bool_check" CHECK("money_access" in (0, 1));
--> statement-breakpoint
UPDATE `auth_user` SET `money_access` = 1 WHERE `id` <> '019fb1c4-3a51-7c9e-9f2a-6f0b7e5d84c1';
