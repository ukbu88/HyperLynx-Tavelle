CREATE TABLE `ocp_blueprints` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`app_id` text NOT NULL,
	`app_version` text NOT NULL,
	`git_sha` text,
	`schema_version` text DEFAULT '1.0' NOT NULL,
	`content_hash` text NOT NULL,
	`blueprint_json` text NOT NULL,
	`summary_json` text NOT NULL,
	`page_count` integer DEFAULT 0 NOT NULL,
	`section_count` integer DEFAULT 0 NOT NULL,
	`interaction_count` integer DEFAULT 0 NOT NULL,
	`funnel_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`environment_id`) REFERENCES `ocp_environments`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_blueprints_env_hash_uidx` ON `ocp_blueprints` (`environment_id`,`content_hash`);--> statement-breakpoint
CREATE INDEX `ocp_blueprints_biz_env_created_idx` ON `ocp_blueprints` (`org_id`,`business_id`,`environment_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `ocp_daily_form_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`day` text NOT NULL,
	`form_id` text NOT NULL,
	`path` text NOT NULL,
	`device_category` text DEFAULT 'unknown' NOT NULL,
	`starts` integer DEFAULT 0 NOT NULL,
	`submit_attempts` integer DEFAULT 0 NOT NULL,
	`validation_errors` integer DEFAULT 0 NOT NULL,
	`abandons` integer DEFAULT 0 NOT NULL,
	`last_focused_fields_json` text DEFAULT '{}' NOT NULL,
	`error_fields_json` text DEFAULT '{}' NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`environment_id`) REFERENCES `ocp_environments`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_daily_form_metrics_uidx` ON `ocp_daily_form_metrics` (`environment_id`,`day`,`form_id`,`path`,`device_category`);--> statement-breakpoint
CREATE INDEX `ocp_daily_form_metrics_biz_day_idx` ON `ocp_daily_form_metrics` (`org_id`,`business_id`,`day`);--> statement-breakpoint
CREATE TABLE `ocp_daily_cta_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`day` text NOT NULL,
	`target_id` text NOT NULL,
	`section_id` text DEFAULT '' NOT NULL,
	`intent` text DEFAULT '' NOT NULL,
	`path` text NOT NULL,
	`device_category` text DEFAULT 'unknown' NOT NULL,
	`impressions` integer DEFAULT 0 NOT NULL,
	`clicks` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`environment_id`) REFERENCES `ocp_environments`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_daily_cta_metrics_uidx` ON `ocp_daily_cta_metrics` (`environment_id`,`day`,`target_id`,`section_id`,`path`,`device_category`);--> statement-breakpoint
CREATE INDEX `ocp_daily_cta_metrics_biz_day_idx` ON `ocp_daily_cta_metrics` (`org_id`,`business_id`,`day`);--> statement-breakpoint
CREATE TABLE `ocp_daily_media_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`day` text NOT NULL,
	`media_id` text NOT NULL,
	`section_id` text DEFAULT '' NOT NULL,
	`path` text NOT NULL,
	`device_category` text DEFAULT 'unknown' NOT NULL,
	`plays` integer DEFAULT 0 NOT NULL,
	`progress_25` integer DEFAULT 0 NOT NULL,
	`progress_50` integer DEFAULT 0 NOT NULL,
	`progress_75` integer DEFAULT 0 NOT NULL,
	`progress_100` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`environment_id`) REFERENCES `ocp_environments`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_daily_media_metrics_uidx` ON `ocp_daily_media_metrics` (`environment_id`,`day`,`media_id`,`section_id`,`path`,`device_category`);--> statement-breakpoint
CREATE INDEX `ocp_daily_media_metrics_biz_day_idx` ON `ocp_daily_media_metrics` (`org_id`,`business_id`,`day`);--> statement-breakpoint
CREATE TABLE `ocp_daily_navigation_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`day` text NOT NULL,
	`from_path` text NOT NULL,
	`to_path` text NOT NULL,
	`nav_region` text DEFAULT 'inline' NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`device_category` text DEFAULT 'unknown' NOT NULL,
	`clicks` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`environment_id`) REFERENCES `ocp_environments`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_daily_navigation_metrics_uidx` ON `ocp_daily_navigation_metrics` (`environment_id`,`day`,`from_path`,`to_path`,`nav_region`,`device_category`);--> statement-breakpoint
CREATE INDEX `ocp_daily_navigation_metrics_biz_day_idx` ON `ocp_daily_navigation_metrics` (`org_id`,`business_id`,`day`);--> statement-breakpoint
CREATE TABLE `ocp_business_contexts` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text DEFAULT '' NOT NULL,
	`context_json` text NOT NULL,
	`updated_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_business_contexts_scope_uidx` ON `ocp_business_contexts` (`org_id`,`business_id`,`environment_id`);--> statement-breakpoint
ALTER TABLE `ocp_deployments` ADD COLUMN `blueprint_id` text;--> statement-breakpoint
ALTER TABLE `ocp_deployments` ADD COLUMN `blueprint_hash` text;--> statement-breakpoint
ALTER TABLE `ocp_sessions` ADD COLUMN `deployment_id` text;--> statement-breakpoint
ALTER TABLE `ocp_sessions` ADD COLUMN `events_summary_json` text;--> statement-breakpoint
ALTER TABLE `ocp_events_raw` ADD COLUMN `is_late` integer DEFAULT 0 NOT NULL;
