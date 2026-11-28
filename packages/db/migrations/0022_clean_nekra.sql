CREATE TABLE `calendar_events` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`title` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`day` text NOT NULL,
	`start_time` text,
	`end_time` text,
	`place` text,
	`client_id` text,
	`project_id` text,
	`customer_visible` integer DEFAULT false NOT NULL,
	`created_by_user_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `calendar_events_business_idx` ON `calendar_events` (`org_id`,`business_id`,`day`);--> statement-breakpoint
CREATE INDEX `calendar_events_client_idx` ON `calendar_events` (`business_id`,`client_id`,`day`);--> statement-breakpoint
-- Calendar joins the service and software presets. Turn it on for those
-- businesses, unless they already have a setting for it.
INSERT INTO `business_module_config` (`id`, `org_id`, `business_id`, `module_key`, `enabled`)
SELECT lower(hex(randomblob(16))), b.`org_id`, b.`id`, 'calendar', 1
FROM `businesses` b
WHERE b.`kind` IN ('service', 'software')
  AND NOT EXISTS (
    SELECT 1 FROM `business_module_config` m
    WHERE m.`business_id` = b.`id` AND m.`module_key` = 'calendar'
  );
