CREATE TABLE `notebook_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`home_name` text DEFAULT 'Home' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
