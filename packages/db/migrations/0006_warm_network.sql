CREATE TABLE `portal_access` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`client_id` text NOT NULL,
	`contact_id` text,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`user_id` text,
	`status` text DEFAULT 'invited' NOT NULL,
	`invite_token_hash` text,
	`invite_expires_at` integer,
	`invited_by_user_id` text,
	`accepted_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `portal_access_org_business_idx` ON `portal_access` (`org_id`,`business_id`);--> statement-breakpoint
CREATE INDEX `portal_access_user_idx` ON `portal_access` (`user_id`);--> statement-breakpoint
CREATE INDEX `portal_access_token_idx` ON `portal_access` (`invite_token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `portal_access_client_email_uidx` ON `portal_access` (`client_id`,`email`);--> statement-breakpoint
ALTER TABLE `client_notes` ADD `visibility` text DEFAULT 'internal' NOT NULL;