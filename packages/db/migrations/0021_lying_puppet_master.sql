CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`title` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`due_date` text,
	`assignee_user_id` text,
	`client_id` text,
	`project_id` text,
	`message_id` text,
	`done_at` integer,
	`done_by_user_id` text,
	`created_by_user_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assignee_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`done_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `tasks_business_idx` ON `tasks` (`org_id`,`business_id`,`done_at`,`due_date`);--> statement-breakpoint
CREATE INDEX `tasks_client_idx` ON `tasks` (`business_id`,`client_id`);--> statement-breakpoint
CREATE INDEX `tasks_assignee_idx` ON `tasks` (`business_id`,`assignee_user_id`);--> statement-breakpoint
-- Tasks was always part of the service and software presets, waiting to ship.
-- Turn it on for those businesses, unless they already have a setting for it.
INSERT INTO `business_module_config` (`id`, `org_id`, `business_id`, `module_key`, `enabled`)
SELECT lower(hex(randomblob(16))), b.`org_id`, b.`id`, 'tasks', 1
FROM `businesses` b
WHERE b.`kind` IN ('service', 'software')
  AND NOT EXISTS (
    SELECT 1 FROM `business_module_config` m
    WHERE m.`business_id` = b.`id` AND m.`module_key` = 'tasks'
  );
