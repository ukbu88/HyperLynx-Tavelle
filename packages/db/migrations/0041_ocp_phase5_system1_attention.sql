CREATE TABLE `ocp_business_clusters` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`criteria_json` text DEFAULT '{}' NOT NULL,
	`min_cohort_size` integer DEFAULT 3 NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_business_clusters_org_slug_uidx` ON `ocp_business_clusters` (`org_id`,`slug`);--> statement-breakpoint
CREATE TABLE `ocp_monitoring_configs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scope_kind` text NOT NULL,
	`scope_target_id` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`cadences_json` text DEFAULT '[]' NOT NULL,
	`notification_policy_json` text DEFAULT '{}' NOT NULL,
	`budget_json` text DEFAULT '{}' NOT NULL,
	`updated_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_monitoring_configs_scope_uidx` ON `ocp_monitoring_configs` (`org_id`,`scope_kind`,`scope_target_id`);--> statement-breakpoint
CREATE TABLE `ocp_signals` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`scope_kind` text NOT NULL,
	`scope_target_id` text NOT NULL,
	`business_id` text,
	`environment_id` text,
	`cluster_id` text,
	`signal_code` text NOT NULL,
	`fingerprint` text NOT NULL,
	`evidence_hash` text NOT NULL,
	`category` text NOT NULL,
	`direction` text NOT NULL,
	`severity` text NOT NULL,
	`status` text NOT NULL,
	`priority_score` real NOT NULL,
	`commercial_relevance` real NOT NULL,
	`confidence` real NOT NULL,
	`urgency` real NOT NULL,
	`estimated_impact` real NOT NULL,
	`human_effort_required` real NOT NULL,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`observation_window_json` text NOT NULL,
	`evidence_json` text DEFAULT '[]' NOT NULL,
	`data_quality_json` text NOT NULL,
	`group_id` text,
	`is_new_issue` integer DEFAULT 1 NOT NULL,
	`investigation_eligible` integer DEFAULT 0 NOT NULL,
	`system1_summary_json` text,
	`dismissal_reason` text,
	`suppression_reason` text,
	`snoozed_until` integer,
	`occurrence_count` integer DEFAULT 1 NOT NULL,
	`material_change_count` integer DEFAULT 0 NOT NULL,
	`first_seen_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`resolved_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_signals_scope_fp_uidx` ON `ocp_signals` (`org_id`,`scope_kind`,`scope_target_id`,`fingerprint`);--> statement-breakpoint
CREATE INDEX `ocp_signals_org_status_prio_idx` ON `ocp_signals` (`org_id`,`status`,`priority_score`);--> statement-breakpoint
CREATE INDEX `ocp_signals_org_biz_status_idx` ON `ocp_signals` (`org_id`,`business_id`,`status`);--> statement-breakpoint
CREATE TABLE `ocp_signal_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`group_key` text NOT NULL,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`category` text NOT NULL,
	`severity` text NOT NULL,
	`priority_score` real NOT NULL,
	`affected_business_ids_json` text DEFAULT '[]' NOT NULL,
	`affected_business_names_json` text DEFAULT '[]' NOT NULL,
	`signal_ids_json` text DEFAULT '[]' NOT NULL,
	`member_count` integer DEFAULT 1 NOT NULL,
	`status` text NOT NULL,
	`first_seen_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_signal_groups_org_key_uidx` ON `ocp_signal_groups` (`org_id`,`group_key`);--> statement-breakpoint
CREATE TABLE `ocp_investigations` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`triggering_signal_id` text,
	`group_id` text,
	`status` text NOT NULL,
	`priority_score` real NOT NULL,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`affected_business_ids_json` text DEFAULT '[]' NOT NULL,
	`affected_website_ids_json` text DEFAULT '[]' NOT NULL,
	`supporting_metrics_json` text DEFAULT '[]' NOT NULL,
	`observation_period_json` text NOT NULL,
	`relevant_blueprint_content_json` text DEFAULT '{}' NOT NULL,
	`relevant_business_objectives_json` text DEFAULT '[]' NOT NULL,
	`data_limitations_json` text DEFAULT '[]' NOT NULL,
	`related_finding_ids_json` text DEFAULT '[]' NOT NULL,
	`suggested_questions_json` text DEFAULT '[]' NOT NULL,
	`external_research_useful` integer DEFAULT 0 NOT NULL,
	`external_research_topics_json` text DEFAULT '[]' NOT NULL,
	`recommended_system2_provider` text DEFAULT 'gemini' NOT NULL,
	`system1_classification` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `ocp_investigations_org_status_prio_idx` ON `ocp_investigations` (`org_id`,`status`,`priority_score`);--> statement-breakpoint
CREATE INDEX `ocp_investigations_org_trigger_idx` ON `ocp_investigations` (`org_id`,`triggering_signal_id`);--> statement-breakpoint
CREATE TABLE `ocp_monitoring_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`scope_kind` text NOT NULL,
	`scope_target_id` text NOT NULL,
	`cadence` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 1 NOT NULL,
	`max_attempts` integer DEFAULT 3 NOT NULL,
	`next_retry_at` integer,
	`checkpoint_json` text DEFAULT '{"completedBusinessIds":[]}' NOT NULL,
	`checks_run` integer DEFAULT 0 NOT NULL,
	`signals_detected` integer DEFAULT 0 NOT NULL,
	`model_calls` integer DEFAULT 0 NOT NULL,
	`cache_hits` integer DEFAULT 0 NOT NULL,
	`deterministic_skips` integer DEFAULT 0 NOT NULL,
	`error_message` text,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_monitoring_jobs_dedupe_uidx` ON `ocp_monitoring_jobs` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `ocp_monitoring_jobs_org_created_idx` ON `ocp_monitoring_jobs` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `ocp_system1_cache` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`evidence_hash` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`assessment_json` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_system1_cache_uidx` ON `ocp_system1_cache` (`org_id`,`evidence_hash`,`provider`,`model`);--> statement-breakpoint
CREATE INDEX `ocp_system1_cache_expires_idx` ON `ocp_system1_cache` (`expires_at`);--> statement-breakpoint
CREATE TABLE `ocp_inference_usage_daily` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text DEFAULT '' NOT NULL,
	`day` text NOT NULL,
	`model_calls` integer DEFAULT 0 NOT NULL,
	`cache_hits` integer DEFAULT 0 NOT NULL,
	`deterministic_skips` integer DEFAULT 0 NOT NULL,
	`fallback_calls` integer DEFAULT 0 NOT NULL,
	`budget_blocked_calls` integer DEFAULT 0 NOT NULL,
	`tokens_used` integer DEFAULT 0 NOT NULL,
	`estimated_cost_micro_usd` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_inference_usage_daily_uidx` ON `ocp_inference_usage_daily` (`org_id`,`business_id`,`day`);