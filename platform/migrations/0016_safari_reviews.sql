-- Real Google reviews of Migga Wild Jeep Safari (copied from the Google listing, Dec 2026)
-- and the safari listing's own rating, review count and share link.
INSERT INTO reviews (author, rating, text, review_date, source, link, business, sort)
SELECT * FROM (VALUES
  ('Damindu Jayathilaka', 5, 'Amazing safari experience at Minneriya! The whole journey was incredible, with beautiful nature, amazing wildlife, and unforgettable moments. Everything was well organized, and we truly enjoyed every minute of the safari. Highly recommended for anyone visiting Minneriya! ❤️', 'Sep 2026', 'Google', 'https://share.google/xnLyYB75Wyvgo9f1J', 'safari', 0),
  ('Nora Royo Iturrioz', 5, 'The safari was amazing! Super quiet and we got to see elephants so close 🩵 perfect experience', 'Sep 2026', 'Google', 'https://share.google/xnLyYB75Wyvgo9f1J', 'safari', 1),
  ('Sajith Bandara', 5, 'Best Jeep Safari Ever.', 'Sep 2026', 'Google', 'https://share.google/xnLyYB75Wyvgo9f1J', 'safari', 2),
  ('sansavi 12', 5, 'Best safari service', 'Sep 2026', 'Google', 'https://share.google/xnLyYB75Wyvgo9f1J', 'safari', 3)
) AS v
WHERE NOT EXISTS (SELECT 1 FROM reviews WHERE business = 'safari' AND source = 'Google' AND author = 'Damindu Jayathilaka');

INSERT INTO settings (key, value) VALUES
  ('safari_place_id', 'ChIJ28vdPQCl_DoRuR3sXju1irU'),
  ('safari_rating', '5.0'),
  ('safari_review_count', '4'),
  ('safari_review_link', 'https://share.google/xnLyYB75Wyvgo9f1J')
ON CONFLICT(key) DO NOTHING;
