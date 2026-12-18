-- initial schema: 42 STRICT tables, FTS5 ticker_name, 4 slug-guard triggers,
-- idempotent chart-of-accounts seed (11 accounts), and default signing key seed.
--
-- every regular table uses STRICT (virtual table ticker_name is FTS5 and cannot be STRICT).
-- only auth_session.user_id and auth_account.user_id use ON DELETE CASCADE; all other FKs use ON DELETE no action.
-- auth_signing_key seeds its 256-bit fallback secret from sqlite's randomblob(32) PRNG; production servers require BETTER_AUTH_SECRET.
CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`is_deductible` integer DEFAULT false NOT NULL,
	`is_tax` integer DEFAULT false NOT NULL,
	`is_postable` integer DEFAULT true NOT NULL,
	`tax_rate_e8` integer,
	`parent_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`archived_at` integer,
	FOREIGN KEY (`parent_id`) REFERENCES `account`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "account_type_check" CHECK("account"."type" in ('asset', 'liability', 'net_assets', 'revenue', 'cost_of_sales', 'expense')),
	CONSTRAINT "account_is_deductible_bool_check" CHECK("account"."is_deductible" in (0, 1)),
	CONSTRAINT "account_is_tax_bool_check" CHECK("account"."is_tax" in (0, 1)),
	CONSTRAINT "account_is_postable_bool_check" CHECK("account"."is_postable" in (0, 1)),
	CONSTRAINT "account_tax_rate_e8_check" CHECK("account"."tax_rate_e8" is null or ("account"."tax_rate_e8" >= 0 and "account"."tax_rate_e8" <= 100000000)),
	CONSTRAINT "account_parent_not_self_check" CHECK("account"."parent_id" is null or "account"."parent_id" <> "account"."id")
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `account_code_idx` ON `account` (`code`);--> statement-breakpoint
CREATE INDEX `account_parent_id_idx` ON `account` (`parent_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `account_id_postable_idx` ON `account` (`id`,`is_postable`);--> statement-breakpoint
CREATE TABLE `api_key` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`key_hash` text NOT NULL,
	`prefix` text NOT NULL,
	`last_four` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	`revoked_at` integer,
	`archived_at` integer,
	CONSTRAINT "api_key_name_not_blank_check" CHECK(trim("api_key"."name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "api_key_kind_check" CHECK("api_key"."kind" in ('api', 'zapier')),
	CONSTRAINT "api_key_key_hash_check" CHECK(length("api_key"."key_hash") = 64 and "api_key"."key_hash" not glob '*[^0-9a-f]*'),
	CONSTRAINT "api_key_prefix_check" CHECK(length("api_key"."prefix") = 8 and (
				("api_key"."kind" = 'api' and "api_key"."prefix" glob 'bgk_*' and substr("api_key"."prefix", 5) not glob '*[^0-9A-Za-z]*')
				or ("api_key"."kind" = 'zapier' and "api_key"."prefix" glob 'bgz_*' and substr("api_key"."prefix", 5) not glob '*[^A-Za-z0-9_-]*')
			)),
	CONSTRAINT "api_key_last_four_check" CHECK(length("api_key"."last_four") = 4 and (
				("api_key"."kind" = 'api' and "api_key"."last_four" not glob '*[^0-9A-Za-z]*')
				or ("api_key"."kind" = 'zapier' and "api_key"."last_four" not glob '*[^A-Za-z0-9_-]*')
			)),
	CONSTRAINT "api_key_archived_revoked_check" CHECK("api_key"."archived_at" is null or "api_key"."revoked_at" is not null)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `api_key_key_hash_idx` ON `api_key` (`key_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `api_key_one_zapier_idx` ON `api_key` (`kind`) WHERE "api_key"."kind" = 'zapier' and "api_key"."revoked_at" is null;--> statement-breakpoint
CREATE TABLE `connector_code` (
	`id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`allowed_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	CONSTRAINT "connector_code_code_hash_check" CHECK(length("connector_code"."code_hash") = 64 and "connector_code"."code_hash" not glob '*[^0-9a-f]*'),
	CONSTRAINT "connector_code_allowed_by_not_blank_check" CHECK(trim("connector_code"."allowed_by", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `connector_code_code_hash_idx` ON `connector_code` (`code_hash`);--> statement-breakpoint
CREATE TABLE `connector_key` (
	`id` text PRIMARY KEY NOT NULL,
	`key_hash` text NOT NULL,
	`prefix` text NOT NULL,
	`last_four` text NOT NULL,
	`allowed_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	`revoked_at` integer,
	`revoked_by` text,
	CONSTRAINT "connector_key_key_hash_check" CHECK(length("connector_key"."key_hash") = 64 and "connector_key"."key_hash" not glob '*[^0-9a-f]*'),
	CONSTRAINT "connector_key_prefix_check" CHECK("connector_key"."prefix" glob 'bgc_*' and length("connector_key"."prefix") = 8),
	CONSTRAINT "connector_key_last_four_check" CHECK(length("connector_key"."last_four") = 4),
	CONSTRAINT "connector_key_allowed_by_not_blank_check" CHECK(trim("connector_key"."allowed_by", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "connector_key_revoked_by_check" CHECK(("connector_key"."revoked_at" is null and "connector_key"."revoked_by" is null) or ("connector_key"."revoked_at" is not null and "connector_key"."revoked_by" in ('dashboard', 'connector')))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `connector_key_key_hash_idx` ON `connector_key` (`key_hash`);--> statement-breakpoint
CREATE TABLE `contact` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`display_name` text NOT NULL,
	`first_name` text,
	`last_name` text,
	`legal_name` text,
	`primary_email` text,
	`primary_phone` text,
	`attributes` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`archived_at` integer,
	`consented_to_contact` integer,
	CONSTRAINT "contact_kind_check" CHECK("contact"."kind" in ('individual', 'organization', 'household')),
	CONSTRAINT "contact_display_name_not_blank_check" CHECK(trim("contact"."display_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "contact_attributes_object_check" CHECK(json_valid("contact"."attributes") and json_type("contact"."attributes") = 'object'),
	CONSTRAINT "contact_consented_to_contact_bool_check" CHECK("contact"."consented_to_contact" in (0, 1))
) STRICT;
--> statement-breakpoint
CREATE INDEX `contact_primary_email_lower_idx` ON `contact` (lower("primary_email"));--> statement-breakpoint
CREATE INDEX `contact_last_name_idx` ON `contact` (`last_name`);--> statement-breakpoint
CREATE INDEX `contact_unarchived_created_at_idx` ON `contact` (`created_at`,`id`) WHERE "contact"."archived_at" is null;--> statement-breakpoint
CREATE INDEX `contact_unarchived_updated_at_idx` ON `contact` (`updated_at`,`id`) WHERE "contact"."archived_at" is null;--> statement-breakpoint
CREATE TABLE `dispute` (
	`payment_id` text PRIMARY KEY NOT NULL,
	`outcome` text,
	`respond_by` integer,
	`reason` text,
	`closed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "dispute_outcome_check" CHECK("dispute"."outcome" is null or "dispute"."outcome" in ('won', 'lost', 'refunded')),
	CONSTRAINT "dispute_closed_with_outcome_check" CHECK(("dispute"."outcome" is null) = ("dispute"."closed_at" is null)),
	CONSTRAINT "dispute_reason_not_blank_check" CHECK("dispute"."reason" is null or trim("dispute"."reason", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
--> statement-breakpoint
CREATE INDEX `dispute_updated_at_idx` ON `dispute` (`updated_at`,`payment_id`);--> statement-breakpoint
CREATE TABLE `donation` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`total_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`fee_minor` integer DEFAULT 0 NOT NULL,
	`tax_minor` integer DEFAULT 0 NOT NULL,
	`non_deductible_minor` integer DEFAULT 0 NOT NULL,
	`received_at` integer NOT NULL,
	`source` text,
	`form_id` text,
	`origin` text,
	`receipt_sent_at` integer,
	`thankyou_sent_at` integer,
	`created_at` integer NOT NULL,
	`note` text,
	`recurring_id` text,
	`tribute_kind` text,
	`tribute_honoree` text,
	`tribute_notify_name` text,
	`tribute_notify_email` text,
	`tribute_notified_at` integer,
	`program_id` text,
	`note_public` integer DEFAULT false NOT NULL,
	`note_anonymous` integer DEFAULT false NOT NULL,
	`note_hidden_at` integer,
	`note_shown_name` text,
	`supporter_page_id` text,
	FOREIGN KEY (`contact_id`) REFERENCES `contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`form_id`) REFERENCES `form`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recurring_id`) REFERENCES `recurring_plan`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supporter_page_id`) REFERENCES `supporter_page`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "donation_currency_check" CHECK(length("donation"."currency") = 3 and "donation"."currency" = upper("donation"."currency") and "donation"."currency" glob '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "donation_note_public_bool_check" CHECK("donation"."note_public" in (0, 1)),
	CONSTRAINT "donation_note_anonymous_bool_check" CHECK("donation"."note_anonymous" in (0, 1)),
	CONSTRAINT "donation_note_anonymous_public_check" CHECK("donation"."note_anonymous" = 0 or "donation"."note_public" = 1),
	CONSTRAINT "donation_note_hidden_public_check" CHECK("donation"."note_hidden_at" is null or "donation"."note_public" = 1),
	CONSTRAINT "donation_note_shown_name_not_blank_check" CHECK("donation"."note_shown_name" is null or trim("donation"."note_shown_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "donation_note_shown_name_public_check" CHECK(("donation"."note_public" = 1) = ("donation"."note_shown_name" is not null)),
	CONSTRAINT "donation_note_shown_name_anonymous_check" CHECK("donation"."note_anonymous" = 0 or "donation"."note_shown_name" = 'Anonymous'),
	CONSTRAINT "donation_total_minor_positive_check" CHECK("donation"."total_minor" > 0),
	CONSTRAINT "donation_fee_minor_check" CHECK("donation"."fee_minor" >= 0),
	CONSTRAINT "donation_tax_minor_check" CHECK("donation"."tax_minor" >= 0),
	CONSTRAINT "donation_non_deductible_minor_check" CHECK("donation"."non_deductible_minor" >= 0),
	CONSTRAINT "donation_source_not_blank_check" CHECK("donation"."source" is null or trim("donation"."source", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "donation_origin_not_blank_check" CHECK("donation"."origin" is null or trim("donation"."origin", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
--> statement-breakpoint
CREATE INDEX `donation_contact_id_idx` ON `donation` (`contact_id`);--> statement-breakpoint
CREATE INDEX `donation_form_id_idx` ON `donation` (`form_id`);--> statement-breakpoint
CREATE INDEX `donation_recurring_id_idx` ON `donation` (`recurring_id`);--> statement-breakpoint
CREATE INDEX `donation_program_id_idx` ON `donation` (`program_id`);--> statement-breakpoint
CREATE INDEX `donation_supporter_page_id_idx` ON `donation` (`supporter_page_id`);--> statement-breakpoint
CREATE INDEX `donation_received_at_idx` ON `donation` (`received_at`);--> statement-breakpoint
CREATE INDEX `donation_note_public_received_at_idx` ON `donation` (`received_at`,`id`) WHERE "donation"."note_public" = 1;--> statement-breakpoint
CREATE TABLE `entry_group` (
	`id` text PRIMARY KEY NOT NULL,
	`source_type` text NOT NULL,
	`source_id` text NOT NULL,
	`currency` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`memo` text,
	CONSTRAINT "entry_group_source_type_check" CHECK("entry_group"."source_type" in ('payment', 'donation', 'refund', 'fee', 'adjustment')),
	CONSTRAINT "entry_group_currency_check" CHECK(length("entry_group"."currency") = 3 and "entry_group"."currency" = upper("entry_group"."currency") and "entry_group"."currency" glob '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "entry_group_source_id_not_empty_check" CHECK(length("entry_group"."source_id") > 0)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `entry_group_source_idx` ON `entry_group` (`source_type`,`source_id`);--> statement-breakpoint
CREATE INDEX `entry_group_occurred_at_idx` ON `entry_group` (`occurred_at`);--> statement-breakpoint
CREATE INDEX `entry_group_created_at_idx` ON `entry_group` (`created_at`,`source_id`);--> statement-breakpoint
CREATE TABLE `form` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`revenue_account_id` text NOT NULL,
	`suggested_amounts` text DEFAULT '[]' NOT NULL,
	`min_minor` integer,
	`max_minor` integer,
	`currency` text NOT NULL,
	`allowed_origins` text DEFAULT '[]' NOT NULL,
	`copy` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`archived_at` integer,
	`revenue_account_is_postable` integer DEFAULT 1 NOT NULL,
	`program_mode` text DEFAULT 'none' NOT NULL,
	`program_id` text,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`revenue_account_id`,`revenue_account_is_postable`) REFERENCES `account`(`id`,`is_postable`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "form_revenue_account_postable_check" CHECK("form"."revenue_account_is_postable" = 1),
	CONSTRAINT "form_status_check" CHECK("form"."status" in ('draft', 'live', 'archived')),
	CONSTRAINT "form_name_not_blank_check" CHECK(trim("form"."name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "form_currency_check" CHECK(length("form"."currency") = 3 and "form"."currency" = upper("form"."currency") and "form"."currency" glob '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "form_id_not_blank_check" CHECK(trim("form"."id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "form_id_length_check" CHECK(length("form"."id") >= 12),
	CONSTRAINT "form_min_minor_check" CHECK("form"."min_minor" is null or "form"."min_minor" >= 0),
	CONSTRAINT "form_max_minor_check" CHECK("form"."max_minor" is null or "form"."max_minor" >= 0),
	CONSTRAINT "form_min_max_minor_check" CHECK("form"."min_minor" is null or "form"."max_minor" is null or "form"."min_minor" <= "form"."max_minor"),
	CONSTRAINT "form_suggested_amounts_array_check" CHECK(json_valid("form"."suggested_amounts") and json_type("form"."suggested_amounts") = 'array'),
	CONSTRAINT "form_allowed_origins_array_check" CHECK(json_valid("form"."allowed_origins") and json_type("form"."allowed_origins") = 'array'),
	CONSTRAINT "form_copy_object_check" CHECK(json_valid("form"."copy") and json_type("form"."copy") = 'object'),
	CONSTRAINT "form_program_mode_check" CHECK("form"."program_mode" in ('none', 'pinned', 'choice')),
	CONSTRAINT "form_program_pinned_check" CHECK(("form"."program_id" is not null) = ("form"."program_mode" = 'pinned'))
) STRICT;
--> statement-breakpoint
CREATE TABLE `gift_match` (
	`id` text PRIMARY KEY NOT NULL,
	`donation_id` text NOT NULL,
	`token` text NOT NULL,
	`employer` text,
	`pack_sent_at` integer,
	`pack_failed_at` integer,
	`reminder_due_at` integer,
	`reminded_at` integer,
	`filed_at` integer,
	`filed_by` text,
	`matched_at` integer,
	`matched_by` text,
	`voided_at` integer,
	`voided_by` text,
	`void_reason` text,
	`created_at` integer NOT NULL,
	`pack_tries` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`donation_id`) REFERENCES `donation`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "gift_match_token_check" CHECK(length("gift_match"."token") = 32 and "gift_match"."token" not glob '*[^0123456789abcdefghjkmnpqrstvwxyz]*'),
	CONSTRAINT "gift_match_employer_not_blank_check" CHECK("gift_match"."employer" is null or trim("gift_match"."employer", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "gift_match_employer_length_check" CHECK(length("gift_match"."employer") <= 200),
	CONSTRAINT "gift_match_filed_by_check" CHECK(("gift_match"."filed_at" is null) = ("gift_match"."filed_by" is null)),
	CONSTRAINT "gift_match_filed_by_not_blank_check" CHECK("gift_match"."filed_by" is null or trim("gift_match"."filed_by", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "gift_match_matched_by_check" CHECK(("gift_match"."matched_at" is null) = ("gift_match"."matched_by" is null)),
	CONSTRAINT "gift_match_matched_by_not_blank_check" CHECK("gift_match"."matched_by" is null or trim("gift_match"."matched_by", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "gift_match_voided_by_check" CHECK(("gift_match"."voided_at" is null) = ("gift_match"."voided_by" is null)),
	CONSTRAINT "gift_match_voided_by_not_blank_check" CHECK("gift_match"."voided_by" is null or trim("gift_match"."voided_by", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "gift_match_void_reason_check" CHECK(("gift_match"."voided_at" is null) = ("gift_match"."void_reason" is null)),
	CONSTRAINT "gift_match_void_reason_not_blank_check" CHECK("gift_match"."void_reason" is null or trim("gift_match"."void_reason", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "gift_match_pack_tries_check" CHECK("gift_match"."pack_tries" >= 0)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `gift_match_donation_id_idx` ON `gift_match` (`donation_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `gift_match_token_idx` ON `gift_match` (`token`);--> statement-breakpoint
CREATE INDEX `gift_match_reminder_due_idx` ON `gift_match` (`reminder_due_at`) WHERE "gift_match"."reminder_due_at" is not null and "gift_match"."reminded_at" is null and "gift_match"."filed_at" is null and "gift_match"."matched_at" is null and "gift_match"."voided_at" is null;--> statement-breakpoint
CREATE TABLE `image` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`content_type` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`byte_size` integer NOT NULL,
	`alt` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "image_kind_check" CHECK("image"."kind" in ('photo')),
	CONSTRAINT "image_content_type_check" CHECK("image"."content_type" in ('image/webp', 'image/jpeg', 'image/png')),
	CONSTRAINT "image_size_check" CHECK("image"."width" > 0 and "image"."height" > 0 and "image"."byte_size" > 0),
	CONSTRAINT "image_alt_check" CHECK("image"."alt" is null or trim("image"."alt", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
--> statement-breakpoint
CREATE TABLE `image_bytes` (
	`image_id` text PRIMARY KEY NOT NULL,
	`bytes` blob NOT NULL,
	FOREIGN KEY (`image_id`) REFERENCES `image`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "image_bytes_length_check" CHECK(length("image_bytes"."bytes") between 1 and 1900000)
) STRICT;
--> statement-breakpoint
CREATE TABLE `job_doorbell` (
	`job_group` text PRIMARY KEY NOT NULL,
	`rings_at` integer NOT NULL
) STRICT;
--> statement-breakpoint
CREATE TABLE `ledger_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`entry_group_id` text NOT NULL,
	`account_id` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`account_is_postable` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`entry_group_id`) REFERENCES `entry_group`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`account_id`,`account_is_postable`) REFERENCES `account`(`id`,`is_postable`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ledger_entry_amount_minor_not_zero_check" CHECK("ledger_entry"."amount_minor" <> 0),
	CONSTRAINT "ledger_entry_account_postable_check" CHECK("ledger_entry"."account_is_postable" = 1)
) STRICT;
--> statement-breakpoint
CREATE INDEX `ledger_entry_entry_group_id_idx` ON `ledger_entry` (`entry_group_id`);--> statement-breakpoint
CREATE INDEX `ledger_entry_account_id_idx` ON `ledger_entry` (`account_id`);--> statement-breakpoint
CREATE TABLE `line_item` (
	`id` text PRIMARY KEY NOT NULL,
	`donation_id` text NOT NULL,
	`label` text NOT NULL,
	`quantity` integer DEFAULT 1 NOT NULL,
	`unit_price_minor` integer NOT NULL,
	`line_total_minor` integer NOT NULL,
	`tax_minor` integer DEFAULT 0 NOT NULL,
	`revenue_account_id` text NOT NULL,
	`revenue_account_is_postable` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`donation_id`) REFERENCES `donation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`revenue_account_id`,`revenue_account_is_postable`) REFERENCES `account`(`id`,`is_postable`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "line_item_revenue_account_postable_check" CHECK("line_item"."revenue_account_is_postable" = 1),
	CONSTRAINT "line_item_quantity_check" CHECK("line_item"."quantity" > 0),
	CONSTRAINT "line_item_unit_price_minor_check" CHECK("line_item"."unit_price_minor" >= 0),
	CONSTRAINT "line_item_line_total_minor_check" CHECK("line_item"."line_total_minor" >= 0),
	CONSTRAINT "line_item_tax_minor_check" CHECK("line_item"."tax_minor" >= 0),
	CONSTRAINT "line_item_label_not_blank_check" CHECK(trim("line_item"."label", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
--> statement-breakpoint
CREATE INDEX `line_item_donation_id_idx` ON `line_item` (`donation_id`);--> statement-breakpoint
CREATE TABLE `org_profile` (
	`id` text PRIMARY KEY NOT NULL,
	`legal_name` text NOT NULL,
	`tax_id` text,
	`address_line1` text,
	`address_line2` text,
	`city` text,
	`region` text,
	`postal_code` text,
	`country` text,
	`notification_email` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deductibility_statement` text,
	`mission` text,
	`vision` text,
	`brand_colour` text,
	`social_links` text DEFAULT '[]' NOT NULL,
	`logo_image_id` text,
	`banner_image_id` text,
	`supporter_fundraisers_enabled` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`logo_image_id`) REFERENCES `image`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`banner_image_id`) REFERENCES `image`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "org_profile_id_check" CHECK("org_profile"."id" = 'default'),
	CONSTRAINT "org_profile_legal_name_not_blank_check" CHECK(trim("org_profile"."legal_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_tax_id_not_blank_check" CHECK("org_profile"."tax_id" is null or trim("org_profile"."tax_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_address_line1_not_blank_check" CHECK("org_profile"."address_line1" is null or trim("org_profile"."address_line1", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_address_line2_not_blank_check" CHECK("org_profile"."address_line2" is null or trim("org_profile"."address_line2", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_city_not_blank_check" CHECK("org_profile"."city" is null or trim("org_profile"."city", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_region_not_blank_check" CHECK("org_profile"."region" is null or trim("org_profile"."region", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_postal_code_not_blank_check" CHECK("org_profile"."postal_code" is null or trim("org_profile"."postal_code", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_country_not_blank_check" CHECK("org_profile"."country" is null or trim("org_profile"."country", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_notification_email_not_blank_check" CHECK("org_profile"."notification_email" is null or trim("org_profile"."notification_email", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_deductibility_statement_not_blank_check" CHECK("org_profile"."deductibility_statement" is null or trim("org_profile"."deductibility_statement", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_mission_not_blank_check" CHECK("org_profile"."mission" is null or trim("org_profile"."mission", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_vision_not_blank_check" CHECK("org_profile"."vision" is null or trim("org_profile"."vision", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "org_profile_brand_colour_check" CHECK("org_profile"."brand_colour" is null or "org_profile"."brand_colour" glob '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
	CONSTRAINT "org_profile_social_links_array_check" CHECK(json_valid("org_profile"."social_links") and json_type("org_profile"."social_links") = 'array'),
	CONSTRAINT "org_profile_supporter_fundraisers_enabled_bool_check" CHECK("org_profile"."supporter_fundraisers_enabled" in (0, 1))
) STRICT;
--> statement-breakpoint
CREATE TABLE `page` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`name` text,
	`slug` text,
	`state` text NOT NULL,
	`form_id` text NOT NULL,
	`draft` text NOT NULL,
	`published` text,
	`last_published` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`campaign_type` text,
	FOREIGN KEY (`form_id`) REFERENCES `form`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "page_type_check" CHECK("page"."type" in ('donation_page', 'campaign')),
	CONSTRAINT "page_state_check" CHECK("page"."state" in ('never_published', 'live', 'unpublished', 'ended')),
	CONSTRAINT "page_donation_page_live_check" CHECK("page"."type" <> 'donation_page' or "page"."state" = 'live'),
	CONSTRAINT "page_name_check" CHECK(("page"."type" <> 'donation_page' or "page"."name" is null) and ("page"."type" <> 'campaign' or ("page"."name" is not null and trim("page"."name", char(32, 9, 10, 11, 12, 13, 160)) <> ''))),
	CONSTRAINT "page_slug_check" CHECK(("page"."type" <> 'donation_page' or "page"."slug" is null) and ("page"."type" <> 'campaign' or "page"."slug" is not null or "page"."state" = 'ended')),
	CONSTRAINT "page_published_check" CHECK(("page"."published" is null) = ("page"."state" = 'never_published')),
	CONSTRAINT "page_last_published_check" CHECK("page"."last_published" is null or "page"."published" is not null),
	CONSTRAINT "page_draft_object_check" CHECK(json_valid("page"."draft") and json_type("page"."draft") = 'object'),
	CONSTRAINT "page_published_object_check" CHECK("page"."published" is null or (json_valid("page"."published") and json_type("page"."published") = 'object')),
	CONSTRAINT "page_last_published_object_check" CHECK("page"."last_published" is null or (json_valid("page"."last_published") and json_type("page"."last_published") = 'object')),
	CONSTRAINT "page_campaign_only_settings_check" CHECK("page"."type" <> 'donation_page' or (json_extract("page"."draft", '$.goalMinor') is null and json_extract("page"."draft", '$.endsAt') is null and json_extract("page"."published", '$.goalMinor') is null and json_extract("page"."published", '$.endsAt') is null and json_extract("page"."last_published", '$.goalMinor') is null and json_extract("page"."last_published", '$.endsAt') is null)),
	CONSTRAINT "page_campaign_type_check" CHECK("page"."campaign_type" is null or ("page"."type" = 'campaign' and "page"."campaign_type" in ('year_end', 'emergency', 'building', 'event', 'tribute', 'monthly', 'program', 'other')))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `page_form_id_idx` ON `page` (`form_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `page_slug_idx` ON `page` (`slug`) WHERE "page"."slug" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `page_one_donation_page_idx` ON `page` (`type`) WHERE "page"."type" = 'donation_page';--> statement-breakpoint
CREATE TABLE `payment` (
	`id` text PRIMARY KEY NOT NULL,
	`donation_id` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`direction` text NOT NULL,
	`method` text NOT NULL,
	`status` text NOT NULL,
	`provider` text,
	`provider_txn_id` text,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`coin` text,
	`coin_network` text,
	`coin_amount` text,
	`valid_until` integer,
	`parent_payment_id` text,
	`provider_reference` text,
	`notice_owed_since` integer,
	`notice_maybe_sent_at` integer,
	`last_tried_at` integer,
	FOREIGN KEY (`donation_id`) REFERENCES `donation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`parent_payment_id`) REFERENCES `payment`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "payment_direction_check" CHECK("payment"."direction" in ('inbound', 'refund')),
	CONSTRAINT "payment_method_check" CHECK("payment"."method" in ('cash', 'check', 'card', 'ach', 'paypal', 'venmo', 'daf', 'crypto', 'stock', 'ira_qcd')),
	CONSTRAINT "payment_status_check" CHECK("payment"."status" in ('pending', 'succeeded', 'failed', 'cancelled')),
	CONSTRAINT "payment_provider_check" CHECK("payment"."provider" is null or "payment"."provider" in ('stripe', 'paypal', 'chariot', 'nowpayments', 'manual')),
	CONSTRAINT "payment_currency_check" CHECK(length("payment"."currency") = 3 and "payment"."currency" = upper("payment"."currency") and "payment"."currency" glob '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "payment_provider_txn_id_not_blank_check" CHECK("payment"."provider_txn_id" is null or trim("payment"."provider_txn_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "payment_processor_needs_txn_id_check" CHECK("payment"."provider" in ('manual') or "payment"."provider_txn_id" is not null),
	CONSTRAINT "payment_txn_id_needs_provider_check" CHECK("payment"."provider_txn_id" is null or "payment"."provider" is not null),
	CONSTRAINT "payment_amount_minor_positive_check" CHECK("payment"."amount_minor" > 0),
	CONSTRAINT "payment_provider_reference_not_blank_check" CHECK("payment"."provider_reference" is null or trim("payment"."provider_reference", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "payment_provider_reference_needs_provider_check" CHECK("payment"."provider_reference" is null or "payment"."provider" is not null),
	CONSTRAINT "payment_coin_not_blank_check" CHECK("payment"."coin" is null or trim("payment"."coin", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "payment_coin_lowercase_check" CHECK("payment"."coin" is null or "payment"."coin" = lower("payment"."coin")),
	CONSTRAINT "payment_coin_network_not_blank_check" CHECK("payment"."coin_network" is null or trim("payment"."coin_network", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "payment_coin_needs_crypto_check" CHECK("payment"."coin" is null or "payment"."method" = 'crypto'),
	CONSTRAINT "payment_coin_facts_need_coin_check" CHECK(("payment"."coin_amount" is null and "payment"."coin_network" is null) or "payment"."coin" is not null),
	CONSTRAINT "payment_coin_amount_canonical_check" CHECK("payment"."coin_amount" is null or ("payment"."coin_amount" <> '' and "payment"."coin_amount" <> '0' and "payment"."coin_amount" not glob '*[^0-9.]*' and length("payment"."coin_amount") - length(replace("payment"."coin_amount", '.', '')) <= 1 and "payment"."coin_amount" not glob '.*' and "payment"."coin_amount" not glob '*.' and "payment"."coin_amount" not glob '0[0-9]*' and "payment"."coin_amount" not glob '*.*0'))
) STRICT;
--> statement-breakpoint
CREATE INDEX `payment_donation_id_idx` ON `payment` (`donation_id`);--> statement-breakpoint
CREATE INDEX `payment_parent_payment_id_idx` ON `payment` (`parent_payment_id`);--> statement-breakpoint
CREATE INDEX `payment_pending_crypto_provider_created_at_idx` ON `payment` (`provider`,`created_at`) WHERE "payment"."method" = 'crypto' and "payment"."status" = 'pending';--> statement-breakpoint
CREATE INDEX `payment_settled_gift_occurred_at_idx` ON `payment` (`occurred_at`,`id`) WHERE "payment"."status" = 'succeeded' and "payment"."direction" = 'inbound';--> statement-breakpoint
CREATE INDEX `payment_settled_gift_created_at_idx` ON `payment` (`created_at`,`id`) WHERE "payment"."status" = 'succeeded' and "payment"."direction" = 'inbound';--> statement-breakpoint
CREATE INDEX `payment_refund_created_at_idx` ON `payment` (`created_at`,`parent_payment_id`) WHERE "payment"."direction" = 'refund';--> statement-breakpoint
CREATE UNIQUE INDEX `payment_provider_txn_idx` ON `payment` (`provider`,`provider_txn_id`);--> statement-breakpoint
CREATE TABLE `photo_link` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`page_id` text NOT NULL,
	`slot` text,
	`connector_key_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	FOREIGN KEY (`page_id`) REFERENCES `page`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`connector_key_id`) REFERENCES `connector_key`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "photo_link_token_hash_check" CHECK(length("photo_link"."token_hash") = 64 and "photo_link"."token_hash" not glob '*[^0-9a-f]*')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `photo_link_token_hash_idx` ON `photo_link` (`token_hash`);--> statement-breakpoint
CREATE INDEX `photo_link_page_id_idx` ON `photo_link` (`page_id`);--> statement-breakpoint
CREATE INDEX `photo_link_connector_key_id_idx` ON `photo_link` (`connector_key_id`);--> statement-breakpoint
CREATE TABLE `pledge` (
	`id` text PRIMARY KEY NOT NULL,
	`method` text NOT NULL,
	`contact_id` text NOT NULL,
	`currency` text NOT NULL,
	`reference` text NOT NULL,
	`ticker` text,
	`shares_millionths` integer,
	`custodian` text,
	`amount_minor` integer,
	`told_at` integer,
	`donation_id` text,
	`form_id` text NOT NULL,
	`origin` text,
	`program_id` text,
	`supporter_page_id` text,
	`note` text,
	`note_public` integer DEFAULT false NOT NULL,
	`note_anonymous` integer DEFAULT false NOT NULL,
	`note_shown_name` text,
	`tribute_kind` text,
	`tribute_honoree` text,
	`tribute_notify_name` text,
	`tribute_notify_email` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`donation_id`) REFERENCES `donation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`form_id`) REFERENCES `form`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supporter_page_id`) REFERENCES `supporter_page`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "pledge_method_check" CHECK("pledge"."method" in ('stock', 'ira_qcd')),
	CONSTRAINT "pledge_currency_check" CHECK(length("pledge"."currency") = 3 and "pledge"."currency" = upper("pledge"."currency") and "pledge"."currency" glob '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "pledge_reference_not_blank_check" CHECK(trim("pledge"."reference", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "pledge_reference_uppercase_check" CHECK("pledge"."reference" = upper("pledge"."reference")),
	CONSTRAINT "pledge_ticker_not_blank_check" CHECK("pledge"."ticker" is null or trim("pledge"."ticker", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "pledge_ticker_uppercase_check" CHECK("pledge"."ticker" = upper("pledge"."ticker")),
	CONSTRAINT "pledge_custodian_not_blank_check" CHECK("pledge"."custodian" is null or trim("pledge"."custodian", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "pledge_shares_millionths_positive_check" CHECK("pledge"."shares_millionths" > 0),
	CONSTRAINT "pledge_amount_minor_positive_check" CHECK("pledge"."amount_minor" > 0),
	CONSTRAINT "pledge_stock_check" CHECK(("pledge"."method" = 'stock') = ("pledge"."ticker" is not null and "pledge"."shares_millionths" is not null)),
	CONSTRAINT "pledge_stock_has_no_amount_check" CHECK("pledge"."method" <> 'stock' or ("pledge"."amount_minor" is null and "pledge"."custodian" is null)),
	CONSTRAINT "pledge_ira_qcd_check" CHECK(("pledge"."method" = 'ira_qcd') = ("pledge"."custodian" is not null and "pledge"."amount_minor" is not null)),
	CONSTRAINT "pledge_ira_qcd_has_no_shares_check" CHECK("pledge"."method" <> 'ira_qcd' or ("pledge"."ticker" is null and "pledge"."shares_millionths" is null)),
	CONSTRAINT "pledge_origin_not_blank_check" CHECK("pledge"."origin" is null or trim("pledge"."origin", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "pledge_note_not_blank_check" CHECK("pledge"."note" is null or trim("pledge"."note", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "pledge_note_public_bool_check" CHECK("pledge"."note_public" in (0, 1)),
	CONSTRAINT "pledge_note_anonymous_bool_check" CHECK("pledge"."note_anonymous" in (0, 1)),
	CONSTRAINT "pledge_note_anonymous_public_check" CHECK("pledge"."note_anonymous" = 0 or "pledge"."note_public" = 1),
	CONSTRAINT "pledge_note_shown_name_not_blank_check" CHECK("pledge"."note_shown_name" is null or trim("pledge"."note_shown_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "pledge_note_shown_name_public_check" CHECK(("pledge"."note_public" = 1) = ("pledge"."note_shown_name" is not null)),
	CONSTRAINT "pledge_note_shown_name_anonymous_check" CHECK("pledge"."note_anonymous" = 0 or "pledge"."note_shown_name" = 'Anonymous'),
	CONSTRAINT "pledge_tribute_check" CHECK(("pledge"."tribute_kind" is null) = ("pledge"."tribute_honoree" is null)),
	CONSTRAINT "pledge_tribute_notify_check" CHECK(("pledge"."tribute_notify_name" is null) = ("pledge"."tribute_notify_email" is null) and ("pledge"."tribute_notify_name" is null or "pledge"."tribute_kind" is not null))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `pledge_reference_idx` ON `pledge` (`reference`);--> statement-breakpoint
CREATE UNIQUE INDEX `pledge_donation_id_idx` ON `pledge` (`donation_id`);--> statement-breakpoint
CREATE TABLE `pledge_rail` (
	`id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`brokerage_name` text,
	`dtc_number` text,
	`account_number` text,
	`account_name` text,
	`payee_name` text,
	`mailing_address` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "pledge_rail_id_check" CHECK("pledge_rail"."id" in ('stock', 'ira_qcd')),
	CONSTRAINT "pledge_rail_enabled_bool_check" CHECK("pledge_rail"."enabled" in (0, 1)),
	CONSTRAINT "pledge_rail_brokerage_name_not_blank_check" CHECK("pledge_rail"."brokerage_name" is null or trim("pledge_rail"."brokerage_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "pledge_rail_dtc_number_not_blank_check" CHECK("pledge_rail"."dtc_number" is null or trim("pledge_rail"."dtc_number", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "pledge_rail_account_number_not_blank_check" CHECK("pledge_rail"."account_number" is null or trim("pledge_rail"."account_number", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "pledge_rail_account_name_not_blank_check" CHECK("pledge_rail"."account_name" is null or trim("pledge_rail"."account_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "pledge_rail_payee_name_not_blank_check" CHECK("pledge_rail"."payee_name" is null or trim("pledge_rail"."payee_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "pledge_rail_mailing_address_not_blank_check" CHECK("pledge_rail"."mailing_address" is null or trim("pledge_rail"."mailing_address", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "pledge_rail_stock_details_check" CHECK("pledge_rail"."id" = 'stock' or ("pledge_rail"."brokerage_name" is null and "pledge_rail"."dtc_number" is null and "pledge_rail"."account_number" is null and "pledge_rail"."account_name" is null)),
	CONSTRAINT "pledge_rail_ira_qcd_details_check" CHECK("pledge_rail"."id" = 'ira_qcd' or ("pledge_rail"."payee_name" is null and "pledge_rail"."mailing_address" is null)),
	CONSTRAINT "pledge_rail_enabled_complete_check" CHECK("pledge_rail"."enabled" = 0 or ("pledge_rail"."id" = 'stock' and "pledge_rail"."brokerage_name" is not null and "pledge_rail"."dtc_number" is not null and "pledge_rail"."account_number" is not null and "pledge_rail"."account_name" is not null) or ("pledge_rail"."id" = 'ira_qcd' and "pledge_rail"."payee_name" is not null and "pledge_rail"."mailing_address" is not null))
) STRICT;
--> statement-breakpoint
CREATE TABLE `program` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`archived_at` integer,
	`image_id` text,
	FOREIGN KEY (`image_id`) REFERENCES `image`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "program_status_check" CHECK("program"."status" in ('active', 'archived')),
	CONSTRAINT "program_name_not_blank_check" CHECK(trim("program"."name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "program_description_not_blank_check" CHECK("program"."description" is null or trim("program"."description", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `program_name_idx` ON `program` ("name" collate nocase);--> statement-breakpoint
CREATE TABLE `quickbooks_connection` (
	`id` text PRIMARY KEY NOT NULL,
	`realm_id` text NOT NULL,
	`company_name` text,
	`access_token` text NOT NULL,
	`access_token_expires_at` integer NOT NULL,
	`refresh_token` text NOT NULL,
	`refresh_token_expires_at` integer,
	`income_account_id` text,
	`income_account_name` text,
	`fee_account_id` text,
	`fee_account_name` text,
	`start_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`stripe_balance_account_id` text,
	`stripe_balance_account_name` text,
	`paypal_balance_account_id` text,
	`paypal_balance_account_name` text,
	`chariot_balance_account_id` text,
	`chariot_balance_account_name` text,
	`nowpayments_balance_account_id` text,
	`nowpayments_balance_account_name` text,
	`undeposited_funds_account_id` text,
	`undeposited_funds_account_name` text,
	`moved_at` integer,
	CONSTRAINT "quickbooks_connection_id_check" CHECK("quickbooks_connection"."id" = 'quickbooks'),
	CONSTRAINT "quickbooks_connection_realm_id_not_blank_check" CHECK(trim("quickbooks_connection"."realm_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_access_token_not_blank_check" CHECK(trim("quickbooks_connection"."access_token", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_refresh_token_not_blank_check" CHECK(trim("quickbooks_connection"."refresh_token", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_company_name_not_blank_check" CHECK("quickbooks_connection"."company_name" is null or trim("quickbooks_connection"."company_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_income_account_id_not_blank_check" CHECK("quickbooks_connection"."income_account_id" is null or trim("quickbooks_connection"."income_account_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_income_account_name_not_blank_check" CHECK("quickbooks_connection"."income_account_name" is null or trim("quickbooks_connection"."income_account_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_fee_account_id_not_blank_check" CHECK("quickbooks_connection"."fee_account_id" is null or trim("quickbooks_connection"."fee_account_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_fee_account_name_not_blank_check" CHECK("quickbooks_connection"."fee_account_name" is null or trim("quickbooks_connection"."fee_account_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_income_account_name_needs_id_check" CHECK("quickbooks_connection"."income_account_name" is null or "quickbooks_connection"."income_account_id" is not null),
	CONSTRAINT "quickbooks_connection_fee_account_name_needs_id_check" CHECK("quickbooks_connection"."fee_account_name" is null or "quickbooks_connection"."fee_account_id" is not null),
	CONSTRAINT "quickbooks_connection_stripe_balance_account_id_not_blank_check" CHECK("quickbooks_connection"."stripe_balance_account_id" is null or trim("quickbooks_connection"."stripe_balance_account_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_stripe_balance_account_name_not_blank_check" CHECK("quickbooks_connection"."stripe_balance_account_name" is null or trim("quickbooks_connection"."stripe_balance_account_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_stripe_balance_account_name_needs_id_check" CHECK("quickbooks_connection"."stripe_balance_account_name" is null or "quickbooks_connection"."stripe_balance_account_id" is not null),
	CONSTRAINT "quickbooks_connection_paypal_balance_account_id_not_blank_check" CHECK("quickbooks_connection"."paypal_balance_account_id" is null or trim("quickbooks_connection"."paypal_balance_account_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_paypal_balance_account_name_not_blank_check" CHECK("quickbooks_connection"."paypal_balance_account_name" is null or trim("quickbooks_connection"."paypal_balance_account_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_paypal_balance_account_name_needs_id_check" CHECK("quickbooks_connection"."paypal_balance_account_name" is null or "quickbooks_connection"."paypal_balance_account_id" is not null),
	CONSTRAINT "quickbooks_connection_chariot_balance_account_id_not_blank_check" CHECK("quickbooks_connection"."chariot_balance_account_id" is null or trim("quickbooks_connection"."chariot_balance_account_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_chariot_balance_account_name_not_blank_check" CHECK("quickbooks_connection"."chariot_balance_account_name" is null or trim("quickbooks_connection"."chariot_balance_account_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_chariot_balance_account_name_needs_id_check" CHECK("quickbooks_connection"."chariot_balance_account_name" is null or "quickbooks_connection"."chariot_balance_account_id" is not null),
	CONSTRAINT "quickbooks_connection_nowpayments_balance_account_id_not_blank_check" CHECK("quickbooks_connection"."nowpayments_balance_account_id" is null or trim("quickbooks_connection"."nowpayments_balance_account_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_nowpayments_balance_account_name_not_blank_check" CHECK("quickbooks_connection"."nowpayments_balance_account_name" is null or trim("quickbooks_connection"."nowpayments_balance_account_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_nowpayments_balance_account_name_needs_id_check" CHECK("quickbooks_connection"."nowpayments_balance_account_name" is null or "quickbooks_connection"."nowpayments_balance_account_id" is not null),
	CONSTRAINT "quickbooks_connection_undeposited_funds_account_id_not_blank_check" CHECK("quickbooks_connection"."undeposited_funds_account_id" is null or trim("quickbooks_connection"."undeposited_funds_account_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_undeposited_funds_account_name_not_blank_check" CHECK("quickbooks_connection"."undeposited_funds_account_name" is null or trim("quickbooks_connection"."undeposited_funds_account_name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_connection_undeposited_funds_account_name_needs_id_check" CHECK("quickbooks_connection"."undeposited_funds_account_name" is null or "quickbooks_connection"."undeposited_funds_account_id" is not null)
) STRICT;
--> statement-breakpoint
CREATE TABLE `quickbooks_sync` (
	`entry_group_id` text PRIMARY KEY NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`remote_id` text,
	`last_error` text,
	`notified_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`leased_until` integer,
	`realm_id` text,
	FOREIGN KEY (`entry_group_id`) REFERENCES `entry_group`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "quickbooks_sync_status_check" CHECK("quickbooks_sync"."status" in ('pending', 'sent', 'failed')),
	CONSTRAINT "quickbooks_sync_attempts_check" CHECK("quickbooks_sync"."attempts" >= 0),
	CONSTRAINT "quickbooks_sync_remote_id_not_blank_check" CHECK("quickbooks_sync"."remote_id" is null or trim("quickbooks_sync"."remote_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_sync_last_error_not_blank_check" CHECK("quickbooks_sync"."last_error" is null or trim("quickbooks_sync"."last_error", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "quickbooks_sync_realm_id_not_blank_check" CHECK("quickbooks_sync"."realm_id" is null or trim("quickbooks_sync"."realm_id", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
--> statement-breakpoint
CREATE INDEX `quickbooks_sync_status_due_idx` ON `quickbooks_sync` (`status`,`created_at`,`entry_group_id`);--> statement-breakpoint
CREATE TABLE `recurring_plan` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`form_id` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`interval` text NOT NULL,
	`status` text NOT NULL,
	`provider` text NOT NULL,
	`provider_subscription_id` text NOT NULL,
	`provider_customer_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`next_charge_at` integer,
	`ended_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`form_id`) REFERENCES `form`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "recurring_plan_interval_check" CHECK("recurring_plan"."interval" in ('monthly', 'yearly')),
	CONSTRAINT "recurring_plan_status_check" CHECK("recurring_plan"."status" in ('active', 'cancelled', 'lapsed')),
	CONSTRAINT "recurring_plan_provider_check" CHECK("recurring_plan"."provider" in ('stripe', 'paypal', 'chariot', 'manual')),
	CONSTRAINT "recurring_plan_currency_check" CHECK(length("recurring_plan"."currency") = 3 and "recurring_plan"."currency" = upper("recurring_plan"."currency") and "recurring_plan"."currency" glob '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "recurring_plan_amount_minor_positive_check" CHECK("recurring_plan"."amount_minor" > 0),
	CONSTRAINT "recurring_plan_provider_subscription_id_not_blank_check" CHECK(trim("recurring_plan"."provider_subscription_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "recurring_plan_provider_customer_id_not_blank_check" CHECK(trim("recurring_plan"."provider_customer_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "recurring_plan_ended_at_check" CHECK(("recurring_plan"."status" = 'active' and "recurring_plan"."ended_at" is null) or ("recurring_plan"."status" <> 'active' and "recurring_plan"."ended_at" is not null))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `recurring_plan_provider_subscription_idx` ON `recurring_plan` (`provider`,`provider_subscription_id`);--> statement-breakpoint
CREATE INDEX `recurring_plan_contact_id_idx` ON `recurring_plan` (`contact_id`);--> statement-breakpoint
CREATE INDEX `recurring_plan_created_at_idx` ON `recurring_plan` (`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `recurring_plan_updated_at_idx` ON `recurring_plan` (`updated_at`,`id`);--> statement-breakpoint
CREATE TABLE `site` (
	`id` text PRIMARY KEY NOT NULL,
	`origin` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "site_origin_scheme_check" CHECK(substr("site"."origin", 1, 8) = 'https://' or substr("site"."origin", 1, 7) = 'http://'),
	CONSTRAINT "site_origin_not_blank_check" CHECK(trim("site"."origin", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "site_position_check" CHECK("site"."position" >= 0)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `site_origin_idx` ON `site` (`origin`);--> statement-breakpoint
CREATE TABLE `supporter` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_sign_in_at` integer,
	CONSTRAINT "supporter_email_lowercase_check" CHECK("supporter"."email" = lower("supporter"."email")),
	CONSTRAINT "supporter_email_not_blank_check" CHECK(trim("supporter"."email", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "supporter_name_not_blank_check" CHECK(trim("supporter"."name", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `supporter_email_idx` ON `supporter` (`email`);--> statement-breakpoint
CREATE TABLE `supporter_link` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`supporter_id` text NOT NULL,
	`purpose` text NOT NULL,
	`supporter_page_id` text,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`supporter_id`) REFERENCES `supporter`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supporter_page_id`) REFERENCES `supporter_page`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "supporter_link_token_hash_check" CHECK(length("supporter_link"."token_hash") = 64 and "supporter_link"."token_hash" not glob '*[^0-9a-f]*'),
	CONSTRAINT "supporter_link_purpose_check" CHECK("supporter_link"."purpose" in ('confirm', 'sign_in')),
	CONSTRAINT "supporter_link_page_check" CHECK(("supporter_link"."purpose" = 'confirm') = ("supporter_link"."supporter_page_id" is not null))
) STRICT;
--> statement-breakpoint
CREATE INDEX `supporter_link_supporter_id_idx` ON `supporter_link` (`supporter_id`);--> statement-breakpoint
CREATE INDEX `supporter_link_supporter_page_id_idx` ON `supporter_link` (`supporter_page_id`);--> statement-breakpoint
CREATE TABLE `supporter_page` (
	`id` text PRIMARY KEY NOT NULL,
	`supporter_id` text NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`story` text NOT NULL,
	`goal_minor` integer NOT NULL,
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
	FOREIGN KEY (`supporter_id`) REFERENCES `supporter`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`photo_id`) REFERENCES `image`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`form_id`) REFERENCES `form`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "supporter_page_status_check" CHECK("supporter_page"."status" in ('pending', 'live', 'ended')),
	CONSTRAINT "supporter_page_title_not_blank_check" CHECK(trim("supporter_page"."title", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "supporter_page_story_not_blank_check" CHECK(trim("supporter_page"."story", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "supporter_page_goal_minor_positive_check" CHECK("supporter_page"."goal_minor" > 0),
	CONSTRAINT "supporter_page_currency_check" CHECK(length("supporter_page"."currency") = 3 and "supporter_page"."currency" = upper("supporter_page"."currency") and "supporter_page"."currency" glob '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "supporter_page_published_check" CHECK(("supporter_page"."status" <> 'pending' or "supporter_page"."published_at" is null) and ("supporter_page"."status" <> 'live' or "supporter_page"."published_at" is not null)),
	CONSTRAINT "supporter_page_ended_check" CHECK(("supporter_page"."status" = 'ended') = ("supporter_page"."ended_at" is not null)),
	CONSTRAINT "supporter_page_hidden_note_not_blank_check" CHECK("supporter_page"."hidden_note" is null or trim("supporter_page"."hidden_note", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "supporter_page_hidden_note_hidden_check" CHECK("supporter_page"."hidden_note" is null or "supporter_page"."hidden_at" is not null)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `supporter_page_slug_idx` ON `supporter_page` (`slug`);--> statement-breakpoint
CREATE UNIQUE INDEX `supporter_page_form_id_idx` ON `supporter_page` (`form_id`);--> statement-breakpoint
CREATE INDEX `supporter_page_supporter_created_idx` ON `supporter_page` (`supporter_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `supporter_page_created_idx` ON `supporter_page` (`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `supporter_page_photo_id_idx` ON `supporter_page` (`photo_id`);--> statement-breakpoint
CREATE TABLE `supporter_session` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`supporter_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`supporter_id`) REFERENCES `supporter`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "supporter_session_token_hash_check" CHECK(length("supporter_session"."token_hash") = 64 and "supporter_session"."token_hash" not glob '*[^0-9a-f]*')
) STRICT;
--> statement-breakpoint
CREATE INDEX `supporter_session_supporter_id_idx` ON `supporter_session` (`supporter_id`);--> statement-breakpoint
CREATE TABLE `ticker` (
	`symbol` text PRIMARY KEY NOT NULL,
	`name` text,
	`exchange` text,
	`kind` text NOT NULL,
	`replaced_at` integer NOT NULL,
	CONSTRAINT "ticker_kind_check" CHECK("ticker"."kind" in ('company', 'fund')),
	CONSTRAINT "ticker_symbol_not_blank_check" CHECK(trim("ticker"."symbol", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "ticker_symbol_uppercase_check" CHECK("ticker"."symbol" = upper("ticker"."symbol")),
	CONSTRAINT "ticker_name_not_blank_check" CHECK("ticker"."name" is null or trim("ticker"."name", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "ticker_exchange_not_blank_check" CHECK("ticker"."exchange" is null or trim("ticker"."exchange", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "ticker_fund_has_no_name_check" CHECK("ticker"."kind" <> 'fund' or "ticker"."name" is null)
) STRICT;
--> statement-breakpoint
CREATE TABLE `webhook_delivery` (
	`id` text PRIMARY KEY NOT NULL,
	`destination_id` text NOT NULL,
	`event` text NOT NULL,
	`subject_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`leased_until` integer,
	`last_status` integer,
	`last_error` text,
	`delivered_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`detail` text,
	FOREIGN KEY (`destination_id`) REFERENCES `webhook_destination`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "webhook_delivery_id_check" CHECK(length("webhook_delivery"."id") = 40 and "webhook_delivery"."id" glob 'msg_*' and substr("webhook_delivery"."id", 5) not glob '*[^0-9a-f-]*'),
	CONSTRAINT "webhook_delivery_event_check" CHECK("webhook_delivery"."event" in ('gift.made', 'gift.refunded', 'gift.dispute_opened', 'donor.added', 'donor.updated', 'recurring_gift.started', 'recurring_gift.updated', 'recurring_gift.charge_failed', 'recurring_gift.ended')),
	CONSTRAINT "webhook_delivery_subject_id_not_blank_check" CHECK(trim("webhook_delivery"."subject_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "webhook_delivery_status_check" CHECK("webhook_delivery"."status" in ('pending', 'delivered', 'failed', 'dropped')),
	CONSTRAINT "webhook_delivery_attempts_check" CHECK("webhook_delivery"."attempts" >= 0),
	CONSTRAINT "webhook_delivery_last_status_check" CHECK("webhook_delivery"."last_status" is null or "webhook_delivery"."last_status" between 100 and 599),
	CONSTRAINT "webhook_delivery_last_error_not_blank_check" CHECK("webhook_delivery"."last_error" is null or trim("webhook_delivery"."last_error", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "webhook_delivery_detail_object_check" CHECK("webhook_delivery"."detail" is null or (json_valid("webhook_delivery"."detail") and json_type("webhook_delivery"."detail") = 'object')),
	CONSTRAINT "webhook_delivery_delivered_check" CHECK(("webhook_delivery"."status" = 'delivered') = ("webhook_delivery"."delivered_at" is not null))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `webhook_delivery_event_idx` ON `webhook_delivery` (`destination_id`,`event`,`subject_id`);--> statement-breakpoint
CREATE INDEX `webhook_delivery_recent_idx` ON `webhook_delivery` (`destination_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `webhook_delivery_owed_idx` ON `webhook_delivery` (`destination_id`,`status`);--> statement-breakpoint
CREATE INDEX `webhook_delivery_due_idx` ON `webhook_delivery` (`status`,`next_attempt_at`,`id`,`leased_until`);--> statement-breakpoint
CREATE TABLE `webhook_destination` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`signing_secret` text NOT NULL,
	`paused_at` integer,
	`failing_since` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`archived_at` integer,
	CONSTRAINT "webhook_destination_url_check" CHECK(substr("webhook_destination"."url", 1, 8) = 'https://'),
	CONSTRAINT "webhook_destination_signing_secret_check" CHECK(length("webhook_destination"."signing_secret") = 50 and "webhook_destination"."signing_secret" glob 'whsec_*' and substr("webhook_destination"."signing_secret", 7) not glob '*[^A-Za-z0-9+/=]*')
) STRICT;
--> statement-breakpoint
CREATE TABLE `webhook_destination_event` (
	`destination_id` text NOT NULL,
	`event` text NOT NULL,
	PRIMARY KEY(`destination_id`, `event`),
	FOREIGN KEY (`destination_id`) REFERENCES `webhook_destination`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "webhook_destination_event_event_check" CHECK("webhook_destination_event"."event" in ('gift.made', 'gift.refunded', 'gift.dispute_opened', 'donor.added', 'donor.updated', 'recurring_gift.started', 'recurring_gift.updated', 'recurring_gift.charge_failed', 'recurring_gift.ended'))
) STRICT;
--> statement-breakpoint
CREATE TABLE `zapier_delivery` (
	`subscription_id` text NOT NULL,
	`event_id` text NOT NULL,
	`payment_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`leased_until` integer,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`subscription_id`, `event_id`),
	FOREIGN KEY (`subscription_id`) REFERENCES `zapier_subscription`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "zapier_delivery_event_id_not_blank_check" CHECK(trim("zapier_delivery"."event_id", char(32, 9, 10, 11, 12, 13, 160)) <> ''),
	CONSTRAINT "zapier_delivery_status_check" CHECK("zapier_delivery"."status" in ('pending', 'sent', 'failed', 'dropped')),
	CONSTRAINT "zapier_delivery_attempts_check" CHECK("zapier_delivery"."attempts" >= 0),
	CONSTRAINT "zapier_delivery_last_error_not_blank_check" CHECK("zapier_delivery"."last_error" is null or trim("zapier_delivery"."last_error", char(32, 9, 10, 11, 12, 13, 160)) <> '')
) STRICT;
--> statement-breakpoint
CREATE INDEX `zapier_delivery_due_idx` ON `zapier_delivery` (`status`,`next_attempt_at`,`subscription_id`,`event_id`,`leased_until`);--> statement-breakpoint
CREATE INDEX `zapier_delivery_payment_idx` ON `zapier_delivery` (`payment_id`);--> statement-breakpoint
CREATE TABLE `zapier_subscription` (
	`id` text PRIMARY KEY NOT NULL,
	`trigger` text NOT NULL,
	`hook_url` text NOT NULL,
	`ended_at` integer,
	`ended_reason` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`failing_since` integer,
	CONSTRAINT "zapier_subscription_trigger_check" CHECK("zapier_subscription"."trigger" in ('new_gift', 'new_donor', 'gift_refunded')),
	CONSTRAINT "zapier_subscription_hook_url_check" CHECK(substr("zapier_subscription"."hook_url", 1, 8) = 'https://'),
	CONSTRAINT "zapier_subscription_ended_reason_check" CHECK("zapier_subscription"."ended_reason" is null or "zapier_subscription"."ended_reason" in ('unsubscribed', 'gone', 'key_replaced')),
	CONSTRAINT "zapier_subscription_ended_check" CHECK(("zapier_subscription"."ended_at" is null) = ("zapier_subscription"."ended_reason" is null))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `zapier_subscription_open_hook_idx` ON `zapier_subscription` (`hook_url`) WHERE "zapier_subscription"."ended_at" is null;--> statement-breakpoint
CREATE TABLE `auth_account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON UPDATE no action ON DELETE cascade
) STRICT;
--> statement-breakpoint
CREATE INDEX `auth_account_user_id_idx` ON `auth_account` (`user_id`);--> statement-breakpoint
CREATE TABLE `auth_member_invitation` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`invited_by` text,
	`accepted_at` integer,
	`revoked_at` integer,
	CONSTRAINT "auth_member_invitation_email_lower_check" CHECK("auth_member_invitation"."email" = lower("auth_member_invitation"."email")),
	CONSTRAINT "auth_member_invitation_token_hash_check" CHECK(length("auth_member_invitation"."token_hash") = 64)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_member_invitation_token_hash_idx` ON `auth_member_invitation` (`token_hash`);--> statement-breakpoint
CREATE TABLE `auth_session` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token` text NOT NULL,
	`expires_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON UPDATE no action ON DELETE cascade
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_session_token_idx` ON `auth_session` (`token`);--> statement-breakpoint
CREATE INDEX `auth_session_user_id_idx` ON `auth_session` (`user_id`);--> statement-breakpoint
CREATE TABLE `auth_signing_key` (
	`id` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "auth_signing_key_id_check" CHECK("auth_signing_key"."id" = 'default')
) STRICT;
--> statement-breakpoint
CREATE TABLE `auth_user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "auth_user_email_verified_bool_check" CHECK("auth_user"."email_verified" in (0, 1))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_user_email_idx` ON `auth_user` (`email`);--> statement-breakpoint
CREATE TABLE `auth_verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_verification_identifier_idx` ON `auth_verification` (`identifier`);
--> statement-breakpoint
CREATE VIRTUAL TABLE `ticker_name` USING fts5(`name`, `symbol` UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');
--> statement-breakpoint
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
INSERT INTO `account` (`id`, `code`, `name`, `type`, `is_deductible`, `is_tax`, `is_postable`, `tax_rate_e8`, `parent_id`, `created_at`, `updated_at`)
VALUES ('019fb0b4-ec6c-7fbb-aa36-4ff01f1781b9', '1010', 'Bank / Cash', 'asset', 0, 0, 1, NULL, NULL, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `account` (`id`, `code`, `name`, `type`, `is_deductible`, `is_tax`, `is_postable`, `tax_rate_e8`, `parent_id`, `created_at`, `updated_at`)
VALUES ('019fb0d2-7d57-7c5e-a7df-baed1f27b405', '1020', 'Undeposited Funds', 'asset', 0, 0, 1, NULL, NULL, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `account` (`id`, `code`, `name`, `type`, `is_deductible`, `is_tax`, `is_postable`, `tax_rate_e8`, `parent_id`, `created_at`, `updated_at`)
VALUES ('019fb0b4-ec6e-7ff7-960c-a441e2c603d7', '1200', 'Accounts Receivable', 'asset', 0, 0, 1, NULL, NULL, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `account` (`id`, `code`, `name`, `type`, `is_deductible`, `is_tax`, `is_postable`, `tax_rate_e8`, `parent_id`, `created_at`, `updated_at`)
VALUES ('019fb0b4-ec6e-7ff7-960c-a442a54222ff', '2200', 'Sales Tax Payable', 'liability', 0, 1, 1, NULL, NULL, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `account` (`id`, `code`, `name`, `type`, `is_deductible`, `is_tax`, `is_postable`, `tax_rate_e8`, `parent_id`, `created_at`, `updated_at`)
VALUES ('019fb0d2-7d59-7612-9df3-962bd680f619', '3000', 'Net Assets Without Donor Restrictions', 'net_assets', 0, 0, 1, NULL, NULL, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `account` (`id`, `code`, `name`, `type`, `is_deductible`, `is_tax`, `is_postable`, `tax_rate_e8`, `parent_id`, `created_at`, `updated_at`)
VALUES ('019fb0d2-7d59-7612-9df3-962cdf9fec08', '3100', 'Net Assets With Donor Restrictions', 'net_assets', 0, 0, 1, NULL, NULL, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `account` (`id`, `code`, `name`, `type`, `is_deductible`, `is_tax`, `is_postable`, `tax_rate_e8`, `parent_id`, `created_at`, `updated_at`)
VALUES ('019fb0b4-ec6e-7ff7-960c-a443c29210fa', '4100', 'Donations', 'revenue', 0, 0, 0, NULL, NULL, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `account` (`id`, `code`, `name`, `type`, `is_deductible`, `is_tax`, `is_postable`, `tax_rate_e8`, `parent_id`, `created_at`, `updated_at`)
VALUES ('019fb0b4-ec6e-7ff7-960c-a4448295b77c', '4110', 'Tax-Deductible Donations', 'revenue', 1, 0, 1, NULL, '019fb0b4-ec6e-7ff7-960c-a443c29210fa', CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `account` (`id`, `code`, `name`, `type`, `is_deductible`, `is_tax`, `is_postable`, `tax_rate_e8`, `parent_id`, `created_at`, `updated_at`)
VALUES ('019fb0b4-ec6e-7ff7-960c-a4452097e944', '4120', 'Non-Deductible Donations', 'revenue', 0, 0, 1, NULL, '019fb0b4-ec6e-7ff7-960c-a443c29210fa', CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `account` (`id`, `code`, `name`, `type`, `is_deductible`, `is_tax`, `is_postable`, `tax_rate_e8`, `parent_id`, `created_at`, `updated_at`)
VALUES ('019fb0b4-ec6e-7ff7-960c-a44693a8124e', '5200', 'Processor Fees', 'expense', 0, 0, 1, NULL, NULL, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `account` (`id`, `code`, `name`, `type`, `is_deductible`, `is_tax`, `is_postable`, `tax_rate_e8`, `parent_id`, `created_at`, `updated_at`)
VALUES ('01a1f654-cd8e-7e4b-8d49-7015b1d3d452', '5900', 'Fraud loss', 'expense', 0, 0, 1, NULL, NULL, CAST(unixepoch('subsec') * 1000 AS INTEGER), CAST(unixepoch('subsec') * 1000 AS INTEGER))
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `auth_signing_key` (`id`, `value`, `created_at`)
VALUES ('default', lower(hex(randomblob(32))), CAST(unixepoch('subsec') * 1000 AS INTEGER))
ON CONFLICT DO NOTHING;