CREATE TABLE `finance_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`entry_date` text NOT NULL,
	`direction` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`gst_cents` integer DEFAULT 0 NOT NULL,
	`category` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`client_id` text,
	`project_id` text,
	`recurring_id` text,
	`created_by_user_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`recurring_id`) REFERENCES `finance_recurring`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `finance_entries_business_idx` ON `finance_entries` (`org_id`,`business_id`,`entry_date`);--> statement-breakpoint
CREATE INDEX `finance_entries_client_idx` ON `finance_entries` (`business_id`,`client_id`);--> statement-breakpoint
CREATE TABLE `finance_recurring` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`name` text NOT NULL,
	`direction` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`gst_included` integer DEFAULT true NOT NULL,
	`category` text NOT NULL,
	`frequency` text NOT NULL,
	`next_due` text NOT NULL,
	`client_id` text,
	`active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `finance_recurring_business_idx` ON `finance_recurring` (`org_id`,`business_id`,`next_due`);