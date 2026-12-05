CREATE TABLE `audit_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`summary` text NOT NULL,
	`changes` text NOT NULL,
	`actor` text NOT NULL,
	`occurred_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_audit_entries_entity` ON `audit_entries` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `ix_audit_entries_occurred_at` ON `audit_entries` (`occurred_at`);--> statement-breakpoint
CREATE TABLE `cards` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`programme_id` integer NOT NULL,
	`code` text NOT NULL,
	`status` text NOT NULL,
	`issued_at` text NOT NULL,
	`activated_at` text,
	`expires_on` text,
	`status_reason` text,
	`expired_on` text,
	`balance` real NOT NULL,
	FOREIGN KEY (`programme_id`) REFERENCES `programmes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_cards_code` ON `cards` (`code`);--> statement-breakpoint
CREATE INDEX `ix_cards_programme` ON `cards` (`programme_id`,`status`);--> statement-breakpoint
CREATE INDEX `ix_cards_expiry` ON `cards` (`status`,`expires_on`);--> statement-breakpoint
CREATE TABLE `ledger_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`card_id` integer NOT NULL,
	`kind` text NOT NULL,
	`amount` real NOT NULL,
	`balance_after` real NOT NULL,
	`occurred_at` text NOT NULL,
	`operation_key` text,
	`reference` text,
	`counterpart_card_id` integer,
	`refund_of` integer,
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`counterpart_card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_ledger_entries_card` ON `ledger_entries` (`card_id`,`id`);--> statement-breakpoint
CREATE INDEX `ix_ledger_entries_occurred_at` ON `ledger_entries` (`occurred_at`);--> statement-breakpoint
CREATE TABLE `money_operations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`key` text NOT NULL,
	`kind` text NOT NULL,
	`fingerprint` text NOT NULL,
	`response` text NOT NULL,
	`recorded_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_money_operations_key` ON `money_operations` (`key`);--> statement-breakpoint
CREATE TABLE `programmes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`expiry_months` integer NOT NULL,
	`min_load` real NOT NULL,
	`max_load` real NOT NULL,
	`max_balance` real NOT NULL,
	`low_balance_at` real NOT NULL,
	`is_active` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_programmes_code` ON `programmes` (`code`);