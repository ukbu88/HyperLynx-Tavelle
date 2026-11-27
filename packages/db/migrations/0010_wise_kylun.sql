CREATE TABLE `customer_signoffs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`client_id` text NOT NULL,
	`kind` text DEFAULT 'approval' NOT NULL,
	`title` text NOT NULL,
	`body` text,
	`link_url` text,
	`file_id` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`requested_by_user_id` text,
	`response_note` text,
	`responded_by_name` text,
	`responded_by_user_id` text,
	`responded_at` integer,
	`signed_name` text,
	`signed_ip` text,
	`signed_user_agent` text,
	`signed_file_sha256` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `customer_files`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`requested_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`responded_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `customer_signoffs_client_idx` ON `customer_signoffs` (`business_id`,`client_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `customer_signoffs_status_idx` ON `customer_signoffs` (`business_id`,`status`);--> statement-breakpoint
ALTER TABLE `customer_files` ADD `shared_with_customer` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `customer_files` ADD `sha256` text;