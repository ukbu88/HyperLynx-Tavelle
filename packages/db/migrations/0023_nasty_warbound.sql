CREATE TABLE `page_links` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`page_id` text NOT NULL,
	`kind` text NOT NULL,
	`target_id` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `page_links_target_idx` ON `page_links` (`business_id`,`kind`,`target_id`);--> statement-breakpoint
CREATE INDEX `page_links_page_idx` ON `page_links` (`page_id`);--> statement-breakpoint
CREATE TABLE `pages` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`kind` text DEFAULT 'note' NOT NULL,
	`content` text DEFAULT '{"type":"doc","content":[]}' NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`parent_id` text,
	`client_id` text,
	`project_id` text,
	`event_id` text,
	`created_by_user_id` text,
	`updated_by_user_id` text,
	`archived_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`event_id`) REFERENCES `calendar_events`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `pages_business_idx` ON `pages` (`org_id`,`business_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `pages_client_idx` ON `pages` (`business_id`,`client_id`);--> statement-breakpoint
CREATE INDEX `pages_project_idx` ON `pages` (`business_id`,`project_id`);--> statement-breakpoint
CREATE INDEX `pages_event_idx` ON `pages` (`business_id`,`event_id`);--> statement-breakpoint
CREATE INDEX `pages_parent_idx` ON `pages` (`business_id`,`parent_id`);--> statement-breakpoint
ALTER TABLE `tasks` ADD `page_id` text;--> statement-breakpoint
-- Pages joins the service and software presets. Turn it on for those
-- businesses, unless they already have a setting for it.
INSERT INTO `business_module_config` (`id`, `org_id`, `business_id`, `module_key`, `enabled`)
SELECT lower(hex(randomblob(16))), b.`org_id`, b.`id`, 'pages', 1
FROM `businesses` b
WHERE b.`kind` IN ('service', 'software')
  AND NOT EXISTS (
    SELECT 1 FROM `business_module_config` m
    WHERE m.`business_id` = b.`id` AND m.`module_key` = 'pages'
  );
