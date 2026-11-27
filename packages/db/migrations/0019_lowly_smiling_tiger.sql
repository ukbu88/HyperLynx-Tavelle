ALTER TABLE `projects` ADD `agreed_cents` integer;--> statement-breakpoint
ALTER TABLE `projects` ADD `deposit_cents` integer;--> statement-breakpoint
ALTER TABLE `projects` ADD `final_invoice_handled_at` integer;--> statement-breakpoint
ALTER TABLE `projects` ADD `ending` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `handover_note` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `handover_url` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `handover_file_ids` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `handed_over_at` integer;