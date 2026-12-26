CREATE TABLE `giving_choice` (
	`id` text PRIMARY KEY NOT NULL,
	`payment_methods` text NOT NULL,
	`frequencies` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "giving_choice_id_check" CHECK("giving_choice"."id" = 'giving_choice'),
	CONSTRAINT "giving_choice_payment_methods_array_check" CHECK(json_valid("giving_choice"."payment_methods") and json_type("giving_choice"."payment_methods") = 'array' and json_array_length("giving_choice"."payment_methods") >= 1),
	CONSTRAINT "giving_choice_frequencies_array_check" CHECK(json_valid("giving_choice"."frequencies") and json_type("giving_choice"."frequencies") = 'array' and json_array_length("giving_choice"."frequencies") >= 1)
) STRICT;
--> statement-breakpoint
ALTER TABLE `form` ADD `payment_methods` text;--> statement-breakpoint
ALTER TABLE `form` ADD `frequencies` text;