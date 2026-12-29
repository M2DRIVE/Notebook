CREATE TABLE `folders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `folders_user_idx` ON `folders` (`user_id`);
--> statement-breakpoint
ALTER TABLE `topics` ADD `folder_id` integer REFERENCES `folders`(`id`) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX `topics_user_folder_idx` ON `topics` (`user_id`,`folder_id`);
--> statement-breakpoint
CREATE TABLE `notebook_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`home_name` text DEFAULT 'Home' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`home_sort_order` integer DEFAULT 0 NOT NULL
);
