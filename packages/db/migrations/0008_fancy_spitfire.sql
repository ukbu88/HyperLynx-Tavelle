ALTER TABLE `clients` ADD `legal_name` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `customer_type` text DEFAULT 'company' NOT NULL;--> statement-breakpoint
ALTER TABLE `clients` ADD `abn` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `industry` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `website` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `source` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `owner_user_id` text REFERENCES user(id);--> statement-breakpoint
ALTER TABLE `clients` ADD `billing_address` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `business_address` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `tags` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `contacts` ADD `role` text;