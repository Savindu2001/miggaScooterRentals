-- Scooter upgrades: service reminders, GPS, partner owner page, seasonal prices, promo codes,
-- document expiry checks, reminders, online advance payment (PayHere).

ALTER TABLE vehicles ADD COLUMN odometer INTEGER NOT NULL DEFAULT 0;            -- last known km (from inspections)
ALTER TABLE vehicles ADD COLUMN service_interval_km INTEGER NOT NULL DEFAULT 2000;
ALTER TABLE vehicles ADD COLUMN last_service_km INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vehicles ADD COLUMN last_service_on TEXT;
ALTER TABLE vehicles ADD COLUMN gps_imei TEXT NOT NULL DEFAULT '';
ALTER TABLE vehicles ADD COLUMN gps_link TEXT NOT NULL DEFAULT '';               -- tracking page (e.g. SinoTrack web / Traccar)
ALTER TABLE vehicles ADD COLUMN owner_token TEXT;                               -- partner owner's private page

CREATE TABLE service_log (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
  km INTEGER NOT NULL,
  serviced_on TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  cost INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_service_log ON service_log(vehicle_id);

-- Yearly seasons, e.g. high season 12-15 → 03-31 (+20%). pct can be negative for low season.
CREATE TABLE seasons (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  start_md TEXT NOT NULL,   -- 'MM-DD'
  end_md TEXT NOT NULL,     -- 'MM-DD' (may wrap over the new year)
  pct INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE promo_codes (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  pct INTEGER NOT NULL DEFAULT 0,          -- percent off
  amount INTEGER NOT NULL DEFAULT 0,       -- or a fixed LKR amount off
  applies_to TEXT NOT NULL DEFAULT 'all' CHECK (applies_to IN ('scooter','experience','all')),
  valid_from TEXT,                          -- 'YYYY-MM-DD' (optional)
  valid_to TEXT,
  max_uses INTEGER,                          -- NULL = unlimited
  used INTEGER NOT NULL DEFAULT 0,
  partner TEXT NOT NULL DEFAULT '',          -- e.g. the hotel that gives out this code
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE bookings ADD COLUMN licence_expiry TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN idp_expiry TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN promo_code TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN discount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN pickup_reminder_sent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN return_reminder_sent INTEGER NOT NULL DEFAULT 0;

ALTER TABLE payments ADD COLUMN ext_ref TEXT;     -- e.g. PayHere payment_id (prevents double counting)
CREATE UNIQUE INDEX idx_payments_ext_ref ON payments(ext_ref) WHERE ext_ref IS NOT NULL;

INSERT OR IGNORE INTO settings (key, value) VALUES
 ('advance_days', '1'),          -- online advance = this many days of rent
 ('online_fee_pct', '3.5'),      -- fee added to online card payments
 ('repeat_discount_pct', '0'),   -- automatic discount for returning guests (0 = off)
 ('service_warn_km', '200');     -- warn this many km before a service is due

INSERT INTO seasons (name, start_md, end_md, pct, active) VALUES ('High season', '12-15', '03-31', 0, 0);
