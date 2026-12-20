ALTER TABLE `topics` ADD COLUMN `content_mode` text DEFAULT 'both' NOT NULL CHECK (`content_mode` IN ('both', 'cards', 'stickies'));
