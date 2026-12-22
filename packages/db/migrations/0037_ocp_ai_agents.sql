CREATE TABLE `ocp_daily_ai_agent_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`day` text NOT NULL,
	`path` text NOT NULL,
	`agent_name` text NOT NULL,
	`agent_operator` text NOT NULL,
	`agent_class` text NOT NULL,
	`detection_method` text NOT NULL,
	`confidence` text NOT NULL,
	`hits` integer DEFAULT 0 NOT NULL,
	`js_hits` integer DEFAULT 0 NOT NULL,
	`last_seen_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`environment_id`) REFERENCES `ocp_environments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_daily_ai_agent_metrics_uidx` ON `ocp_daily_ai_agent_metrics` (`environment_id`,`day`,`path`,`agent_name`,`agent_class`,`detection_method`);
--> statement-breakpoint
CREATE INDEX `ocp_daily_ai_agent_metrics_biz_day_idx` ON `ocp_daily_ai_agent_metrics` (`org_id`,`business_id`,`day`);
