ALTER TABLE `customer_signoffs` ADD `previous_id` text;--> statement-breakpoint
ALTER TABLE `customer_signoffs` ADD `version` integer DEFAULT 1 NOT NULL;