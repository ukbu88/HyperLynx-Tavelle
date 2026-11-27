ALTER TABLE `customer_signoffs` ADD `quote_items` text;--> statement-breakpoint
ALTER TABLE `customer_signoffs` ADD `gst_included` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `customer_signoffs` ADD `valid_until` text;--> statement-breakpoint
ALTER TABLE `customer_signoffs` ADD `opportunity_id` text REFERENCES opportunities(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `customer_signoffs` ADD `start_project` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `customer_signoffs` ADD `project_id` text;