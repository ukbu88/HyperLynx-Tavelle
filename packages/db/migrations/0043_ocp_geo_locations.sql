ALTER TABLE `ocp_sessions` ADD `country_code` text;
--> statement-breakpoint
ALTER TABLE `ocp_sessions` ADD `region_code` text;
--> statement-breakpoint
ALTER TABLE `ocp_sessions` ADD `region_name` text;
--> statement-breakpoint
ALTER TABLE `ocp_sessions` ADD `city` text;
--> statement-breakpoint
ALTER TABLE `ocp_sessions` ADD `postal_code` text;
--> statement-breakpoint
CREATE TABLE `ocp_daily_geo_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`day` text NOT NULL,
	`country_code` text DEFAULT 'unknown' NOT NULL,
	`region_code` text DEFAULT '' NOT NULL,
	`region_name` text DEFAULT '' NOT NULL,
	`city` text DEFAULT '' NOT NULL,
	`postal_code` text DEFAULT '' NOT NULL,
	`sessions` integer DEFAULT 0 NOT NULL,
	`pageviews` integer DEFAULT 0 NOT NULL,
	`intent_clicks` integer DEFAULT 0 NOT NULL,
	`conversions` integer DEFAULT 0 NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`environment_id`) REFERENCES `ocp_environments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_daily_geo_metrics_env_day_geo_uidx` ON `ocp_daily_geo_metrics` (`environment_id`,`day`,`country_code`,`region_code`,`city`,`postal_code`);
--> statement-breakpoint
CREATE INDEX `ocp_daily_geo_metrics_org_biz_day_idx` ON `ocp_daily_geo_metrics` (`org_id`,`business_id`,`day`);
