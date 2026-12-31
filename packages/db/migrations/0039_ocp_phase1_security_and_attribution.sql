CREATE TABLE `ocp_handshake_replays` (
	`replay_key` text PRIMARY KEY NOT NULL,
	`environment_id` text,
	`credential_scope` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL
);--> statement-breakpoint
CREATE INDEX `ocp_handshake_replays_expires_idx` ON `ocp_handshake_replays` (`expires_at`);--> statement-breakpoint
CREATE TABLE `ocp_daily_intent_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`day` text NOT NULL,
	`intent_category` text NOT NULL,
	`intent_name` text NOT NULL,
	`path` text NOT NULL,
	`device_category` text DEFAULT 'unknown' NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`environment_id`) REFERENCES `ocp_environments`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_daily_intent_metrics_uidx` ON `ocp_daily_intent_metrics` (`environment_id`,`day`,`intent_category`,`intent_name`,`path`,`device_category`);--> statement-breakpoint
CREATE INDEX `ocp_daily_intent_metrics_biz_day_idx` ON `ocp_daily_intent_metrics` (`org_id`,`business_id`,`day`);--> statement-breakpoint
ALTER TABLE `ocp_lead_attributions` ADD COLUMN `experiments_json` text;--> statement-breakpoint
ALTER TABLE `ocp_lead_attributions` ADD COLUMN `app_version` text;--> statement-breakpoint
ALTER TABLE `ocp_lead_attributions` ADD COLUMN `deployment_id` text;--> statement-breakpoint
ALTER TABLE `ocp_events_raw` ADD COLUMN `event_authority` text DEFAULT 'browser_observed' NOT NULL;
