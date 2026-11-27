CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`client_id` text NOT NULL,
	`name` text NOT NULL,
	`summary` text,
	`status` text DEFAULT 'active' NOT NULL,
	`customer_visible` integer DEFAULT true NOT NULL,
	`due_date` text,
	`stages` text DEFAULT '[]' NOT NULL,
	`current_stage_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `projects_business_idx` ON `projects` (`org_id`,`business_id`,`status`);--> statement-breakpoint
CREATE INDEX `projects_client_idx` ON `projects` (`business_id`,`client_id`);