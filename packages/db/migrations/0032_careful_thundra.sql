CREATE TABLE `content_items` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`repair_record_id` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`fault_description` text NOT NULL,
	`work_summary` text NOT NULL,
	`outcome_summary` text NOT NULL,
	`device_category` text NOT NULL,
	`service_categories` text DEFAULT '[]' NOT NULL,
	`seo_title` text DEFAULT '' NOT NULL,
	`seo_description` text DEFAULT '' NOT NULL,
	`search_keywords` text DEFAULT '[]' NOT NULL,
	`selected_media` text DEFAULT '[]' NOT NULL,
	`privacy_flags` text DEFAULT '[]' NOT NULL,
	`privacy_reviewed` integer DEFAULT false NOT NULL,
	`generated_by_model` text,
	`generated_at` integer,
	`approved_by_user_id` text,
	`approved_at` integer,
	`rejection_reason` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`repair_record_id`) REFERENCES `repair_records`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`approved_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `content_items_biz_status_idx` ON `content_items` (`org_id`,`business_id`,`status`,`updated_at`);--> statement-breakpoint
CREATE INDEX `content_items_repair_idx` ON `content_items` (`repair_record_id`);--> statement-breakpoint
CREATE TABLE `publications` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`content_item_id` text NOT NULL,
	`website_connection_id` text NOT NULL,
	`action` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`idempotency_key` text NOT NULL,
	`external_id` text,
	`live_url` text,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`last_attempt_at` integer,
	`last_http_status` integer,
	`last_error` text,
	`payload_hash` text,
	`published_by_user_id` text,
	`published_at` integer,
	`unpublished_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`content_item_id`) REFERENCES `content_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`website_connection_id`) REFERENCES `website_connections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`published_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `publications_biz_content_idx` ON `publications` (`org_id`,`business_id`,`content_item_id`);--> statement-breakpoint
CREATE INDEX `publications_connection_idx` ON `publications` (`website_connection_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `publications_idempotency_uidx` ON `publications` (`idempotency_key`);--> statement-breakpoint
CREATE TABLE `repair_media` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`repair_record_id` text NOT NULL,
	`role` text DEFAULT 'before' NOT NULL,
	`file_name` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`r2_key` text NOT NULL,
	`sha256` text,
	`uploaded_by_user_id` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`repair_record_id`) REFERENCES `repair_records`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uploaded_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `repair_media_record_idx` ON `repair_media` (`org_id`,`business_id`,`repair_record_id`);--> statement-breakpoint
CREATE TABLE `repair_records` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`technician_user_id` text,
	`technician_name` text NOT NULL,
	`capture_source` text DEFAULT 'web_mobile' NOT NULL,
	`device_category` text NOT NULL,
	`manufacturer` text NOT NULL,
	`model` text NOT NULL,
	`reported_fault` text NOT NULL,
	`diagnosis_and_repair` text NOT NULL,
	`repair_outcome` text NOT NULL,
	`technician_notes` text DEFAULT '' NOT NULL,
	`submitted_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`technician_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `repair_records_biz_submitted_idx` ON `repair_records` (`org_id`,`business_id`,`submitted_at`);--> statement-breakpoint
CREATE TABLE `website_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`name` text NOT NULL,
	`endpoint_url` text NOT NULL,
	`protocol_version` text DEFAULT '2026-01' NOT NULL,
	`credential_prefix` text NOT NULL,
	`credential_hash` text NOT NULL,
	`credential_ciphertext` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_by_user_id` text,
	`revoked_at` integer,
	`last_success_at` integer,
	`last_error` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `website_connections_biz_status_idx` ON `website_connections` (`org_id`,`business_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `website_connections_cred_hash_uidx` ON `website_connections` (`credential_hash`);