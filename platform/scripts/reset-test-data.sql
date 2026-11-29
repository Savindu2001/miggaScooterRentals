-- Clears all TEST activity (bookings, payments, photos records, expenses, logs)
-- and KEEPS your setup: logins, scooters, prices, settings, agreement, safari & tours,
-- extras, damage list, seasons and promo codes.
-- Run:  npx wrangler d1 execute migga --remote --file scripts/reset-test-data.sql
PRAGMA defer_foreign_keys = ON;
DELETE FROM inspection_photos;
DELETE FROM inspections;
DELETE FROM booking_extras;
DELETE FROM documents;
DELETE FROM charges;
DELETE FROM payments;
DELETE FROM extensions;
DELETE FROM driver_ledger;
DELETE FROM expenses;
DELETE FROM service_log;
DELETE FROM vehicle_blocks;
DELETE FROM bookings;
DELETE FROM login_attempts;
DELETE FROM counters;                       -- booking numbers start again at 0001
UPDATE promo_codes SET used = 0;
UPDATE vehicles SET last_service_km = 0, last_service_on = NULL;
