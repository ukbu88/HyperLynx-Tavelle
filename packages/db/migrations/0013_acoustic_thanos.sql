CREATE TABLE `customer_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`business_id` text NOT NULL,
	`client_id` text NOT NULL,
	`author_kind` text NOT NULL,
	`author_user_id` text,
	`author_name` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`file_id` text,
	`about_kind` text,
	`about_id` text,
	`about_label` text,
	`request_status` text,
	`linked_kind` text,
	`linked_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`file_id`) REFERENCES `customer_files`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `customer_messages_client_idx` ON `customer_messages` (`business_id`,`client_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `customer_messages_request_idx` ON `customer_messages` (`business_id`,`request_status`);--> statement-breakpoint
-- The old one-off requests become the start of each customer's conversation.
INSERT INTO `customer_messages` (`id`, `org_id`, `business_id`, `client_id`, `author_kind`, `author_user_id`, `author_name`, `body`, `created_at`)
SELECT `id`, `org_id`, `business_id`, `client_id`, 'customer', `author_user_id`, `author_name`, `body`, `created_at`
FROM `customer_requests`;
--> statement-breakpoint
INSERT INTO `customer_messages` (`id`, `org_id`, `business_id`, `client_id`, `author_kind`, `author_user_id`, `author_name`, `body`, `created_at`)
SELECT r.`id` || '-reply', r.`org_id`, r.`business_id`, r.`client_id`, 'staff', r.`replied_by_user_id`, COALESCE(u.`name`, ''), r.`reply`, COALESCE(r.`replied_at`, r.`created_at` + 1)
FROM `customer_requests` r
LEFT JOIN `user` u ON u.`id` = r.`replied_by_user_id`
WHERE r.`reply` IS NOT NULL AND r.`reply` <> '';
