-- when a settled gift last changed, for a gift whose changes no posting records: a row per such
-- change of a gift the sponsor took, which posts nothing, so one payment may have several rows and
-- its change time is the latest of them. the read API's `updated_since` walk reads it as one more
-- stream of changes. `src/lib/server/db/schema.ts` states the rule beside `giftChange`.
--
-- `STRICT` is hand-written onto the table.
CREATE TABLE `gift_change` (
	`payment_id` text NOT NULL,
	`at` integer NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX `gift_change_payment_at_idx` ON `gift_change` (`payment_id`,`at`);
--> statement-breakpoint
CREATE INDEX `gift_change_at_idx` ON `gift_change` (`at`,`payment_id`);
