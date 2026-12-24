PRAGMA defer_foreign_keys=true;--> statement-breakpoint
CREATE TABLE `supporter_campaign_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`enabled` integer NOT NULL,
	CONSTRAINT "supporter_campaign_settings_id_check" CHECK("supporter_campaign_settings"."id" = 'default'),
	CONSTRAINT "supporter_campaign_settings_enabled_bool_check" CHECK("supporter_campaign_settings"."enabled" in (0, 1))
) STRICT;
--> statement-breakpoint
INSERT INTO `supporter_campaign_settings` ("id", "enabled")
SELECT "id", "supporter_fundraisers_enabled" FROM `org_profile`;--> statement-breakpoint
CREATE TABLE `__new_org_profile` (
	`id` text PRIMARY KEY NOT NULL,
	`legal_name` text NOT NULL,
	`tax_id` text,
	`address_line1` text,
	`address_line2` text,
	`city` text,
	`region` text,
	`postal_code` text,
	`country` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deductibility_statement` text,
	`mission` text,
	`vision` text,
	`brand_colour` text,
	`social_links` text DEFAULT '[]' NOT NULL,
	`logo_image_id` text,
	`banner_image_id` text,
	FOREIGN KEY (`logo_image_id`) REFERENCES `image`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`banner_image_id`) REFERENCES `image`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "org_profile_id_check" CHECK("__new_org_profile"."id" = 'default'),
	CONSTRAINT "org_profile_legal_name_not_blank_check" CHECK(trim("__new_org_profile"."legal_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_tax_id_not_blank_check" CHECK("__new_org_profile"."tax_id" is null or trim("__new_org_profile"."tax_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_address_line1_not_blank_check" CHECK("__new_org_profile"."address_line1" is null or trim("__new_org_profile"."address_line1", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_address_line2_not_blank_check" CHECK("__new_org_profile"."address_line2" is null or trim("__new_org_profile"."address_line2", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_city_not_blank_check" CHECK("__new_org_profile"."city" is null or trim("__new_org_profile"."city", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_region_not_blank_check" CHECK("__new_org_profile"."region" is null or trim("__new_org_profile"."region", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_postal_code_not_blank_check" CHECK("__new_org_profile"."postal_code" is null or trim("__new_org_profile"."postal_code", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_country_not_blank_check" CHECK("__new_org_profile"."country" is null or trim("__new_org_profile"."country", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_deductibility_statement_not_blank_check" CHECK("__new_org_profile"."deductibility_statement" is null or trim("__new_org_profile"."deductibility_statement", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_mission_not_blank_check" CHECK("__new_org_profile"."mission" is null or trim("__new_org_profile"."mission", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_vision_not_blank_check" CHECK("__new_org_profile"."vision" is null or trim("__new_org_profile"."vision", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_brand_colour_check" CHECK("__new_org_profile"."brand_colour" is null or "__new_org_profile"."brand_colour" glob '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
	CONSTRAINT "org_profile_social_links_array_check" CHECK(json_valid("__new_org_profile"."social_links") and json_type("__new_org_profile"."social_links") = 'array')
) STRICT;
--> statement-breakpoint
INSERT INTO `__new_org_profile`("id", "legal_name", "tax_id", "address_line1", "address_line2", "city", "region", "postal_code", "country", "created_at", "updated_at", "deductibility_statement", "mission", "vision", "brand_colour", "social_links", "logo_image_id", "banner_image_id") SELECT "id", "legal_name", "tax_id", "address_line1", "address_line2", "city", "region", "postal_code", "country", "created_at", "updated_at", "deductibility_statement", "mission", "vision", "brand_colour", "social_links", "logo_image_id", "banner_image_id" FROM `org_profile`;--> statement-breakpoint
DROP TABLE `org_profile`;--> statement-breakpoint
ALTER TABLE `__new_org_profile` RENAME TO `org_profile`;--> statement-breakpoint
CREATE TABLE `__fk_guard` (`orphans` integer NOT NULL, CONSTRAINT "foreign_keys_point_at_nothing" CHECK("orphans" = 0)) STRICT;--> statement-breakpoint
INSERT INTO `__fk_guard` (`orphans`) SELECT count(*) FROM pragma_foreign_key_check;--> statement-breakpoint
DROP TABLE `__fk_guard`;--> statement-breakpoint
PRAGMA defer_foreign_keys=false;
