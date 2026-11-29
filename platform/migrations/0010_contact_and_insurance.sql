-- Phone / WhatsApp editable in Admin → Prices & settings (wrangler.toml values are only the fallback).
INSERT OR IGNORE INTO settings (key, value) VALUES ('business_phone', '0761794522');
INSERT OR IGNORE INTO settings (key, value) VALUES ('whatsapp', '94761794522');

-- Insurance: third-party only, renter pays for damage, loss and injuries.
-- Creates a NEW agreement version (bookings already signed keep the version they signed).
-- Skipped if you already edited the insurance clause yourself.
INSERT INTO agreement_versions (title, body, active)
SELECT title,
  replace(replace(replace(body,
    '11. Damage, loss and theft. The Renter is responsible for any damage, theft or loss during the rental.',
    '11. Damage, loss and theft. The scooter has third-party insurance only, not full (comprehensive) insurance. The Renter is fully responsible for any damage to, theft or loss of the scooter during the rental.'),
    'the Renter pays its market value less any insurance payout.',
    'the Renter pays its market value.'),
    '14. Insurance. The scooter has third-party insurance as required in Sri Lanka. It does not cover the Renter''s injuries, medical costs, belongings or damage to the scooter. Personal travel insurance that covers motorcycle riding is strongly advised.',
    '14. Insurance and responsibility. The scooter has only the third-party insurance required by Sri Lankan law. Full (comprehensive) insurance is not available, because insurance companies in Sri Lanka do not offer it for scooters rented to foreign riders. Third-party insurance does not cover the Renter''s or passenger''s injuries, medical or hospital costs, belongings, or damage to or loss of the scooter; the Renter pays these personally. The Owner only rents the scooter after checking the Renter''s licence and permits, and is not responsible for accidents, injuries, damage, losses or costs that happen while the Renter is using the scooter, except where the law does not allow this to be excluded. The Renter is strongly advised to have travel insurance that covers riding a scooter or motorcycle.')
  || char(10) || 'I understand the scooter has third-party insurance only and that I pay personally for any damage, loss, injuries or costs during the rental.',
  1
FROM agreement_versions
WHERE active = 1 AND instr(body, '14. Insurance. The scooter has third-party insurance as required in Sri Lanka.') > 0
ORDER BY id DESC LIMIT 1;

UPDATE agreement_versions SET active = 0
WHERE active = 1 AND id < (SELECT MAX(id) FROM agreement_versions)
  AND EXISTS (SELECT 1 FROM agreement_versions WHERE id = (SELECT MAX(id) FROM agreement_versions) AND instr(body, '14. Insurance and responsibility.') > 0);
