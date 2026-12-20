ALTER TABLE `topics` ADD COLUMN `card_view` text DEFAULT 'deck' NOT NULL CHECK (`card_view` IN ('deck', 'grid'));
