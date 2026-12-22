CREATE TABLE `membership_business_access` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`membership_id` text NOT NULL,
	`business_id` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`membership_id`) REFERENCES `memberships`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `membership_business_access_uidx` ON `membership_business_access` (`membership_id`,`business_id`);--> statement-breakpoint
CREATE INDEX `membership_business_access_org_idx` ON `membership_business_access` (`org_id`,`membership_id`);--> statement-breakpoint
CREATE TABLE `agent_memories` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`business_id` text,
	`category` text DEFAULT 'preference' NOT NULL,
	`content` text NOT NULL,
	`pinned` integer DEFAULT false NOT NULL,
	`source` text DEFAULT 'agent' NOT NULL,
	`source_session_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_session_id`) REFERENCES `intelligence_sessions`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
CREATE INDEX `agent_memories_user_biz_idx` ON `agent_memories` (`org_id`,`user_id`,`business_id`,`pinned`,`updated_at`);--> statement-breakpoint
CREATE TABLE `agent_action_proposals` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`user_id` text NOT NULL,
	`session_id` text,
	`action_kind` text NOT NULL,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`payload_json` text NOT NULL,
	`required_module` text,
	`required_permission` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`result_summary` text,
	`result_href` text,
	`error_message` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`resolved_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `intelligence_sessions`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
CREATE INDEX `agent_proposals_user_biz_idx` ON `agent_action_proposals` (`org_id`,`business_id`,`user_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `agent_proposals_session_idx` ON `agent_action_proposals` (`session_id`);--> statement-breakpoint
CREATE TABLE `agent_reminders` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`notes` text,
	`due_at` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`entity_kind` text,
	`entity_id` text,
	`href` text,
	`notified_at` integer,
	`completed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `agent_reminders_due_idx` ON `agent_reminders` (`status`,`due_at`);--> statement-breakpoint
CREATE INDEX `agent_reminders_user_biz_idx` ON `agent_reminders` (`org_id`,`business_id`,`user_id`,`status`,`due_at`);--> statement-breakpoint
CREATE TABLE `staff_notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`dedupe_key` text,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`href` text DEFAULT '/app' NOT NULL,
	`agent_prompt` text,
	`read_at` integer,
	`pushed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `staff_notifications_user_dedupe_uidx` ON `staff_notifications` (`user_id`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX `staff_notifications_user_biz_idx` ON `staff_notifications` (`org_id`,`business_id`,`user_id`,`read_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `staff_notification_prefs` (
	`user_id` text PRIMARY KEY NOT NULL,
	`proactive_enabled` integer DEFAULT true NOT NULL,
	`push_enabled` integer DEFAULT true NOT NULL,
	`remind_unanswered_enquiries` integer DEFAULT true NOT NULL,
	`remind_content_review` integer DEFAULT true NOT NULL,
	`remind_overdue_items` integer DEFAULT true NOT NULL,
	`quiet_start_hour` integer DEFAULT 21,
	`quiet_end_hour` integer DEFAULT 7,
	`timezone` text DEFAULT 'Australia/Brisbane' NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
