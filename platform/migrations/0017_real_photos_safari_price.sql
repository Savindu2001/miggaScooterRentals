-- Real Migga photos (Dec 2026) replace the Wikimedia images on safaris and activities.
-- Safari pricing: USD 75 for the first guest + USD 10 per extra guest, one jeep per 7 guests, no group limit.
ALTER TABLE experiences ADD COLUMN extra_price INTEGER NOT NULL DEFAULT 0;
ALTER TABLE experiences ADD COLUMN currency TEXT NOT NULL DEFAULT 'LKR';
ALTER TABLE bookings ADD COLUMN jeeps INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN usd_total INTEGER NOT NULL DEFAULT 0;
INSERT INTO settings (key, value) VALUES ('usd_rate', '300') ON CONFLICT(key) DO NOTHING;
UPDATE experiences SET price = 75, extra_price = 10, currency = 'USD', price_per = 'person', max_pax = 7, capacity = 20 WHERE category = 'safari';
UPDATE experiences SET photo = '/img/safari/migga-safari-elephant-herd.webp', gallery = '/img/safari/migga-safari-elephant-herd.webp
/img/safari/migga-safari-guests-cheering-elephants.webp
/img/safari/migga-safari-rainbow-elephants.webp
/img/safari/migga-safari-jeep-front.webp
/img/safari/migga-safari-friends-in-jeep.webp
/img/safari/migga-safari-guest-elephant-herd.webp' WHERE slug = 'minneriya-jeep-safari';
UPDATE experiences SET photo = '/img/safari/migga-safari-guest-young-elephants.webp', gallery = '/img/safari/migga-safari-guest-young-elephants.webp
/img/safari/migga-safari-waving-baby-elephants.webp
/img/safari/migga-safari-couple-elephants.webp
/img/safari/migga-safari-jeep-side.webp
/img/safari/migga-safari-guest-watching-herd.webp
/img/safari/migga-safari-guests-by-jeep.webp' WHERE slug = 'kaudulla-jeep-safari';
UPDATE experiences SET photo = '/img/safari/migga-safari-elephant-calf-forest.webp', gallery = '/img/safari/migga-safari-elephant-calf-forest.webp
/img/safari/migga-safari-elephant-on-track.webp
/img/safari/migga-safari-open-jeep.webp
/img/safari/migga-safari-jeep-blue-sky.webp
/img/safari/migga-safari-couple-by-jeep.webp
/img/safari/migga-safari-couple-elephants.webp' WHERE slug = 'eco-park-jeep-safari';
UPDATE experiences SET photo = '/img/safari/migga-safari-waving-baby-elephants.webp', gallery = '/img/safari/migga-safari-waving-baby-elephants.webp
/img/safari/migga-safari-elephant-herd.webp
/img/safari/migga-safari-guest-elephant-herd.webp
/img/safari/migga-safari-couple-in-jeep.webp
/img/safari/migga-safari-guests-cheering-elephants.webp
/img/safari/migga-safari-jeep-front.webp' WHERE slug = 'elephant-safari-best-park';
UPDATE experiences SET photo = '/img/activities/migga-boat-ride-lotus-flowers.webp', gallery = '/img/activities/migga-boat-ride-lotus-flowers.webp
/img/activities/migga-boat-ride-lotus-hats.webp
/img/activities/migga-boat-ride-white-lotus.webp
/img/activities/migga-boat-ride-lake-selfie.webp
/img/activities/migga-boat-ride-purple-lotus.webp
/img/activities/migga-boat-ride-leaf-hats.webp
/img/activities/migga-boat-ride-lotus-lake.webp' WHERE slug = 'village-lake-boat-ride-sigiriya';
UPDATE experiences SET photo = '/img/activities/migga-cookery-class-clay-pots.webp', gallery = '/img/activities/migga-cookery-class-clay-pots.webp
/img/activities/migga-cookery-class-cooking-together.webp
/img/activities/migga-cookery-class-grinding-stone.webp' WHERE slug = 'sri-lankan-cookery-class-sigiriya';
UPDATE experiences SET photo = '/img/activities/migga-village-tour-bullock-cart.webp', gallery = '/img/activities/migga-village-tour-bullock-cart.webp
/img/activities/migga-boat-ride-lotus-hats.webp
/img/activities/migga-cookery-class-cooking-together.webp
/img/activities/migga-boat-ride-white-lotus.webp
/img/activities/migga-cookery-class-grinding-stone.webp' WHERE slug = 'sigiriya-village-tour';
UPDATE experiences SET faq = faq || char(10) || 'How much does the safari cost? | USD 75 for the first guest and USD 10 for each extra guest (2 guests USD 85, 4 guests USD 105). You can pay in USD or LKR on the day. Park tickets are paid at the park counter.' || char(10) || 'Can a big group book? | Yes, any group size. One jeep takes up to 7 guests, so we add more jeeps for bigger groups (8 to 14 guests = 2 jeeps).'
WHERE category = 'safari' AND faq NOT LIKE '%How much does the safari cost%';
