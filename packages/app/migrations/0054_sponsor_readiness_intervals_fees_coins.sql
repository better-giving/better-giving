-- the sponsor's readiness body keeps three more fields: `intervals`, the cadences each way to give
-- takes, `fee_rules`, what the sponsor charges on each, and `coins`, what a crypto gift may be sent
-- in. each is the body's value as received and null where the body states none (`sponsorReadiness`
-- in `src/lib/server/db/schema.ts`).
--
-- `sponsor_readiness` is not rebuilt: three native `ADD COLUMN`s with their checks on the column,
-- which sqlite tests against the row already there, as 0053_sponsor_readiness_clients_rails.sql
-- does. a stored row keeps null in all three until the sponsor sends a revision above it.
ALTER TABLE `sponsor_readiness` ADD `intervals` text CONSTRAINT "sponsor_readiness_intervals_object_check" CHECK("intervals" is null or (json_valid("intervals") and json_type("intervals") = 'object'));--> statement-breakpoint
ALTER TABLE `sponsor_readiness` ADD `fee_rules` text CONSTRAINT "sponsor_readiness_fee_rules_object_check" CHECK("fee_rules" is null or (json_valid("fee_rules") and json_type("fee_rules") = 'object'));--> statement-breakpoint
ALTER TABLE `sponsor_readiness` ADD `coins` text CONSTRAINT "sponsor_readiness_coins_array_check" CHECK("coins" is null or (json_valid("coins") and json_type("coins") = 'array'));
