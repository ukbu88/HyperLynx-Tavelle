ALTER TABLE `customer_messages` ADD `seen_at` integer;--> statement-breakpoint
ALTER TABLE `customer_messages` ADD `nudged_at` integer;--> statement-breakpoint
CREATE INDEX `customer_messages_unseen_idx` ON `customer_messages` (`seen_at`,`nudged_at`,`created_at`);