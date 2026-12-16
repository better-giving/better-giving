CREATE TABLE `notification_address_outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`email` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`leased_until` integer,
	`last_error` text,
	`updated_at` integer NOT NULL,
	CONSTRAINT "notification_address_outbox_id_check" CHECK("notification_address_outbox"."id" = 'default'),
	CONSTRAINT "notification_address_outbox_version_check" CHECK("notification_address_outbox"."version" >= 1),
	CONSTRAINT "notification_address_outbox_status_check" CHECK("notification_address_outbox"."status" in ('pending')),
	CONSTRAINT "notification_address_outbox_attempts_check" CHECK("notification_address_outbox"."attempts" >= 0),
	CONSTRAINT "notification_address_outbox_last_error_not_blank_check" CHECK("notification_address_outbox"."last_error" is null or trim("notification_address_outbox"."last_error", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
--> statement-breakpoint
CREATE TABLE `notification_address_version` (
	`id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "notification_address_version_id_check" CHECK("notification_address_version"."id" = 'default'),
	CONSTRAINT "notification_address_version_version_check" CHECK("notification_address_version"."version" >= 1)
) STRICT;
