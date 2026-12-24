PRAGMA defer_foreign_keys=true;--> statement-breakpoint
-- a page held three documents, `draft`, `published` and `last_published`, and a stored `state`.
-- it holds one from here, `content`, beside whether it is published and when it first was.
--
-- donation settings leave the document for the owned `form` row. a page that has been published has
-- that row already as gifts were charged against it, and it is left alone. a campaign never
-- published holds its settings in its draft alone, so the three updates below write them down,
-- each only where the row's own checks and the save's rule take them; else the row keeps its own.
UPDATE `form` SET
	`min_minor` = (SELECT json_extract(p.`draft`, '$.settings.minMinor') FROM `page` p WHERE p.`form_id` = `form`.`id`),
	`max_minor` = (SELECT json_extract(p.`draft`, '$.settings.maxMinor') FROM `page` p WHERE p.`form_id` = `form`.`id`),
	`suggested_amounts` = (SELECT json_extract(p.`draft`, '$.settings.suggestedAmounts') FROM `page` p WHERE p.`form_id` = `form`.`id`),
	`benefit_description` = (SELECT json_extract(p.`draft`, '$.settings.benefitDescription') FROM `page` p WHERE p.`form_id` = `form`.`id`),
	`benefit_value_minor` = (SELECT json_extract(p.`draft`, '$.settings.benefitValueMinor') FROM `page` p WHERE p.`form_id` = `form`.`id`)
WHERE EXISTS (
	SELECT 1 FROM `page` p
	WHERE p.`form_id` = `form`.`id` AND p.`state` = 'never_published'
		AND json_type(p.`draft`, '$.settings.suggestedAmounts') = 'array'
		AND coalesce(json_extract(p.`draft`, '$.settings.minMinor') <= json_extract(p.`draft`, '$.settings.maxMinor'), 1)
		AND NOT EXISTS (
			SELECT 1 FROM json_each(p.`draft`, '$.settings.suggestedAmounts') amount
			WHERE amount.value < json_extract(p.`draft`, '$.settings.minMinor')
				OR amount.value > json_extract(p.`draft`, '$.settings.maxMinor')
		)
);--> statement-breakpoint
UPDATE `form` SET
	`program_mode` = (SELECT json_extract(p.`draft`, '$.settings.programMode') FROM `page` p WHERE p.`form_id` = `form`.`id`),
	`program_id` = (SELECT json_extract(p.`draft`, '$.settings.programId') FROM `page` p WHERE p.`form_id` = `form`.`id`)
WHERE EXISTS (
	SELECT 1 FROM `page` p
	WHERE p.`form_id` = `form`.`id` AND p.`state` = 'never_published'
		AND (
			(json_extract(p.`draft`, '$.settings.programMode') IN ('none', 'choice')
				AND json_extract(p.`draft`, '$.settings.programId') IS NULL)
			OR (json_extract(p.`draft`, '$.settings.programMode') = 'pinned' AND EXISTS (
				SELECT 1 FROM `program` g
				WHERE g.`id` = json_extract(p.`draft`, '$.settings.programId') AND g.`archived_at` IS NULL
			))
		)
);--> statement-breakpoint
UPDATE `form` SET
	`name` = (SELECT substr(json_extract(p.`draft`, '$.name'), 1, 200) FROM `page` p WHERE p.`form_id` = `form`.`id`)
WHERE EXISTS (
	SELECT 1 FROM `page` p
	WHERE p.`form_id` = `form`.`id` AND p.`state` = 'never_published' AND json_extract(p.`draft`, '$.name') IS NOT NULL
);--> statement-breakpoint
-- an ended campaign is a published one whose end has come, and its owned row stands as one's does.
UPDATE `form` SET `status` = 'live'
WHERE `status` = 'draft' AND EXISTS (SELECT 1 FROM `page` p WHERE p.`form_id` = `form`.`id` AND p.`state` = 'ended');--> statement-breakpoint
CREATE TABLE `__new_page` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`name` text,
	`slug` text,
	`form_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`campaign_type` text,
	`content` text NOT NULL,
	`published` integer NOT NULL,
	`first_published_at` integer,
	`follows_programs` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`form_id`) REFERENCES `form`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "page_type_check" CHECK("type" in ('donation_page', 'campaign')),
	CONSTRAINT "page_published_bool_check" CHECK("published" in (0, 1)),
	CONSTRAINT "page_follows_programs_bool_check" CHECK("follows_programs" in (0, 1)),
	CONSTRAINT "page_first_published_check" CHECK("published" = 0 or "first_published_at" is not null),
	CONSTRAINT "page_donation_page_published_check" CHECK("type" <> 'donation_page' or "published" = 1),
	CONSTRAINT "page_follows_programs_check" CHECK("type" <> 'campaign' or "follows_programs" = 0),
	CONSTRAINT "page_name_check" CHECK(("type" <> 'donation_page' or "name" is null) and ("type" <> 'campaign' or ("name" is not null and trim("name", char(32, 9, 10, 11, 12, 13, 160)) <> ''))),
	CONSTRAINT "page_content_object_check" CHECK(json_valid("content") and json_type("content") = 'object'),
	CONSTRAINT "page_slug_check" CHECK(("type" <> 'donation_page' or "slug" is null) and ("type" <> 'campaign' or "slug" is not null or json_extract("content", '$.endsAt') is not null)),
	CONSTRAINT "page_campaign_only_settings_check" CHECK("type" <> 'donation_page' or (json_extract("content", '$.goalMinor') is null and json_extract("content", '$.endsAt') is null)),
	CONSTRAINT "page_campaign_type_check" CHECK("campaign_type" is null or ("type" = 'campaign' and "campaign_type" in ('year_end', 'emergency', 'building', 'event', 'tribute', 'monthly', 'program', 'other')))
) STRICT;
--> statement-breakpoint
-- a published page keeps what donors are served now, and its unpublished edits go. a campaign never
-- published has its draft alone. the photos only a dropped document placed are left unreferenced,
-- and the sweep of unheld images frees them.
--
-- a never-published campaign's name and link are its draft's where it had changed them, the link
-- only while no other page or supporter fundraiser holds it or was drafted to.
--
-- `first_published_at` is `created_at` for a page that has been published: no row says when, and
-- every gift came after it. an ended campaign's end is the sooner of its end date and its last
-- write, both of them past.
INSERT INTO `__new_page`("id", "type", "name", "slug", "form_id", "created_at", "updated_at", "campaign_type", "content", "published", "first_published_at", "follows_programs")
SELECT
	"id",
	"type",
	CASE WHEN "type" = 'campaign' THEN coalesce(json_extract(CASE WHEN "state" = 'never_published' THEN "draft" ELSE "published" END, '$.name'), "name") END,
	CASE
		WHEN "state" = 'never_published'
			AND json_extract("draft", '$.slug') IS NOT NULL
			AND NOT EXISTS (
				SELECT 1 FROM `page` other
				WHERE other.`id` <> `page`.`id`
					AND (other.`slug` = json_extract(`page`.`draft`, '$.slug')
						OR (other.`state` = 'never_published' AND json_extract(other.`draft`, '$.slug') = json_extract(`page`.`draft`, '$.slug')))
			)
			AND NOT EXISTS (SELECT 1 FROM `supporter_page` s WHERE s.`slug` = json_extract(`page`.`draft`, '$.slug'))
		THEN json_extract("draft", '$.slug')
		ELSE "slug"
	END,
	"form_id",
	"created_at",
	"updated_at",
	"campaign_type",
	CASE "state"
		WHEN 'never_published' THEN json_remove("draft", '$.settings', '$.name', '$.slug')
		WHEN 'ended' THEN json_set(
			json_remove("published", '$.settings', '$.name', '$.slug'),
			'$.endsAt', min(coalesce(json_extract("published", '$.endsAt'), "updated_at"), "updated_at"),
			'$.endsZone', coalesce(json_extract("published", '$.endsZone'), 'UTC')
		)
		ELSE json_remove("published", '$.settings', '$.name', '$.slug')
	END,
	"state" IN ('live', 'ended'),
	CASE WHEN "state" <> 'never_published' THEN "created_at" END,
	"type" = 'donation_page' AND json_type("published", '$.settings') IS NULL
FROM `page`;--> statement-breakpoint
-- the other table's guards read `page`, and a rename refuses a trigger naming a table that is gone.
DROP TRIGGER `supporter_page_slug_insert_guard`;--> statement-breakpoint
DROP TRIGGER `supporter_page_slug_update_guard`;--> statement-breakpoint
DROP TABLE `page`;--> statement-breakpoint
ALTER TABLE `__new_page` RENAME TO `page`;--> statement-breakpoint
CREATE UNIQUE INDEX `page_form_id_idx` ON `page` (`form_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `page_slug_idx` ON `page` (`slug`) WHERE "page"."slug" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `page_one_donation_page_idx` ON `page` (`type`) WHERE "page"."type" = 'donation_page';--> statement-breakpoint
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
