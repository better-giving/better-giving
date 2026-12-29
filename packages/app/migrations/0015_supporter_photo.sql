ALTER TABLE `supporter` ADD `photo_id` text REFERENCES image(id);--> statement-breakpoint
CREATE INDEX `supporter_photo_id_idx` ON `supporter` (`photo_id`);