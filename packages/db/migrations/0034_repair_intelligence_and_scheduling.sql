ALTER TABLE `repair_records` ADD `capture_status` text DEFAULT 'completed' NOT NULL;--> statement-breakpoint
ALTER TABLE `repair_records` ADD `source_system` text DEFAULT 'tavelle' NOT NULL;--> statement-breakpoint
ALTER TABLE `repair_records` ADD `source_reference` text;--> statement-breakpoint
ALTER TABLE `repair_records` ADD `client_id` text REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE set null;--> statement-breakpoint
ALTER TABLE `repair_records` ADD `initial_condition` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `repair_records` ADD `diagnosed_fault` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `repair_records` ADD `components_involved` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `repair_records` ADD `testing_validation` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `repair_records` ADD `completed_at` integer;--> statement-breakpoint
CREATE INDEX `repair_records_biz_status_idx` ON `repair_records` (`org_id`,`business_id`,`capture_status`,`updated_at`);--> statement-breakpoint
ALTER TABLE `content_items` ADD `content_type` text DEFAULT 'repair_case' NOT NULL;--> statement-breakpoint
ALTER TABLE `content_items` ADD `summary` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `content_items` ADD `diagnosis_summary` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `content_items` ADD `scheduled_for` integer;--> statement-breakpoint
ALTER TABLE `content_items` ADD `scheduled_connection_id` text REFERENCES `website_connections`(`id`) ON UPDATE no action ON DELETE set null;--> statement-breakpoint
CREATE INDEX `content_items_scheduled_idx` ON `content_items` (`status`,`scheduled_for`);
