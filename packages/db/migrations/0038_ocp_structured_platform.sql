ALTER TABLE `ocp_environments` ADD `handshake_secret_ciphertext` text;
--> statement-breakpoint
ALTER TABLE `ocp_environments` ADD `handshake_secret_prefix` text;
--> statement-breakpoint
ALTER TABLE `ocp_environments` ADD `strict_origin` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `ocp_sessions` ADD `active_time_ms` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `ocp_sessions` ADD `app_version` text;
--> statement-breakpoint
ALTER TABLE `ocp_sessions` ADD `experiments_json` text;
--> statement-breakpoint
CREATE TABLE `ocp_daily_custom_events` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`day` text NOT NULL,
	`event_name` text NOT NULL,
	`category` text DEFAULT 'general' NOT NULL,
	`path` text NOT NULL,
	`device_category` text DEFAULT 'unknown' NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`value_sum` integer DEFAULT 0 NOT NULL,
	`props_sample_json` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`environment_id`) REFERENCES `ocp_environments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_daily_custom_events_uidx` ON `ocp_daily_custom_events` (`environment_id`,`day`,`event_name`,`path`,`device_category`);
--> statement-breakpoint
CREATE INDEX `ocp_daily_custom_events_biz_day_idx` ON `ocp_daily_custom_events` (`org_id`,`business_id`,`day`);
--> statement-breakpoint
CREATE TABLE `ocp_deployments` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`app_version` text NOT NULL,
	`sdk_version` text NOT NULL,
	`git_sha` text,
	`manifest_hash` text,
	`source` text DEFAULT 'handshake' NOT NULL,
	`deployed_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`environment_id`) REFERENCES `ocp_environments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ocp_deployments_biz_env_idx` ON `ocp_deployments` (`org_id`,`business_id`,`environment_id`,`deployed_at`);
