-- Keep guest files for 30 days after the rental, then delete them from R2 automatically.
UPDATE settings SET value = '30' WHERE key = 'retention_days' AND value = '90';
-- Staff can keep a booking's files longer (damage claim, dispute).
ALTER TABLE bookings ADD COLUMN keep_files INTEGER NOT NULL DEFAULT 0;
-- Marks bookings whose files were cleaned, so staff see why photos are gone.
ALTER TABLE bookings ADD COLUMN files_deleted_at TEXT;
