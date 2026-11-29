-- Strict scooter availability: blocked periods, turnaround buffer, shop hours, booking hold time.
CREATE TABLE vehicle_blocks (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_vehicle_blocks ON vehicle_blocks(vehicle_id, start_at);
INSERT OR IGNORE INTO settings (key, value) VALUES
 ('turnaround_min', '60'),     -- free time between two rentals (check, clean, refuel)
 ('hold_minutes', '60'),       -- how long an unfinished online booking holds the scooter
 ('min_notice_min', '60'),     -- earliest online pickup = now + this
 ('shop_open', '07:00'),
 ('shop_close', '20:00');
