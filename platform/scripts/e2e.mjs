// End-to-end test against a running server (default: local `wrangler dev`).
// Usage: npm run dev   (in one terminal)   then   BASE=http://127.0.0.1:8787 npm test
// Uses a fresh local database: run `rm -rf .wrangler && npm run db:migrate:local` first.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const BASE = process.env.BASE || 'http://127.0.0.1:8787'
const TAXI = process.env.TAXI === 'on'
// PayHere test: start the server with --var PAYHERE_MERCHANT_ID:1211149 --var PAYHERE_MERCHANT_SECRET:test-secret and run with PAYHERE=on
const PAYHERE = process.env.PAYHERE === 'on'
const md5 = (x) => createHash('md5').update(x).digest('hex').toUpperCase() // run with: TAXI=on npm test  (server started with --var FEATURE_TAXI:on)
const ADMIN = { email: 'owner@test.lk', password: 'very-secret-pass-1' }
let cookie = ''
let passed = 0
const png = readFileSync(new URL('../public/img/logo-email.png', import.meta.url))
const fail = (m) => { console.error('✗ ' + m); process.exit(1) }
const ok = (cond, m) => { if (!cond) fail(m); passed++; console.log('✓ ' + m) }

async function req(method, path, { form, multipart, auth = true, origin = BASE } = {}) {
  const headers = { Origin: origin }
  if (auth && cookie) headers.Cookie = cookie
  let body
  if (form) { body = new URLSearchParams(form); headers['Content-Type'] = 'application/x-www-form-urlencoded' }
  if (multipart) {
    body = new FormData()
    for (const [k, v] of Object.entries(multipart)) {
      for (const item of Array.isArray(v) ? v : [v]) {
        if (item instanceof Blob) body.append(k, item, 'photo.png')
        else body.append(k, String(item))
      }
    }
  }
  const r = await fetch(BASE + path, { method, headers, body, redirect: 'manual' })
  const set = r.headers.get('set-cookie')
  if (set && set.includes('migga_session=')) cookie = set.split(';')[0]
  return { status: r.status, location: r.headers.get('location') || '', text: await r.text() }
}
const get = (p, o) => req('GET', p, o)
const post = (p, o) => req('POST', p, o)
const img = () => new Blob([png], { type: 'image/png' })
const day = (n) => { const d = new Date(Date.now() + 330 * 60000 + n * 86400000); return d.toISOString().slice(0, 10) }
const sigData = 'data:image/png;base64,' + png.toString('base64')

// ---------- security basics ----------
ok((await get('/admin', { auth: false })).status === 302, 'admin requires login')
ok((await get('/files/bookings/x.png', { auth: false })).status === 302, 'private files require login')
ok((await post('/login', { form: { email: 'x@y.z', password: 'nope' }, origin: 'https://evil.example' })).status === 403, 'cross-site POST blocked (CSRF)')

// ---------- first-run setup ----------
let r = await post('/setup', { form: { name: 'Owner', ...ADMIN } })
ok(r.status === 302 && r.location === '/admin', 'owner admin created via /setup')
ok((await get('/setup')).status === 302, '/setup disabled once a user exists')
cookie = ''
r = await post('/login', { form: { email: ADMIN.email, password: 'wrong-password' } })
ok(r.location.includes('error'), 'wrong password rejected')
r = await post('/login', { form: { ...ADMIN } })
ok(r.status === 302 && cookie, 'admin login works')
const adminCookie = cookie

// ---------- admin config ----------
r = await post('/admin/vehicles', { multipart: { id: 1, name: 'Honda Dio 110cc', plate: 'BJK-1850', rate_day: 3500, rate_3day: 9900, rate_week: 21000, rate_month: 70000, deposit: 5000, status: 'active', sort: 1, description: 'Automatic' } })
ok(r.location.includes('ok='), 'vehicle prices saved (3-day, week, month)')
r = await post('/admin/settings/damage', { form: { id: 5, name: 'Side panel scratch', price: 4000, active: '1' } })
ok(r.location.includes('ok='), 'damage price saved')
r = await post('/admin/taxi/route', { form: { id: 3, destination: 'Kandy', km: 90, price_car: 12000, price_van: 15000, active: '1' } })
ok(r.location.includes('ok='), 'taxi route price saved')
r = await post('/admin/users', { form: { name: 'Suranga', email: 'staff@test.lk', password: 'staff-password-1', role: 'staff' } })
ok(r.location.includes('ok='), 'staff login created')
r = await get('/admin/settings')
const settingsForm = Object.fromEntries([...r.text.matchAll(/<input name="([a-z_]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]))
r = await post('/admin/settings', { form: { ...settingsForm, business_phone: '077 123 4567', whatsapp: '' } })
ok(r.location.includes('ok='), 'phone number changed in settings')
r = await get('/', { auth: false })
ok(r.text.includes('077 123 4567') && r.text.includes('wa.me/94771234567'), 'new phone + WhatsApp shown on website without redeploy')
await post('/admin/settings', { form: { ...settingsForm } })
r = await get('/admin/settings')
const sf2 = Object.fromEntries([...r.text.matchAll(/<input name="([a-z_]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]))
await post('/admin/settings', { form: { ...sf2, delivery_enabled: '0' } })
r = await get(`/book/scooter?start=${day(40)} 09:00&end=${day(41)} 09:00`, { auth: false })
ok(!r.text.includes('value="hotel"') && !r.text.includes('Deliver to my hotel'), 'hotel delivery hidden when switched off')
await post('/admin/settings', { form: { ...sf2, delivery_enabled: '1' } })
ok((await get(`/book/scooter?start=${day(40)} 09:00&end=${day(41)} 09:00`, { auth: false })).text.includes('Deliver to my hotel'), 'hotel delivery back on')
r = await post('/admin/reviews', { form: { author: 'Lena M', rating: 5, source: 'Google', business: 'scooter', review_date: 'Nov 2026', text: 'Great scooters and very friendly team!' } })
ok(r.location.includes('ok='), 'review added in admin')
ok((await get('/scooter-rental-sigiriya', { auth: false })).text.includes('Great scooters and very friendly team!'), 'added review scrolls on the scooter page')
r = await post('/admin/promos/code', { form: { code: 'hotelx10', pct: 10, amount: 0, applies_to: 'all', partner: 'Hotel X' } })
ok(r.location.includes('HOTELX10'), 'promo code created')
r = await post('/admin/vehicles', { multipart: { id: 2, name: 'Scooter 2', plate: 'XXX-0000', rate_day: 3500, deposit: 0, status: 'active', sort: 2, owner_name: 'Nimal Perera', owner_rate_day: 2000, service_interval_km: 1500, odometer: 1450, gps_link: 'https://example.com/track/2' } })
ok(r.location.includes('ok='), 'partner bike with GPS link saved')
r = await get('/admin/vehicles')
ok(r.text.includes('Service in 50 km') && r.text.includes('Track (GPS)'), 'service due warning and GPS button shown')
const ownerToken = /\/o\/([\w-]+)/.exec(r.text)[1]
ok((await get(`/o/${ownerToken}`, { auth: false })).text.includes('Hi Nimal Perera'), 'partner owner page works')
r = await post('/admin/vehicles/2/service', { form: { serviced_on: day(0), km: 1460, cost: 2500, note: 'Oil change' } })
ok(r.location.includes('ok='), 'service logged')
r = await get('/admin/vehicles')
ok(r.text.includes('Service in 1,500 km'), 'service counter reset')
ok(r.text.includes('every 2000 km'), 'saving without service fields keeps the default interval')

// season +20% on a far-future date only
const sd = day(60).slice(5)
r = await post('/admin/promos/season', { form: { id: 1, name: 'High season', start_md: sd, end_md: sd, pct: 20, active: '1' } })
ok(r.location.includes('ok='), 'season saved')
r = await get(`/book/scooter?start=${day(60)} 09:00&end=${day(61)} 09:00`)
ok(r.text.includes('LKR 4,200') && r.text.includes('High season +20%'), 'season price applied (3,500 +20% = 4,200)')

// ---------- guest: scooter booking ----------
cookie = ''
const start = `${day(1)} 09:00`, end = `${day(4)} 09:00`
r = await get(`/book/scooter?start=${start}&end=${end}`)
ok(r.status === 200 && r.text.includes('9,900'), 'availability page shows 3-day package price')
const guest = { start, end, vehicle_id: 1, extras: ['1', '2'], permit_option: 'have', guest_name: 'Tebin Test', nationality: 'German', dob: '1995-04-02', passport_no: 'cfy33njr2',
  email: 'tebin@example.com', phone: '+49 1577 8799104', stay_address: 'Sigiriya Village Hotel', emergency_contact: 'Anna +49 111', licence_no: 'B123', licence_country: 'Germany', idp_no: 'IDP9', licence_expiry: day(400), idp_expiry: day(200), pickup: 'shop', payment_pref: 'shop' }
r = await post('/book/scooter', { multipart: guest, auth: false })
ok(r.status === 302 && /\/b\/[\w-]+\/docs$/.test(r.location), 'booking created → documents step')
const token = r.location.split('/')[2]
r = await post(`/b/${token}/docs`, { multipart: { passport: img(), licence: img() }, auth: false })
ok(r.location.includes('error=') && r.location.includes('Driving'), 'missing IDP is required')
r = await post(`/b/${token}/docs`, { multipart: { idp: img() }, auth: false })
ok(r.location.endsWith('/sign'), 'all documents uploaded → sign step')
r = await get(`/b/${token}/sign`, { auth: false })
ok(r.text.includes('TEBIN') || r.text.includes('Tebin Test'), 'agreement filled with guest details')
ok(r.text.includes('CFY33NJR2'), 'agreement shows passport number')
ok(r.text.includes('third-party insurance only') && r.text.includes('Insurance and responsibility'), 'agreement states third-party insurance only')
r = await post(`/b/${token}/sign`, { form: { agree: '1', signature: sigData }, auth: false })
ok(r.location.includes('error='), 'signing without the insurance box is refused')
r = await post(`/b/${token}/sign`, { form: { agree: '1', insurance: '1', signature: 'data:image/png;base64,AAAA' }, auth: false })
ok(r.location.includes('error='), 'empty signature rejected')
r = await post(`/b/${token}/sign`, { form: { agree: '1', insurance: '1', signature: sigData }, auth: false })
ok(r.location.includes('signed=1'), 'signed → confirmed')
r = await get(`/b/${token}`, { auth: false })
ok(r.text.includes('<svg') && r.text.includes('Confirmed'), 'guest page shows QR + confirmed')
const ref = /MS-\d{4}-\d{4}/.exec(r.text)[0]
ok((await get(`/qr/${token}.gif`, { auth: false })).status === 200, 'email QR image works')
ok((await get(`/b/${token}/agreement`, { auth: false })).text.includes('Signed electronically'), 'signed agreement page')
r = await fetch(`${BASE}/b/${token}/agreement.pdf`)
const pdfBytes = new Uint8Array(await r.arrayBuffer())
ok(r.headers.get('content-type') === 'application/pdf' && String.fromCharCode(...pdfBytes.slice(0, 5)) === '%PDF-' && pdfBytes.length > 5000, 'signed agreement PDF generated')
r = await get(`/b/${token}/sign`, { auth: false })
ok(r.status === 302, 'signing twice is not possible')

// own licence valid in Sri Lanka: IDP not needed
r = await post('/book/scooter', { multipart: { ...guest, vehicle_id: 2, start: `${day(30)} 09:00`, end: `${day(31)} 09:00`, permit_option: 'valid', idp_no: '', idp_expiry: '' }, auth: false })
ok(/\/docs$/.test(r.location), 'booking with own valid licence and no IDP accepted')
const vtok = r.location.split('/')[2]
r = await post(`/b/${vtok}/docs`, { multipart: { passport: img(), licence: img() }, auth: false })
ok(/\/sign$/.test(r.location), 'IDP upload not required with own valid licence')
r = await post('/book/scooter', { multipart: { ...guest, vehicle_id: 2, start: `${day(33)} 09:00`, end: `${day(34)} 09:00`, idp_no: '', idp_expiry: '' }, auth: false })
ok(r.location.includes('error=') && r.location.includes('International'), 'IDP still required with AAC permit choice')

// document expiry
r = await post('/book/scooter', { multipart: { ...guest, start: `${day(20)} 09:00`, end: `${day(22)} 09:00`, idp_expiry: day(21) }, auth: false })
ok(r.location.includes('Permit%20must%20be%20valid'), 'IDP expiring during the rental is refused')

// activities, places to eat, reviews
r = await get('/tours', { auth: false })
ok(['Sri Lankan Cookery Class', 'Village Lake Boat Ride', 'Tuk Tuk Ride around Sigiriya', 'Sigiriya Village Tour'].every((x) => r.text.includes(x)) && r.text.includes('Fresco Flavours'), 'tours page lists 4 activities + best place to eat')
r = await get('/eat/fresco-flavours-sigiriya', { auth: false })
ok(r.status === 200 && r.text.includes('Restaurant') && r.text.includes('Hotel Road'), 'Fresco Flavours page with Restaurant schema')
ok((await get('/gphoto?n=places/ChIJevil123456/photos/x', { auth: false })).status === 404, 'photo proxy refuses other places')
r = await get('/', { auth: false })
ok(r.text.includes('hr-card') && r.text.includes('Write a review') && r.text.includes('Fresco Flavours'), 'home: riders wall, reviews and restaurant')

// public availability page (no guest names)
r = await get('/availability', { auth: false })
ok(r.status === 200 && r.text.includes('scooters free today') && !r.text.includes('Tebin'), 'public availability page works without guest details')
ok(r.text.includes('avl-d full') || r.text.includes('avl-d part'), 'booked days shown on availability page')

// strict availability
r = await post('/book/scooter', { multipart: { ...guest, start: `${day(6)} 22:30`, end: `${day(7)} 09:00`, vehicle_id: 2 }, auth: false })
ok(r.location.includes('shop%20hours'), 'pickup outside shop hours refused')
r = await post('/book/scooter', { multipart: { ...guest, start: `${day(4)} 09:30`, end: `${day(5)} 09:30` }, auth: false })
ok(r.location.includes('error='), 'booking inside the turnaround gap after another rental refused')
// online payment (PayHere)
if (PAYHERE) {
  r = await get(`/b/${token}/pay`, { auth: false })
  ok(r.text.includes('sandbox.payhere.lk') && r.text.includes('name="hash"'), 'PayHere checkout form built')
  const order = /name="order_id" value="([^"]+)"/.exec(r.text)[1]
  const amount = /name="amount" value="([^"]+)"/.exec(r.text)[1]
  const base = /name="custom_1" value="([^"]+)"/.exec(r.text)[1]
  const n = { merchant_id: '1211149', order_id: order, payment_id: '320032', payhere_amount: amount, payhere_currency: 'LKR', status_code: '2', custom_1: base, custom_2: token, method: 'VISA' }
  n.md5sig = md5(n.merchant_id + n.order_id + n.payhere_amount + n.payhere_currency + n.status_code + md5('test-secret'))
  r = await post('/payhere/notify', { form: { ...n, md5sig: 'WRONG' }, auth: false, origin: 'https://payhere.lk' })
  ok(r.status === 400, 'PayHere notify with bad signature rejected')
  r = await post('/payhere/notify', { form: n, auth: false, origin: 'https://payhere.lk' })
  ok(r.status === 200, 'PayHere notify accepted')
  await post('/payhere/notify', { form: n, auth: false, origin: 'https://payhere.lk' })
  r = await get(`/b/${token}`, { auth: false })
  ok(r.text.includes('<dt>Paid</dt><dd>LKR 3,627</dd>'), 'online advance + 3.5% fee recorded once (no double count)')
}

// double booking
r = await post('/book/scooter', { multipart: { ...guest, start: `${day(2)} 10:00`, end: `${day(3)} 10:00` }, auth: false })
ok(r.location.includes('error='), 'overlapping booking for same scooter is refused')

// promo code on a booking
r = await post('/book/scooter', { multipart: { ...guest, vehicle_id: 2, start: `${day(12)} 09:00`, end: `${day(13)} 09:00`, promo: 'hotelx10' }, auth: false })
ok(/\/docs$/.test(r.location), 'booking with promo code accepted')
r = await get(`/b/${r.location.split('/')[2]}`, { auth: false })
ok(r.text.includes('HOTELX10') && r.text.includes('LKR 350'), 'promo discount (10%) shown on booking')
r = await post('/book/scooter', { multipart: { ...guest, vehicle_id: 2, start: `${day(14)} 09:00`, end: `${day(15)} 09:00`, promo: 'NOPE' }, auth: false })
ok(r.location.includes('not%20valid'), 'invalid promo code refused')

// staff blocks scooter 2 for a service → guests cannot book it
cookie = adminCookie
r = await post('/staff/calendar/block', { form: { vehicle_id: 2, start: `${day(8)}T08:00`, end: `${day(9)}T18:00`, reason: 'Service' } })
ok(r.location.includes('ok=Blocked'), 'scooter blocked for service')
ok((await get(`/staff/calendar?from=${day(7)}`)).text.includes('Service'), 'calendar shows the block')
cookie = ''
r = await post('/book/scooter', { multipart: { ...guest, vehicle_id: 2, start: `${day(8)} 10:00`, end: `${day(8)} 18:00` }, auth: false })
ok(r.location.includes('error='), 'blocked scooter cannot be booked')

// ---------- staff tablet ----------
cookie = ''
await post('/login', { form: { email: 'staff@test.lk', password: 'staff-password-1' } })
r = await get(`/staff/booking/${ref}`)
ok(r.status === 200 && r.text.includes('Tebin Test') && r.text.includes('Signed'), 'staff opens booking from QR link')
ok((await get('/admin/finance')).status === 403, 'staff cannot open admin finance')
r = await post(`/staff/booking/${ref}/payment`, { multipart: { kind: 'rental', amount: PAYHERE ? 6400 : 9900, method: 'cash' } })
ok(r.location.includes('ok='), 'cash payment recorded')
r = await post(`/staff/booking/${ref}/payment`, { multipart: { kind: 'deposit', amount: 5000, method: 'cash' } })
ok(r.location.includes('ok='), 'deposit recorded')
const photos = Object.fromEntries(['front', 'back', 'left', 'right', 'odometer', 'fuel'].map((a) => [`photo_${a}`, img()]))
r = await post(`/staff/booking/${ref}/pickup`, { multipart: { ...photos, km: 12214, fuel: '½', items: '1 key, 2 helmets', notes: 'small scratch front' } })
ok(r.location.includes('ok='), 'pickup inspection saved, scooter out')

// guest asks for an extension
r = await post(`/b/${token}/extend`, { form: { new_end: `${day(5)} 09:00` }, auth: false })
ok(r.location.includes('ok='), 'guest requested extension')
r = await get(`/staff/booking/${ref}`)
const extId = /extension\/(\d+)/.exec(r.text)[1]
r = await post(`/staff/booking/${ref}/extension/${extId}`, { form: { action: 'approve', amount: 3500 } })
ok(r.location.includes('ok='), 'extension approved')
r = await get(`/staff/booking/${ref}`)
ok(r.text.includes('3,500'), 'balance shows extension amount to collect')

// return with damage + fuel
r = await post(`/staff/booking/${ref}/return`, { multipart: { photo_left: img(), km: 12480, fuel: '¼', damage: '5', fuel_short: '1', refund_method: 'cash' } })
ok(r.status === 302, 'return inspection saved')
r = await get(`/staff/booking/${ref}`)
ok(r.text.includes('Completed'), 'rental completed')
// charges 4000 + 500 fuel + 3500 extension unpaid = 8000 taken from 5000 deposit → 3000 still to collect
ok(r.text.includes('LKR 3,000'), 'charges taken from deposit, remaining balance shown')

// card payment: 3.5% service fee added so Migga still receives the full amount
r = await post(`/staff/booking/${ref}/payment`, { multipart: { kind: 'charge', amount: 3000, method: 'card' } })
ok(decodeURIComponent(r.location).includes('swipe LKR 3,109'), 'card payment adds service fee (3,000 → swipe 3,109)')
r = await get(`/staff/booking/${ref}`)
ok(r.text.includes('Fully paid'), 'balance fully paid after card payment incl. fee')
ok(r.text.includes('Card service fee 3.5%'), 'card fee shown as a charge')
// storage clean-up: with 0 days, the completed rental's documents and photos are deleted, the agreement stays
const prevCookie = cookie; cookie = adminCookie
r = await get('/admin/settings')
const sf3 = Object.fromEntries([...r.text.matchAll(/<input name="([a-z_]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]))
ok(sf3.retention_days === '30', `files kept 30 days by default (got ${sf3.retention_days})`)
await post('/admin/settings', { form: { ...sf3, retention_days: '0' } })
r = await post('/admin/files/clean', { form: {} })
ok(decodeURIComponent(r.location).includes('Deleted'), 'clean-up deletes old documents and inspection photos')
r = await get(`/staff/booking/${ref}`)
ok(r.text.includes('were deleted on') && !r.text.includes('/files/bookings/'), 'booking shows files were deleted')
ok((await fetch(`${BASE}/b/${token}/agreement.pdf`)).status === 200, 'signed agreement PDF still available after clean-up')
await post('/admin/settings', { form: { ...sf3, retention_days: '30' } })
cookie = prevCookie

// ---------- experience ----------
cookie = ''
const exp = { date: day(2), slot: '05:30', pax: 3, pickup_location: 'Hotel X', guest_name: 'Anna K', email: 'anna@example.com', phone: '0771234567', extras: '5' }
r = await post('/book/experience/minneriya-jeep-safari', { form: exp, auth: false })
ok(/^\/b\//.test(r.location), 'safari booked')
{ const g = await get(r.location, { auth: false }); ok(g.text.includes('$95') && g.text.includes('1 jeep'), 'safari price $75 + $10 per extra guest, 1 jeep for 3') }
r = await post('/book/experience/minneriya-jeep-safari', { form: { ...exp, pax: 15 }, auth: false })
{ const g = await get(r.location, { auth: false }); ok(g.text.includes('$215') && g.text.includes('3 jeeps'), 'big group: 15 guests = 3 jeeps, $215') }
await post('/book/experience/minneriya-jeep-safari', { form: { ...exp, pax: 60 }, auth: false })
r = await post('/book/experience/minneriya-jeep-safari', { form: { ...exp, pax: 60 }, auth: false })
ok(r.location.includes('enough%20jeeps'), 'jeeps per slot capacity enforced')

// ---------- safari detail page ----------
r = await get('/experiences/minneriya-jeep-safari', { auth: false })
ok(r.status === 200 && r.text.includes('Best time to go') && r.text.includes('How the day goes') && r.text.includes('"FAQPage"'), 'safari detail page with best time, itinerary and FAQ schema')
if (!TAXI) ok(!r.text.includes('href="/taxi"'), 'taxi hidden from navigation')

// ---------- taxi + driver ----------
if (!TAXI) {
  ok((await get('/taxi', { auth: false })).status === 404, 'taxi page hidden (FEATURE_TAXI off)')
  ok((await post('/book/taxi', { form: { x: 1 }, auth: false })).status === 404, 'taxi booking disabled')
  ok(!(await get('/sitemap.xml', { auth: false })).text.includes('/taxi'), 'taxi not in sitemap')
} else {
r = await post('/drivers/join', { form: { name: 'Nimal', phone: '0770000001', nic: '901234567V', licence_no: 'L1', vehicle_type: 'car', vehicle_no: 'CAB-1234' }, auth: false })
ok(r.location.includes('ok=1'), 'driver registered')
r = await post('/book/taxi', { form: { pickup_location: 'Sigiriya', route_id: 3, start: `${day(3)}T08:00`, pax: 2, vehicle_type: 'car', guest_name: 'J Smith', email: 'js@example.com', phone: '0779999999' }, auth: false })
ok(/^\/b\//.test(r.location), 'taxi requested')
const taxiToken = r.location.split('/')[2]
const taxiRef = /MT-\d{4}-\d{4}/.exec((await get(`/b/${taxiToken}`, { auth: false })).text)[0]
cookie = adminCookie
r = await get('/admin/taxi')
const driverId = /\/admin\/taxi\/driver\/(\d+)/.exec(r.text)[1]
await post(`/admin/taxi/driver/${driverId}`, { form: { status: 'approved' } })
r = await get('/admin/taxi')
const driverToken = /\/d\/([\w-]+)/.exec(r.text)?.[1]
ok(driverToken, 'driver approved, link available')
r = await get(`/staff/booking/${taxiRef}`)
ok(r.text.includes('12000') || r.text.includes('12,000'), 'taxi price from route table')
await post(`/staff/booking/${taxiRef}/taxi`, { form: { price: 12000, commission: 1200, driver_id: driverId } })
r = await get(`/d/${driverToken}`, { auth: false })
ok(r.text.includes('Kandy') && r.text.includes('Accept trip'), 'driver sees job offer')
await post(`/d/${driverToken}/job/${taxiRef}`, { form: { action: 'accept' }, auth: false })
await post(`/d/${driverToken}/job/${taxiRef}`, { form: { action: 'done' }, auth: false })
r = await get(`/d/${driverToken}`, { auth: false })
ok(r.text.includes('LKR 1,200'), 'commission added to driver balance')
await post(`/d/${driverToken}/pay`, { multipart: { amount: 1200, slip: img() }, auth: false })
r = await get('/admin/taxi')
const ledgerId = /\/admin\/taxi\/ledger\/(\d+)/.exec(r.text)[1]
await post(`/admin/taxi/ledger/${ledgerId}`, { form: { action: 'confirm' } })
r = await get(`/d/${driverToken}`, { auth: false })
ok(r.text.includes('LKR 0'), 'driver payment confirmed, balance cleared')
}

// ---------- safari manager login ----------
cookie = adminCookie
r = await post('/admin/users', { form: { name: 'Kasun', email: 'safari@test.lk', password: 'safari-password-1', role: 'safari' } })
ok(r.location.includes('ok='), 'safari manager login created')
cookie = ''
r = await post('/login', { form: { email: 'safari@test.lk', password: 'safari-password-1' } })
ok(r.location === '/staff', 'safari manager lands on Safari today')
r = await get('/staff')
ok(r.text.includes('Safari today') && !r.text.includes('Scooters &amp; partners') && !r.text.includes('Scooters & partners'), 'safari manager sees only safari menu')
ok((await get('/admin/experiences')).status === 200, 'safari manager can edit safaris')
r = await get('/admin/bookings')
ok(r.status === 200 && r.text.includes('MX-') && !r.text.includes(ref), 'safari manager sees only safari bookings')
ok((await get(`/staff/booking/${ref}`)).status === 404, 'safari manager cannot open scooter bookings')
ok((await get('/admin/vehicles')).status === 403, 'safari manager cannot open scooters admin')
ok((await get('/admin/users')).status === 403, 'safari manager cannot manage logins')
ok((await get('/staff/calendar')).status === 403, 'safari manager cannot open scooter calendar')
r = await get('/admin/finance')
ok(r.status === 200 && r.text.includes('Safari finance') && !r.text.includes('Partner bike'), 'safari manager sees safari finance only')

// ---------- admin pages ----------
cookie = adminCookie
for (const p of ['/admin/reviews', '/admin/places', '/staff/tours-calendar', '/availability', '/admin/promos', '/admin', '/admin/bookings', '/admin/vehicles', '/admin/experiences', '/admin/taxi', '/admin/finance', '/admin/agreement', '/admin/settings', '/admin/users', '/staff', '/staff/calendar', '/experiences/elephant-safari-best-park'])
  ok((await get(p)).status === 200, `admin page ${p}`)
r = await get('/admin/finance')
ok(r.text.includes('Card bank fee'), 'bank card fee booked as an expense')
r = await post('/admin/finance/expense', { multipart: { spent_on: day(0), business: 'scooter', category: 'Fuel', amount: 1500, note: 'petrol' } })
ok(r.location.includes('ok='), 'expense saved')
ok((await get(`/admin/finance/export.csv?month=${day(0).slice(0, 7)}`)).text.includes('expense'), 'CSV export')
r = await post('/admin/agreement', { form: { title: 'v3', body: (await get('/admin/agreement')).text.match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/)[1].replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&') + '\n19. Test clause.' } })
ok(r.location.includes('ok='), 'new agreement version saved')

console.log(`\nAll ${passed} checks passed.`)
