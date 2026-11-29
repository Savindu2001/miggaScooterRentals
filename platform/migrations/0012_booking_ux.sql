-- Hotel delivery can be switched on/off in Admin → Prices & settings.
INSERT OR IGNORE INTO settings (key, value) VALUES ('delivery_enabled', '1');

-- Short-lived cache for Google reviews / photos (refreshed every few hours, never kept long-term).
CREATE TABLE api_cache (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Signed agreement PDF kept with the booking.
ALTER TABLE bookings ADD COLUMN agreement_pdf_key TEXT NOT NULL DEFAULT '';

-- Clause 1: some riders' own licence is accepted in Sri Lanka without the AAC/DMT permit (checked at pickup).
-- New agreement version, so bookings already signed keep the text they signed. Skipped if you edited clause 1.
INSERT INTO agreement_versions (title, body, active)
SELECT title, replace(body,
  'Riding without them is at the Renter''s own risk, including all fines.',
  'Riding without them is at the Renter''s own risk, including all fines. If the Renter says their own licence is valid for riding in Sri Lanka without these permits, the Owner checks it at pickup; the Renter confirms this is true and is fully responsible for any fines, costs or claims if it is not.'),
  1
FROM agreement_versions
WHERE active = 1 AND instr(body, 'Riding without them is at the Renter''s own risk, including all fines.') > 0
  AND instr(body, 'the Owner checks it at pickup') = 0
ORDER BY id DESC LIMIT 1;

UPDATE agreement_versions SET active = 0
WHERE active = 1 AND id < (SELECT MAX(id) FROM agreement_versions)
  AND EXISTS (SELECT 1 FROM agreement_versions WHERE id = (SELECT MAX(id) FROM agreement_versions) AND instr(body, 'the Owner checks it at pickup') > 0);
