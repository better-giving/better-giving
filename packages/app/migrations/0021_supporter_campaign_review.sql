CREATE TABLE `supporter_block` (
	`email` text PRIMARY KEY NOT NULL,
	`blocked_at` integer NOT NULL,
	`blocked_by` text NOT NULL,
	CONSTRAINT "supporter_block_email_lowercase_check" CHECK("supporter_block"."email" = lower("supporter_block"."email")),
	CONSTRAINT "supporter_block_email_not_blank_check" CHECK(trim("supporter_block"."email", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `supporter_page_owner_idx` ON `supporter_page` (`id`,`supporter_id`);--> statement-breakpoint
CREATE TABLE `supporter_review` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`supporter_id` text NOT NULL,
	`version` integer NOT NULL,
	`title` text NOT NULL,
	`story` text NOT NULL,
	`photo_id` text,
	`goal_minor` integer,
	`goal_smart` integer DEFAULT false NOT NULL,
	`ends_at` integer,
	`ends_zone` text,
	`status` text NOT NULL,
	`submitted_at` integer NOT NULL,
	`decided_at` integer,
	`decided_by` text,
	`decision_id` text,
	`message` text,
	`notification` text,
	FOREIGN KEY (`photo_id`) REFERENCES `image`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`page_id`,`supporter_id`) REFERENCES `supporter_page`(`id`,`supporter_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "supporter_review_version_check" CHECK("supporter_review"."version" between 1 and 3),
	CONSTRAINT "supporter_review_status_check" CHECK("supporter_review"."status" in ('waiting', 'approved', 'declined', 'withdrawn')),
	CONSTRAINT "supporter_review_notification_check" CHECK("supporter_review"."notification" in ('first', 'summary')),
	CONSTRAINT "supporter_review_title_not_blank_check" CHECK(trim("supporter_review"."title", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "supporter_review_story_not_blank_check" CHECK(trim("supporter_review"."story", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "supporter_review_goal_smart_bool_check" CHECK("supporter_review"."goal_smart" in (0, 1)),
	CONSTRAINT "supporter_review_goal_check" CHECK("supporter_review"."goal_minor" is null or ("supporter_review"."goal_minor" > 0 and "supporter_review"."goal_smart" = 0)),
	CONSTRAINT "supporter_review_ends_pair_check" CHECK(("supporter_review"."ends_at" is null) = ("supporter_review"."ends_zone" is null)),
	CONSTRAINT "supporter_review_ends_at_positive_check" CHECK("supporter_review"."ends_at" is null or "supporter_review"."ends_at" > 0),
	CONSTRAINT "supporter_review_ends_zone_not_blank_check" CHECK("supporter_review"."ends_zone" is null or trim("supporter_review"."ends_zone", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "supporter_review_decision_check" CHECK(("supporter_review"."status" = 'waiting' and "supporter_review"."decided_at" is null and "supporter_review"."decided_by" is null and "supporter_review"."decision_id" is null)
				or "supporter_review"."status" = 'withdrawn'
				or ("supporter_review"."status" in ('approved', 'declined') and "supporter_review"."decided_at" is not null
					and "supporter_review"."decided_by" is not null and "supporter_review"."decision_id" is not null))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `supporter_review_version_idx` ON `supporter_review` (`page_id`,`version`);--> statement-breakpoint
CREATE UNIQUE INDEX `supporter_review_waiting_idx` ON `supporter_review` (`supporter_id`) WHERE "supporter_review"."status" = 'waiting';--> statement-breakpoint
CREATE INDEX `supporter_review_photo_id_idx` ON `supporter_review` (`photo_id`);--> statement-breakpoint
CREATE INDEX `supporter_review_notification_idx` ON `supporter_review` (`notification`,`submitted_at`);--> statement-breakpoint
ALTER TABLE `image` ADD `supporter_owner_id` text REFERENCES supporter(id);--> statement-breakpoint
CREATE INDEX `image_supporter_owner_id_idx` ON `image` (`supporter_owner_id`);
