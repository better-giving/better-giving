-- the stored copy of a hosted site's fiscal sponsor's readiness body, and the per-form switch for
-- the contribution row. `sponsor_readiness` holds the body's `revision`, its `sponsor` object as
-- received, and its `contribution` object, null where the body states none.
-- `sponsor_readiness_id_check` keeps it to one row, and no row is seeded: no row means no sponsor.
-- `form` gains `ask_contribution`, on unless staff turn it off. `src/lib/server/db/schema.ts`
-- argues each beside `sponsorReadiness` and `form`.
--
-- `STRICT` is hand-written onto the table.
--
-- `form` is not rebuilt: one native `ADD COLUMN` with its check on the column, which sqlite tests
-- against every form already there. `form` has children (`donation`, `page`), so the rebuild
-- drizzle-kit drafts for a check would `DROP TABLE form` under them. the check is unqualified, so it
-- survives a later rename of the table.
--
-- no backfill: every form already there takes the default, 1.
CREATE TABLE `sponsor_readiness` (
	`id` text PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`sponsor` text NOT NULL,
	`contribution` text,
	`updated_at` integer NOT NULL,
	CONSTRAINT "sponsor_readiness_id_check" CHECK("sponsor_readiness"."id" = 'sponsor'),
	CONSTRAINT "sponsor_readiness_revision_check" CHECK("sponsor_readiness"."revision" >= 0),
	CONSTRAINT "sponsor_readiness_sponsor_object_check" CHECK(json_valid("sponsor_readiness"."sponsor") and json_type("sponsor_readiness"."sponsor") = 'object'),
	CONSTRAINT "sponsor_readiness_contribution_object_check" CHECK("sponsor_readiness"."contribution" is null or (json_valid("sponsor_readiness"."contribution") and json_type("sponsor_readiness"."contribution") = 'object'))
) STRICT;
--> statement-breakpoint
ALTER TABLE `form` ADD `ask_contribution` integer DEFAULT true NOT NULL CONSTRAINT "form_ask_contribution_bool_check" CHECK("ask_contribution" in (0, 1));
