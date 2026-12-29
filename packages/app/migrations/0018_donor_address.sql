CREATE TABLE `donor_address_setting` (
	`id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "donor_address_setting_id_check" CHECK("donor_address_setting"."id" = 'default'),
	CONSTRAINT "donor_address_setting_enabled_bool_check" CHECK("donor_address_setting"."enabled" in (0, 1))
) STRICT;
--> statement-breakpoint
ALTER TABLE `donation` ADD `donor_street` text;--> statement-breakpoint
ALTER TABLE `donation` ADD `donor_city` text;--> statement-breakpoint
ALTER TABLE `donation` ADD `donor_state` text;--> statement-breakpoint
ALTER TABLE `donation` ADD `donor_postal_code` text;--> statement-breakpoint
ALTER TABLE `donation` ADD `donor_country` text;--> statement-breakpoint
ALTER TABLE `pledge` ADD `donor_street` text;--> statement-breakpoint
ALTER TABLE `pledge` ADD `donor_city` text;--> statement-breakpoint
ALTER TABLE `pledge` ADD `donor_state` text;--> statement-breakpoint
ALTER TABLE `pledge` ADD `donor_postal_code` text;--> statement-breakpoint
ALTER TABLE `pledge` ADD `donor_country` text;