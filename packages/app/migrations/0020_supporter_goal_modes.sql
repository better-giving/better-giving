PRAGMA defer_foreign_keys=true;--> statement-breakpoint
CREATE TABLE `__new_supporter_page` (
	`id` text PRIMARY KEY NOT NULL,
	`supporter_id` text NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`story` text NOT NULL,
	`goal_minor` integer,
	`currency` text NOT NULL,
	`photo_id` text,
	`form_id` text NOT NULL,
	`status` text NOT NULL,
	`published_at` integer,
	`ended_at` integer,
	`hidden_at` integer,
	`hidden_note` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`ends_at` integer,
	`ends_zone` text,
	`goal_smart` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`supporter_id`) REFERENCES `supporter`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`photo_id`) REFERENCES `image`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`form_id`) REFERENCES `form`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "supporter_page_status_check" CHECK("status" in ('pending', 'live', 'ended')),
	CONSTRAINT "supporter_page_title_not_blank_check" CHECK(trim("title", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "supporter_page_story_not_blank_check" CHECK(trim("story", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "supporter_page_goal_minor_positive_check" CHECK("goal_minor" is null or "goal_minor" > 0),
	CONSTRAINT "supporter_page_goal_smart_bool_check" CHECK("goal_smart" in (0, 1)),
	CONSTRAINT "supporter_page_goal_exclusive_check" CHECK("goal_minor" is null or "goal_smart" = 0),
	CONSTRAINT "supporter_page_currency_check" CHECK(length("currency") = 3 and "currency" = upper("currency") and "currency" glob '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "supporter_page_published_check" CHECK(("status" <> 'pending' or "published_at" is null) and ("status" <> 'live' or "published_at" is not null)),
	CONSTRAINT "supporter_page_ended_check" CHECK(("status" = 'ended') = ("ended_at" is not null)),
	CONSTRAINT "supporter_page_hidden_note_not_blank_check" CHECK("hidden_note" is null or trim("hidden_note", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "supporter_page_hidden_note_hidden_check" CHECK("hidden_note" is null or "hidden_at" is not null),
	CONSTRAINT "supporter_page_ends_at_positive_check" CHECK("ends_at" is null or "ends_at" > 0),
	CONSTRAINT "supporter_page_ends_pair_check" CHECK(("ends_at" is null) = ("ends_zone" is null)),
	CONSTRAINT "supporter_page_ends_zone_not_blank_check" CHECK("ends_zone" is null or trim("ends_zone", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
--> statement-breakpoint
INSERT INTO `__new_supporter_page`("id", "supporter_id", "slug", "title", "story", "goal_minor", "currency", "photo_id", "form_id", "status", "published_at", "ended_at", "hidden_at", "hidden_note", "created_at", "updated_at", "ends_at", "ends_zone", "goal_smart") SELECT "id", "supporter_id", "slug", "title", "story", "goal_minor", "currency", "photo_id", "form_id", "status", "published_at", "ended_at", "hidden_at", "hidden_note", "created_at", "updated_at", "ends_at", "ends_zone", 0 FROM `supporter_page`;--> statement-breakpoint
DROP TRIGGER `page_slug_insert_guard`;--> statement-breakpoint
DROP TRIGGER `page_slug_update_guard`;--> statement-breakpoint
DROP TABLE `supporter_page`;--> statement-breakpoint
ALTER TABLE `__new_supporter_page` RENAME TO `supporter_page`;--> statement-breakpoint
CREATE UNIQUE INDEX `supporter_page_slug_idx` ON `supporter_page` (`slug`);--> statement-breakpoint
CREATE UNIQUE INDEX `supporter_page_form_id_idx` ON `supporter_page` (`form_id`);--> statement-breakpoint
CREATE INDEX `supporter_page_supporter_created_idx` ON `supporter_page` (`supporter_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `supporter_page_created_idx` ON `supporter_page` (`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `supporter_page_photo_id_idx` ON `supporter_page` (`photo_id`);--> statement-breakpoint
CREATE TRIGGER `supporter_page_slug_insert_guard` BEFORE INSERT ON `supporter_page`
WHEN EXISTS (SELECT 1 FROM `page` WHERE `page`.`slug` = NEW.`slug`)
BEGIN
	SELECT RAISE(ABORT, 'supporter_page.slug is a campaign''s address');
END;
--> statement-breakpoint
CREATE TRIGGER `supporter_page_slug_update_guard` BEFORE UPDATE OF `slug` ON `supporter_page`
WHEN NEW.`slug` IS NOT OLD.`slug`
	AND EXISTS (SELECT 1 FROM `page` WHERE `page`.`slug` = NEW.`slug`)
BEGIN
	SELECT RAISE(ABORT, 'supporter_page.slug is a campaign''s address');
END;
--> statement-breakpoint
CREATE TRIGGER `page_slug_insert_guard` BEFORE INSERT ON `page`
WHEN NEW.`slug` IS NOT NULL
	AND EXISTS (SELECT 1 FROM `supporter_page` WHERE `supporter_page`.`slug` = NEW.`slug`)
BEGIN
	SELECT RAISE(ABORT, 'page.slug is a supporter fundraiser''s address');
END;
--> statement-breakpoint
CREATE TRIGGER `page_slug_update_guard` BEFORE UPDATE OF `slug` ON `page`
WHEN NEW.`slug` IS NOT NULL
	AND NEW.`slug` IS NOT OLD.`slug`
	AND EXISTS (SELECT 1 FROM `supporter_page` WHERE `supporter_page`.`slug` = NEW.`slug`)
BEGIN
	SELECT RAISE(ABORT, 'page.slug is a supporter fundraiser''s address');
END;
--> statement-breakpoint
CREATE TABLE `__fk_guard` (`orphans` integer NOT NULL, CONSTRAINT "foreign_keys_point_at_nothing" CHECK("orphans" = 0)) STRICT;--> statement-breakpoint
INSERT INTO `__fk_guard` (`orphans`) SELECT count(*) FROM pragma_foreign_key_check;--> statement-breakpoint
DROP TABLE `__fk_guard`;--> statement-breakpoint
PRAGMA defer_foreign_keys=false;