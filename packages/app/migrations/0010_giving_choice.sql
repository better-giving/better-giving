CREATE TABLE `giving_choice` (
	`id` text PRIMARY KEY NOT NULL,
	`ways_to_give` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "giving_choice_id_check" CHECK("giving_choice"."id" = 'giving_choice'),
	CONSTRAINT "giving_choice_ways_to_give_array_check" CHECK(json_valid("giving_choice"."ways_to_give") and json_type("giving_choice"."ways_to_give") = 'array')
) STRICT;
--> statement-breakpoint
ALTER TABLE `form` ADD `ways_to_give` text;