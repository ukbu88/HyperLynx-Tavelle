CREATE TABLE `ocp_research_cache` (
	`query_hash` text PRIMARY KEY NOT NULL,
	`sanitized_query` text NOT NULL,
	`topic` text NOT NULL,
	`sources_json` text DEFAULT '[]' NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL
);--> statement-breakpoint
CREATE INDEX `ocp_research_cache_expires_idx` ON `ocp_research_cache` (`expires_at`);--> statement-breakpoint
CREATE TABLE `ocp_research_records` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text,
	`investigation_id` text,
	`provider` text NOT NULL,
	`query_hash` text NOT NULL,
	`sanitized_query` text NOT NULL,
	`topic` text NOT NULL,
	`search_depth` text NOT NULL,
	`sources_json` text DEFAULT '[]' NOT NULL,
	`cache_hit` integer DEFAULT 0 NOT NULL,
	`latency_ms` integer DEFAULT 0 NOT NULL,
	`estimated_cost_micro_usd` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `ocp_research_records_org_inv_idx` ON `ocp_research_records` (`org_id`,`investigation_id`);--> statement-breakpoint
CREATE INDEX `ocp_research_records_org_created_idx` ON `ocp_research_records` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `ocp_system2_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`investigation_id` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`input_hash` text NOT NULL,
	`outcome_kind` text NOT NULL,
	`result_json` text NOT NULL,
	`research_used` integer DEFAULT 0 NOT NULL,
	`research_record_ids_json` text DEFAULT '[]' NOT NULL,
	`tokens_in` integer DEFAULT 0 NOT NULL,
	`tokens_out` integer DEFAULT 0 NOT NULL,
	`estimated_cost_micro_usd` integer DEFAULT 0 NOT NULL,
	`latency_ms` integer DEFAULT 0 NOT NULL,
	`cached` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `ocp_system2_runs_org_inv_idx` ON `ocp_system2_runs` (`org_id`,`investigation_id`);--> statement-breakpoint
CREATE INDEX `ocp_system2_runs_org_hash_idx` ON `ocp_system2_runs` (`org_id`,`input_hash`);--> statement-breakpoint
CREATE TABLE `ocp_decisions` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text,
	`investigation_id` text,
	`system2_run_id` text,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`status` text NOT NULL,
	`action_type` text NOT NULL,
	`target_id` text,
	`proposed_payload_json` text DEFAULT '{}' NOT NULL,
	`execution_scope` text NOT NULL,
	`action_revision_hash` text NOT NULL,
	`approved_revision_hash` text,
	`approved_by` text,
	`approved_at` integer,
	`approval_expires_at` integer,
	`required_permissions_json` text DEFAULT '[]' NOT NULL,
	`evidence_citations_json` text DEFAULT '[]' NOT NULL,
	`hypothesis` text NOT NULL,
	`expected_benefit` text NOT NULL,
	`uncertainty` text NOT NULL,
	`potential_drawbacks_json` text DEFAULT '[]' NOT NULL,
	`baseline_metrics_json` text DEFAULT '{}' NOT NULL,
	`success_metrics_json` text DEFAULT '[]' NOT NULL,
	`guardrail_metrics_json` text DEFAULT '[]' NOT NULL,
	`rollback_policy_json` text DEFAULT '{}' NOT NULL,
	`scheduled_for` integer,
	`superseded_by_decision_id` text,
	`audit_log_json` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `ocp_decisions_org_status_idx` ON `ocp_decisions` (`org_id`,`status`);--> statement-breakpoint
CREATE INDEX `ocp_decisions_org_biz_status_idx` ON `ocp_decisions` (`org_id`,`business_id`,`status`);--> statement-breakpoint
CREATE TABLE `ocp_decision_executions` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`decision_id` text NOT NULL,
	`action_revision_hash` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`action_type` text NOT NULL,
	`adapter_name` text NOT NULL,
	`execution_mode` text NOT NULL,
	`status` text NOT NULL,
	`preflight_checks_json` text DEFAULT '[]' NOT NULL,
	`result_summary` text DEFAULT '' NOT NULL,
	`rollback_snapshot_json` text,
	`error_message` text,
	`executed_by` text NOT NULL,
	`executed_at` integer NOT NULL,
	`rolled_back_at` integer,
	`rollback_reason` text,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_decision_executions_idem_uidx` ON `ocp_decision_executions` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `ocp_decision_executions_org_dec_idx` ON `ocp_decision_executions` (`org_id`,`decision_id`);--> statement-breakpoint
CREATE TABLE `ocp_experiments` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`environment_id` text,
	`decision_id` text,
	`name` text NOT NULL,
	`hypothesis` text NOT NULL,
	`status` text NOT NULL,
	`control_variant` text DEFAULT 'control' NOT NULL,
	`treatment_variants_json` text DEFAULT '[]' NOT NULL,
	`allocation_json` text DEFAULT '{}' NOT NULL,
	`primary_metric` text NOT NULL,
	`guardrail_metrics_json` text DEFAULT '[]' NOT NULL,
	`min_sample_per_variant` integer DEFAULT 100 NOT NULL,
	`min_duration_days` integer DEFAULT 7 NOT NULL,
	`evaluation_window_days` integer DEFAULT 14 NOT NULL,
	`alpha` real DEFAULT 0.05 NOT NULL,
	`baseline_metrics_json` text DEFAULT '{}' NOT NULL,
	`latest_stats_json` text,
	`started_at` integer,
	`ended_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `ocp_experiments_org_biz_status_idx` ON `ocp_experiments` (`org_id`,`business_id`,`status`);--> statement-breakpoint
CREATE TABLE `ocp_experiment_exposures` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`experiment_id` text NOT NULL,
	`session_key` text NOT NULL,
	`variant` text NOT NULL,
	`converted` integer DEFAULT 0 NOT NULL,
	`exposed_at` integer NOT NULL,
	`converted_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_experiment_exposures_exp_sess_uidx` ON `ocp_experiment_exposures` (`experiment_id`,`session_key`);--> statement-breakpoint
CREATE TABLE `ocp_outcome_evaluations` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`decision_id` text NOT NULL,
	`experiment_id` text,
	`window_days` integer NOT NULL,
	`methodology` text NOT NULL,
	`causal_strength` text NOT NULL,
	`verdict` text NOT NULL,
	`summary` text NOT NULL,
	`before_metrics_json` text DEFAULT '{}' NOT NULL,
	`after_metrics_json` text DEFAULT '{}' NOT NULL,
	`deltas_json` text DEFAULT '{}' NOT NULL,
	`stats_json` text,
	`confound_notes_json` text DEFAULT '[]' NOT NULL,
	`delayed_outcomes_pending` integer DEFAULT 0 NOT NULL,
	`unexpected_negative_effects_json` text DEFAULT '[]' NOT NULL,
	`reproducible_inputs_json` text DEFAULT '{}' NOT NULL,
	`evaluated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `ocp_outcome_evaluations_org_dec_idx` ON `ocp_outcome_evaluations` (`org_id`,`decision_id`);--> statement-breakpoint
CREATE TABLE `ocp_business_knowledge` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text,
	`scope` text NOT NULL,
	`epistemic_status` text NOT NULL,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`hypothesis` text,
	`decision_id` text,
	`evaluation_id` text,
	`evidence_quality` text NOT NULL,
	`limitations_json` text DEFAULT '[]' NOT NULL,
	`applicable_industry` text,
	`applicable_workflow` text,
	`superseded_by_knowledge_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `ocp_business_knowledge_org_biz_status_idx` ON `ocp_business_knowledge` (`org_id`,`business_id`,`epistemic_status`);--> statement-breakpoint
CREATE INDEX `ocp_business_knowledge_org_scope_status_idx` ON `ocp_business_knowledge` (`org_id`,`scope`,`epistemic_status`);--> statement-breakpoint
CREATE TABLE `ocp_provider_configs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`provider` text NOT NULL,
	`mode` text NOT NULL,
	`model` text,
	`daily_call_limit` integer DEFAULT 0 NOT NULL,
	`daily_token_limit` integer DEFAULT 0 NOT NULL,
	`daily_cost_micro_usd_limit` integer DEFAULT 0 NOT NULL,
	`timeout_ms` integer DEFAULT 15000 NOT NULL,
	`cache_ttl_minutes` integer DEFAULT 360 NOT NULL,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ocp_provider_configs_org_provider_uidx` ON `ocp_provider_configs` (`org_id`,`provider`);
