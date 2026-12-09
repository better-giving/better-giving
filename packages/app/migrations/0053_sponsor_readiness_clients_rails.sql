-- the sponsor's readiness body keeps two more fields: `clients`, the browser halves a form starts
-- from its config, and `rails`, which ways to give are ready for this site. each is the body's
-- value as received and null where the body states none (`sponsorReadiness` in
-- `src/lib/server/db/schema.ts`).
--
-- `sponsor_readiness` is not rebuilt: two native `ADD COLUMN`s with their checks on the column,
-- which sqlite tests against the row already there. the checks are unqualified, so they survive a
-- later rename of the table. a stored row keeps null in both until the sponsor sends a revision
-- above it.
ALTER TABLE `sponsor_readiness` ADD `clients` text CONSTRAINT "sponsor_readiness_clients_array_check" CHECK("clients" is null or (json_valid("clients") and json_type("clients") = 'array'));--> statement-breakpoint
ALTER TABLE `sponsor_readiness` ADD `rails` text CONSTRAINT "sponsor_readiness_rails_object_check" CHECK("rails" is null or (json_valid("rails") and json_type("rails") = 'object'));
