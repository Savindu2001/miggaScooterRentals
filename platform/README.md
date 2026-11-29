# Migga platform

One small, fast web app for **Migga Scooter Rental, Migga Wild Jeep Safari, village tours and Migga Taxi** (Sigiriya, Sri Lanka).

- **Website** (SEO / AEO / GEO): scooter rental, jeep safari, tours, taxi + a page per taxi route, schema.org data, sitemap, `llms.txt`
- **Online booking**: live scooter availability, day / 3-day / week / month pricing (cheapest combination picked automatically), extras, document upload, e-signed agreement, QR code
- **Shop tablet** (`/staff`): scan the guest's QR code, check documents, take payments (cash / card / bank / online), pickup and return inspections with photos, damage price list, late fees, deposit refund
- **Admin** (`/admin`): bookings, scooters and partner bikes, safaris and tours, taxi routes / drivers / commission, agreement editor (versioned), prices and rules, staff logins, finance (income, expenses, profit per business, CSV export)
- **Drivers** (`/drivers/join`, `/d/<link>`): drivers register, accept trips, mark them done, see what they owe Migga and upload payment slips
- **Emails** via Gmail: booking confirmation with QR, pickup receipt, return invoice, extension, safari/taxi confirmations, review request (to the right Google profile), admin alerts
- **Daily job** (09:00 Sri Lanka): review emails, deletes guest documents after the retention period, cancels unfinished bookings

**Stack:** Cloudflare Workers + [Hono](https://hono.dev) (server-rendered pages, no frontend framework), **D1** database, **R2** private file storage. Gzipped bundle ≈ 90 KB. No Docker needed.

## Folders

```
src/index.tsx          app entry: security, login, setup, daily job
src/routes/public.tsx  website pages, sitemap, llms.txt
src/routes/booking.tsx scooter / safari / taxi booking, documents, signing, guest page
src/routes/staff.tsx   shop tablet: booking page, payments, inspections, returns
src/routes/admin.tsx   admin panel
src/routes/driver.tsx  driver portal
src/lib/               pricing, auth, email templates, files, QR, helpers
src/views/             page layouts
public/                CSS, JS (signature pad), images, logo
migrations/            database schema (0001) and starter data (0002)
scripts/e2e.mjs        end-to-end test (75 checks; 78 with TAXI=on)
```

## Run locally

```bash
npm install
cp .dev.vars.example .dev.vars        # fill in later; email is skipped while empty
npm run db:migrate:local
npm run dev                           # http://127.0.0.1:8787
```

Open `http://127.0.0.1:8787/setup` once to create the owner login.

Test everything (fresh local database):

```bash
rm -rf .wrangler && npm run db:migrate:local && npm run dev   # terminal 1
npm test                                                      # terminal 2
```

## Environment

Public settings live in `wrangler.toml` under `[vars]` (site URL, phone, WhatsApp, Facebook, Instagram, Google review links).

The **shop phone and WhatsApp number** are changed in **Admin → Prices & settings**, with no deploy needed (they update within a minute everywhere: website, emails, agreement). The `wrangler.toml` values are only used if those settings are empty.

Secrets (never commit them):

| Name | What |
| --- | --- |
| `SESSION_SECRET` | long random string, e.g. `openssl rand -hex 32` |
| `GMAIL_USER` | the Gmail / Google Workspace address that sends emails |
| `GMAIL_APP_PASSWORD` | Google App Password (Google Account → Security → 2-Step Verification → App passwords) |
| `ADMIN_NOTIFY_EMAIL` | where new-booking alerts go |
| `GOOGLE_PLACES_API_KEY` | optional, shows live Google reviews, rating and restaurant photos |
| `PAYHERE_MERCHANT_SECRET` | optional, from PayHere → Integrations (turns on online advance payment) |

Locally they go in `.dev.vars`. In production: `npx wrangler secret put NAME`.

## Deploy to Cloudflare (about 15 minutes)

```bash
npx wrangler login
npx wrangler d1 create migga            # copy the database_id into wrangler.toml
npx wrangler r2 bucket create migga-files
npx wrangler secret put SESSION_SECRET
npx wrangler secret put GMAIL_USER
npx wrangler secret put GMAIL_APP_PASSWORD
npx wrangler secret put ADMIN_NOTIFY_EMAIL
npm run db:migrate:remote
npm run deploy
```

Then:

1. Buy `migga.lk`, add it to Cloudflare, and in **Workers & Pages → migga → Settings → Domains & Routes** add `migga.lk` and `www.migga.lk`.
2. Open `https://migga.lk/setup` and create the owner login (works only while there are no users).
3. In **Admin → Scooters**, set the real 3-day / week / month prices, deposit and photos. Set the second scooter's name and plate.
4. In **Admin → Prices & settings**, set the damage price list, late fee, fuel charge, permit service price, shop Google Maps link.
5. In **Admin → Safari & tours** and **Admin → Taxi**, set prices (0 shows "Price on request").
6. Put the Facebook, Instagram and the three Google review links in `wrangler.toml` `[vars]`, then `npm run deploy` again.
7. In **Admin → Staff logins**, create a login for the shop tablet.
8. Submit `https://migga.lk/sitemap.xml` in Google Search Console, and set each Google Business Profile's website to its page.

Database backups: D1 keeps 30 days of point-in-time history (`npx wrangler d1 time-travel`).

## Scooter extras (online pay, seasons, promos, service, GPS, owners)

- **Online advance (PayHere).** Off until configured. Put your PayHere merchant ID in `wrangler.toml` (`PAYHERE_MERCHANT_ID`), then run `npx wrangler secret put PAYHERE_MERCHANT_SECRET`. Keep `PAYHERE_SANDBOX = "1"` while testing and set it to `"0"` to go live. In the PayHere portal, add your domain (migga.lk) to the approved domains. The guest pays the advance (`advance_days` days of rent) plus `online_fee_pct`%. The bank's cut is booked as an expense automatically.
- **Seasons.** Go to Admin → Seasons & promos and set a date range (MM-DD) with a percent. For example, high season 12-15 → 03-31 at +20%. Prices are rounded to LKR 100.
- **Promo codes.** Create a code per hotel or partner on the same page. The page shows the uses and revenue for each code. Returning guests (same email or phone, with an earlier completed rental) get `repeat_discount_pct`% automatically when it is set above 0.
- **Licence and IDP expiry.** These are asked at booking. A permit that expires before the return date is refused. Staff see a warning on the booking.
- **Reminders.** An hourly cron emails pickup reminders (within 24 h) and return reminders (within 3 h). Shop today has one-tap WhatsApp reminder links.
- **Service by km.** Pickup and return inspections update each scooter's odometer. Admin → Scooters shows "Service in X km" or "overdue", and the dashboard lists scooters that are due. "Log service" resets the counter and books the cost as an expense.
- **GPS (SinoTrack ST-901).** On the scooter edit form, enter the tracker IMEI and paste the share or tracking link from the SinoTrack / DAGPS app. Staff then get a "Track scooter" button on the booking and in the scooter list.
- **Partner owner page.** Each partner owner gets a private link (Admin → Scooters → Owner page) at `/o/<token>`. It shows their scooters, rentals, earnings at their day rate, payments made to them, and the balance. To record a payout, add an expense with category **Partner owner payout** and choose the scooter.

## Clear test data before going live

```bash
npx wrangler d1 execute migga --remote --file scripts/reset-test-data.sql
```

This deletes every booking, payment, inspection, expense, block and log, and booking numbers start again at 0001. It **keeps** logins, scooters, prices, settings, the agreement, safari & tours, extras, the damage list, seasons and promo codes. Check each scooter's odometer afterwards.

To also delete test passport and inspection photos, open Cloudflare → R2 → `migga-files`, select the `bookings/` and `receipts/` folders and delete them. Keep `public/`, which holds your website and scooter photos.

To wipe **everything** (including logins), delete and recreate the database instead: `npx wrangler d1 delete migga`, then `npx wrangler d1 create migga`, put the new id in `wrangler.toml`, run `npm run db:migrate:remote` and `npm run deploy`, and open `/setup` again.

## Shareable availability link

`/availability` shows each scooter's free, partly free and booked days for the next 14 days, without any guest details. Guests tap a day to book it. Shop today has a **Share availability** button that opens WhatsApp with the link.

## File storage (R2) clean-up

Every night, guest ID documents (passport, licence, IDP, permit) and pickup/return photos are deleted from R2 **30 days after the scooter is returned** (or after a cancellation).

- **Kept:** the signed agreement PDF and signature (a few KB, the legal record), payment slips, and expense receipts.
- **Change the number of days:** Admin → Prices & settings → "Delete documents & inspection photos after".
- **Run it now:** "Clean up now" on the same page, which also shows how many files are stored.
- **Damage claim or dispute:** open the booking and press **Keep files**. That booking's files are not deleted until you press "Allow auto-delete".

## Booking flow

- **Booking form**: numbered steps with a live total bar. Scooters show as cards or a list (the guest's choice is remembered). Extras are tap chips.
- **Hotel delivery**: switch it on or off in Admin → Prices & settings → **Hotel delivery**. When it's off, guests only see shop pickup.
- **Licence choice**: guests can pick "My own licence is valid in Sri Lanka". The International Driving Permit then becomes optional (fields and upload), and staff should check the licence at pickup.
- **Documents**: drag and drop, camera ("Take photo" on phones) or file picker, with a preview. Photos are made smaller automatically before upload.
- **Signing**: the tick-boxes and signature pad appear only after the guest scrolls to the end of the agreement.
- **Confirmation email**: the logo and check-in QR are embedded in the email itself, so they show even before the website is live. The signed agreement is attached as a PDF and also saved in R2 (`bookings/<ref>/agreement-<ref>.pdf`). Guests and staff can download it any time at `/b/<token>/agreement.pdf`.

## Google reviews and photos

The home, scooter, safari and tours pages show a scrolling wall of reviews:

- **Reviews you add**: Admin → **Reviews**. Copy real reviews from Google, TripAdvisor or WhatsApp. This works with no setup.
- **Live Google reviews, rating and review count**: these need a Google Places API key.
  1. Go to console.cloud.google.com and create a project with billing on. Enable **Places API (New)**.
  2. Go to **Credentials → Create API key**. Restrict it to "Places API (New)".
  3. Run `npx wrangler secret put GOOGLE_PLACES_API_KEY` and paste the key.

  The Place IDs for Migga Scooter Rental and Migga Wild Jeep Safari are already filled in (Admin → Reviews). Google returns up to 5 reviews per listing, so keep adding your favourite older reviews by hand. Reviews refresh every 3 hours in one shared cache, which keeps 3 listings inside Google's free monthly allowance. Use **Refresh now** in Admin → Reviews to see a new review immediately.
- **Fresco Flavours** (Admin → **Places to eat**): with the same key, its Google photos and rating load automatically. You can also upload your own photos there. Until you do either, the card shows typical Sri Lankan dish photos, clearly captioned as such.

## Calendars

- **Guests** pick dates in a tap-to-pick calendar: pickup and return with times on scooters, and a single date on tours. Days before today can't be picked.
- **Public /availability page**: 30 days per scooter. Guests tap the pickup day and then the return day, and a Book bar opens the booking with those dates filled in.
- **Scooter calendar** (staff): a two-week timeline with booking bars (green = booked, orange = waiting for documents, red = late, grey = blocked). Tap an empty day to start a booking on that scooter.
- **Safari & tours calendar** (staff and safari login): a month view on laptops and a day-by-day list on phones, with guest counts. You can filter by safari or tours.

## Logins and roles

| Role | Sees |
| --- | --- |
| Admin | Everything |
| Shop staff | Shop today, bookings they open, scooter calendar, payments, inspections |
| Safari manager | Safari today, safari & tour bookings, Safari & tours editor, safari finance. No scooters, guest passports, taxi, settings or logins. Gets an email for every new safari booking. |

## Scooter availability rules

- A scooter is never double-booked: the availability check and the booking are one database statement.
- A gap between rentals (default 60 min) is kept for checking, cleaning and refuelling.
- A late scooter stays blocked until staff record its return.
- Unfinished online bookings hold the scooter for 60 minutes, then release it.
- Online bookings need 60 minutes' notice and must be inside shop hours (07:00–20:00). Logged-in staff can book walk-ins now.
- Staff can block a scooter (service, repair, phone booking) in **Scooter calendar**.
- All of these are set in **Admin → Prices & settings**.

## Photos

Safari photos are free-licence photos from Wikimedia Commons, shown with the photographer's credit and licence. Replace them with your own photos any time in **Admin → Safari & tours** (gallery lines: `image link | credit | credit link`).

## Feature switches

In `wrangler.toml` under `[vars]`:

- `FEATURE_TAXI = "off"` hides the taxi pages, taxi booking and driver sign-up from the website (admin still works). Set to `"on"` when the taxi service is ready.
- `FEATURE_PERMIT_SERVICE = "off"` hides the "Migga arranges your AAC permit" option. Set to `"on"` when you offer it.

Run `npm run deploy` after changing them.

## Notes

- Email uses `worker-mailer` (SMTP over Cloudflare TCP sockets) with the Gmail App Password. Nodemailer does not run on Workers.
- Card payments at the shop add a card service fee (default 3.5%, set in Admin → Prices & settings). The fee is grossed up so Migga receives the full amount after the bank's cut, and the bank's cut is booked as a "Card bank fee" expense automatically.
- Online card payment (PayHere) is not connected yet. Guests pay at the shop, by bank transfer, or staff record online payments manually.
- Guest documents are private in R2 and only visible to logged-in staff.
