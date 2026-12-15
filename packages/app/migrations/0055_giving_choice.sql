-- which payment methods and which cadences a hosted site's operator lets donors pick, for every form
-- at once: one row, under the id `giving_choice`. each list is a non-empty JSON array of strings;
-- which strings are known is judged when read (`givingChoice` in `src/lib/server/db/schema.ts`).
--
-- no row is seeded: no row narrows nothing.
CREATE TABLE `giving_choice` (
	`id` text PRIMARY KEY NOT NULL,
	`payment_methods` text NOT NULL,
	`frequencies` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "giving_choice_id_check" CHECK("giving_choice"."id" = 'giving_choice'),
	CONSTRAINT "giving_choice_payment_methods_array_check" CHECK(json_valid("giving_choice"."payment_methods") and json_type("giving_choice"."payment_methods") = 'array' and json_array_length("giving_choice"."payment_methods") >= 1),
	CONSTRAINT "giving_choice_frequencies_array_check" CHECK(json_valid("giving_choice"."frequencies") and json_type("giving_choice"."frequencies") = 'array' and json_array_length("giving_choice"."frequencies") >= 1)
) STRICT;
