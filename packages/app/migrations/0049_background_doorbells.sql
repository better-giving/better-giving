-- background work runs on doorbells rather than a clock. `job_doorbell` holds the one delayed
-- doorbell each job group keeps, the durable queue the process arms its timer from
-- (`src/lib/server/background/in-process.ts`). `payment.last_tried_at` is when a background job last
-- tried a row, which makes the read-back of a pending crypto gift and the retry of an owed refund
-- notice due a fixed wait after the last try. `src/lib/server/db/schema.ts` argues both.
--
-- `STRICT` is hand-written onto every table.
CREATE TABLE `job_doorbell` (
	`job_group` text PRIMARY KEY NOT NULL,
	`rings_at` integer NOT NULL
) STRICT;
--> statement-breakpoint
ALTER TABLE `payment` ADD `last_tried_at` integer;
