ALTER TABLE `businesses` ADD `inbound_lead_token` text;--> statement-breakpoint
CREATE UNIQUE INDEX `businesses_inbound_lead_token_uidx` ON `businesses` (`inbound_lead_token`);--> statement-breakpoint
ALTER TABLE `customer_signoffs` ADD `public_token` text;--> statement-breakpoint
CREATE UNIQUE INDEX `customer_signoffs_public_token_uidx` ON `customer_signoffs` (`public_token`);