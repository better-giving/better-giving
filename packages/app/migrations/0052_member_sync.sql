-- the member list a hosted site sends its fiscal sponsor: `member_list` counts every change to it
-- (the version the sponsor keeps the highest of), and `member_snapshot_outbox` is the one snapshot
-- owed, written by each change in its own batch on a site with a sponsor key and deleted by the
-- send that carried it.
-- `src/lib/server/db/schema.ts` argues both beside the tables.
--
-- no rows are seeded: the first change writes each.
CREATE TABLE `member_list` (
	`id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "member_list_id_check" CHECK("member_list"."id" = 'members'),
	CONSTRAINT "member_list_version_check" CHECK("member_list"."version" >= 1)
) STRICT;
--> statement-breakpoint
CREATE TABLE `member_snapshot_outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`leased_until` integer,
	`last_error` text,
	`updated_at` integer NOT NULL,
	CONSTRAINT "member_snapshot_outbox_id_check" CHECK("member_snapshot_outbox"."id" = 'members'),
	CONSTRAINT "member_snapshot_outbox_version_check" CHECK("member_snapshot_outbox"."version" >= 1),
	CONSTRAINT "member_snapshot_outbox_status_check" CHECK("member_snapshot_outbox"."status" in ('pending')),
	CONSTRAINT "member_snapshot_outbox_attempts_check" CHECK("member_snapshot_outbox"."attempts" >= 0),
	CONSTRAINT "member_snapshot_outbox_last_error_not_blank_check" CHECK("member_snapshot_outbox"."last_error" is null or trim("member_snapshot_outbox"."last_error", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
