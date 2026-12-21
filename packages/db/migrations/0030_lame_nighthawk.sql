ALTER TABLE `clients` ADD `priority` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `website_status` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `instagram` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `clients` ADD `linkedin` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `clients` ADD `other_links` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `clients` ADD `external_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `clients_external_id_uidx` ON `clients` (`org_id`,`business_id`,`external_id`) WHERE "clients"."external_id" IS NOT NULL;