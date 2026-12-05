import { Hono } from 'hono'
import { raw } from 'hono/html'
import type { AppEnv, Env } from '../lib/env'
import { GuestPage, Flash } from '../views/layout'
import { AgreementDoc, type AgreementData } from '../views/agreementDoc'
import { activeSeasons, availabilityRules, bestPrice, conflictParams, conflictSql, extraLine, holdSql, quoteScooter, rentalDays, vehicleIsFree, type ExtraRow, type Vehicle } from '../lib/pricing'
import { checkPromo, isReturningGuest, usePromo } from '../lib/promo'
import { checkoutHash, checkoutUrl, payhereOn, validNotify } from '../lib/payhere'
import { cardFee, utcToLocal, addDays, fmtDT, getSettings, int, isEmail, lkr, nextRef, normDate, normDT, nowLocal, permitServiceOn, randomToken, str, taxiOn, toMin, todayLocal, waLink } from '../lib/util'
import { bookingByToken, bookingExtras, fillAgreement, moneySummary, permitLabel, STATUS_LABEL, type Booking } from '../lib/bookings'
import { putSignature, putUpload } from '../lib/files'
import { qrSvg } from '../lib/qr'
import { expTotal, isUsd, jeepsFor, maxGuests, toLkr, usd, usdRate } from '../lib/expPrice'
import { agreementPdf, toBase64 } from '../lib/agreementPdf'
import { adminAlertEmail, experienceConfirmedEmail, extensionEmail, scooterConfirmedEmail, sendMail, taxiEmail } from '../lib/email'

const app = new Hono<AppEnv>()

const later = (c: any, p: Promise<unknown>) => {
  try { c.executionCtx.waitUntil(p) } catch { /* not in a request context */ }
}

function alertAdmin(c: any, b: Booking, what: string) {
  const env: Env = c.env
  if (env.ADMIN_NOTIFY_EMAIL) later(c, sendMail(env, env.ADMIN_NOTIFY_EMAIL, `${what}: ${b.ref} · ${b.guest_name}`, adminAlertEmail(env, b, what)))
}

/** Everything the printable agreement needs. Uses the signed snapshot text when the booking is signed. */
async function agreementData(env: Env, b: Booking): Promise<AgreementData> {
  const [extras, settings, ver, damage, pickup, rates] = await Promise.all([
    bookingExtras(env.DB, b.id),
    getSettings(env.DB),
    env.DB.prepare('SELECT title, body FROM agreement_versions WHERE id = ?').bind(b.agreement_version_id).first<{ title: string; body: string }>()
      .then((v) => v || env.DB.prepare('SELECT title, body FROM agreement_versions WHERE active = 1 ORDER BY id DESC LIMIT 1').first<{ title: string; body: string }>()),
    env.DB.prepare('SELECT name, price FROM damage_items WHERE active = 1 AND price > 0 ORDER BY id').all<{ name: string; price: number }>(),
    env.DB.prepare("SELECT i.km, i.fuel, i.items, i.notes, i.created_at, u.name AS staff FROM inspections i LEFT JOIN users u ON u.id = i.staff_id WHERE i.booking_id = ? AND i.stage = 'pickup' ORDER BY i.id LIMIT 1").bind(b.id).first<any>(),
    b.vehicle_id ? env.DB.prepare('SELECT rate_day, rate_3day, rate_week, rate_month FROM vehicles WHERE id = ?').bind(b.vehicle_id).first<any>() : null,
  ])
  const text = b.agreement_text || fillAgreement(ver?.body || '', b, extras, settings)
  return {
    b, extras, settings, text, title: ver?.title || 'Scooter Rental Agreement', damage: damage.results, rates,
    pickup: pickup ? { ...pickup, created_at: utcToLocal(env, pickup.created_at) } : null,
  }
}

/** Build the signed agreement PDF (with the signature image). Saved once in R2 when signed. */
async function buildAgreementPdf(env: Env, b: Booking): Promise<Uint8Array> {
  const sigObj = b.signature_key ? await env.BUCKET.get(b.signature_key) : null
  const sig = sigObj ? new Uint8Array(await sigObj.arrayBuffer()) : null
  return agreementPdf(env, await agreementData(env, b), sig)
}

// ======================= SCOOTER =======================
/**
 * Strict rules for a rental period. Guests must book inside shop hours and with minimum notice.
 * Logged-in staff (walk-ins at the shop) may book from "now" and outside the usual hours.
 */
function validRange(env: Env, start: string, end: string, s: Record<string, string>, staff = false): string | null {
  if (!start || !end) return 'Please choose pickup and return times.'
  if (toMin(end) <= toMin(start)) return 'Return must be after pickup.'
  if (toMin(end) - toMin(start) < 60) return 'The minimum rental is 1 hour.'
  if (toMin(end) - toMin(start) > 90 * 1440) return 'For rentals longer than 90 days please contact us on WhatsApp.'
  const now = toMin(nowLocal(env))
  if (staff) {
    if (toMin(start) < now - 30) return 'Pickup time is in the past.'
    return null
  }
  const notice = int(s.min_notice_min, 60)
  if (toMin(start) < now + notice) return notice >= 60 ? `Online bookings need at least ${Math.round(notice / 60)} hour(s) notice. For a scooter right now, WhatsApp us or visit the shop.` : 'Pickup time is too soon.'
  const open = s.shop_open || '07:00', close = s.shop_close || '20:00'
  const inHours = (t: string) => t.slice(11, 16) >= open && t.slice(11, 16) <= close
  if (!inHours(start)) return `Pickup must be between ${open} and ${close} (shop hours).`
  if (!inHours(end)) return `Return must be between ${open} and ${close} (shop hours).`
  return null
}

async function extrasFor(db: D1Database, applies: 'scooter' | 'experience') {
  return (await db.prepare(`SELECT id, name, price, per, stock FROM extras WHERE active=1 AND applies_to IN (?, 'all') ORDER BY sort, id`).bind(applies).all<ExtraRow>()).results
}

/** How many of a limited-stock extra are already out in this period. */
async function extraInUse(db: D1Database, extraId: number, start: string, end: string, holdMin: number) {
  const r = await db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN be.qty > 0 THEN 1 ELSE 0 END),0) AS n FROM booking_extras be JOIN bookings b ON b.id = be.booking_id
     WHERE be.extra_id = ? AND b.kind='scooter' AND ${holdSql('b', holdMin)} AND b.start_at < ? AND b.end_at > ?`,
  ).bind(extraId, end, start).first<{ n: number }>()
  return r?.n ?? 0
}

app.get('/book/scooter', async (c) => {
  const env = c.env
  const q = c.req.query()
  const start = normDT(q.start) || addDays(todayLocal(env), 1) + ' 09:00'
  const end = normDT(q.end) || addDays(todayLocal(env), 2) + ' 09:00'
  const s = await getSettings(env.DB)
  const isStaff = !!c.get('user')
  const rangeErr = q.start ? validRange(env, start, end, s, isStaff) : null
  const days = rentalDays(start, end)
  const { results: vs } = await env.DB.prepare("SELECT * FROM vehicles WHERE status='active' ORDER BY sort, id").all<Vehicle>()
  const rules = await availabilityRules(env.DB, nowLocal(env))
  const avail = await Promise.all(vs.map((v) => vehicleIsFree(env.DB, v.id, start, end, rules)))
  const chosen = Number(q.vehicle) || vs.find((_, i) => avail[i])?.id || 0
  const deliveryOn = s.delivery_enabled !== '0'
  const allExtras = await extrasFor(env.DB, 'scooter')
  // Hotel delivery is chosen under "Pickup", so it is not repeated as an extra.
  const deliveryExtra = allExtras.find((e) => /delivery/i.test(e.name))
  const extras = allExtras.filter((e) => !/delivery/i.test(e.name))
  const seasons = await activeSeasons(env.DB)
  const permitFee = int(s.permit_service_price)
  const deliveryFee = deliveryExtra ? deliveryExtra.price : int(s.delivery_fee)
  const Opt = (p: { name: string; value: string; checked?: boolean; title: any; text?: any; price?: number; tag?: string }) => (
    <label class="opt"><input type="radio" name={p.name} value={p.value} checked={p.checked} data-price={String(p.price || 0)} />
      <span class="opt-body"><b>{p.title}{p.tag && <em>{p.tag}</em>}</b>{p.text && <span class="small muted">{p.text}</span>}</span></label>
  )
  const Sec = (p: { n: number; title: string; children: any; aside?: any; id?: string }) => (
    <section class="bk-sec" id={p.id}><div class="bk-h"><span class="bk-n">{p.n}</span><h2>{p.title}</h2>{p.aside}</div>{p.children}</section>
  )
  return c.html(
    <GuestPage env={env} title="Book a scooter" wide>
      <div class="steps" aria-hidden="true"><i class="cur"></i><i></i><i></i><i></i></div>
      <h1 style="font-size:30px;margin-bottom:6px">Book a scooter</h1>
      <p class="muted" style="margin:0 0 16px">About 3 minutes. Next you upload your documents and sign online.</p>
      <form method="get" action="/book/scooter" class="bk-sec">
        <div class="bk-h"><span class="bk-n">1</span><h2>When</h2></div>
        {q.vehicle && <input type="hidden" name="vehicle" value={String(q.vehicle)} />}
        <div class="row dp-wrap" style="align-items:end" data-dp="range" data-dp-submit data-min={isStaff ? '' : todayLocal(env)} data-open={s.shop_open || '07:00'} data-close={s.shop_close || '20:00'}>
          <label style="flex:1 1 200px">Pickup<input type="datetime-local" name="start" value={start.replace(' ', 'T')} required /></label>
          <label style="flex:1 1 200px">Return<input type="datetime-local" name="end" value={end.replace(' ', 'T')} required /></label>
        </div>
        <button class="btn dark dp-native">Update</button>
      </form>
      <Flash msg={rangeErr || q.error} kind="bad" />
      {!rangeErr && (
        <form method="post" action="/book/scooter" class="bk" id="bk" data-days={String(days)} data-delivery-fee={String(deliveryFee)} data-permit-fee={String(permitFee)}>
          <input type="hidden" name="start" value={start} />
          <input type="hidden" name="end" value={end} />
          <Sec n={2} title="Choose your scooter" aside={<div class="seg" role="group" aria-label="View"><button type="button" data-view="cards" aria-pressed="true">▦ Cards</button><button type="button" data-view="list" aria-pressed="false">☰ List</button></div>}>
            <div class="vpick cards" data-vpick>
              {vs.map((v, i) => {
                const p = quoteScooter(v, start, end, seasons)
                return (
                  <label class={`vcard${avail[i] ? '' : ' off'}`}>
                    <input type="radio" name="vehicle_id" value={String(v.id)} checked={v.id === chosen && avail[i]} disabled={!avail[i]} required data-price={String(avail[i] ? p.total : 0)} data-name={v.name} />
                    <span class="vimg">{v.photo ? <img src={v.photo} alt="" loading="lazy" /> : <span>🛵</span>}</span>
                    <span class="vbody">
                      <b class="vname">{v.name}</b>
                      <span class="small muted">{avail[i] ? p.breakdown + (p.season ? ` · ${p.season}` : '') : 'Booked for these dates'}</span>
                      {v.deposit > 0 && avail[i] && <span class="tiny muted">Deposit {lkr(v.deposit)} (refundable)</span>}
                    </span>
                    <span class="vprice">{avail[i] ? <><b>{lkr(p.total)}</b><span class="tiny muted">{days} day{days > 1 ? 's' : ''}</span></> : <a class="small" href="/availability">See free dates</a>}</span>
                    <span class="vcheck" aria-hidden="true">✓</span>
                  </label>
                )
              })}
            </div>
          </Sec>
          {extras.length > 0 && (
            <Sec n={3} title="Extras">
              <div class="chipset">
                {extras.map((e) => (
                  <label class="xchip"><input type="checkbox" name="extras" value={String(e.id)} checked={e.price === 0 && e.per !== 'day' && !/delivery/i.test(e.name)} data-price={String(e.price)} data-per={e.per} data-name={e.name} />
                    <span>{e.name}<em>{e.price ? `${lkr(e.price)}${e.per === 'day' ? ' / day' : ''}` : 'free'}</em></span></label>
                ))}
              </div>
            </Sec>
          )}
          <Sec n={4} title="Pickup">
            <div class="opts">
              <Opt name="pickup" value="shop" checked title="Pick up at the Migga shop" text={s.shop_address || 'Hotel Junction, Sigiriya'} />
              {deliveryOn && <Opt name="pickup" value="hotel" title="Deliver to my hotel" text="Sigiriya area. We bring the scooter and collect it." price={deliveryFee} tag={deliveryFee ? `+${lkr(deliveryFee)}` : 'free'} />}
            </div>
          </Sec>
          <Sec n={5} title="Your driving licence">
            <div class="opts">
              {permitServiceOn(env) && <Opt name="permit_option" value="arrange" checked title="Migga arranges my AAC permit" text="We help you get the Sri Lankan recognition permit." price={permitFee} tag={permitFee ? `+${lkr(permitFee)}` : undefined} />}
              <Opt name="permit_option" value="have" checked={!permitServiceOn(env)} title="I have an AAC / DMT permit" text="Home licence + IDP + Sri Lankan permit." />
              <Opt name="permit_option" value="airport" title="I'll get the permit before pickup" text="At the airport counter or the AAC office in Colombo." />
              <Opt name="permit_option" value="valid" title="My own licence is valid in Sri Lanka" text="My licence is accepted here without an AAC / DMT permit. We check it at pickup." />
            </div>
          </Sec>
          <Sec n={6} title="Your details">
            <h3 class="bk-sub">About you</h3>
            <div class="form-grid">
              <label>Full name (as in passport)<input name="guest_name" autocomplete="name" required maxlength={120} /></label>
              <label>Nationality<input name="nationality" autocomplete="country-name" required maxlength={60} /></label>
              <div data-dp="date" data-label="Date of birth"><label>Date of birth<input type="date" name="dob" min="1930-01-01" max={addDays(todayLocal(env), -365 * 18)} required /></label></div>
              <label>Passport number<input name="passport_no" required maxlength={30} autocapitalize="characters" /></label>
            </div>
            <h3 class="bk-sub">Contact</h3>
            <div class="form-grid">
              <label>Email<input type="email" name="email" autocomplete="email" required inputmode="email" /></label>
              <label>Phone / WhatsApp<input type="tel" name="phone" autocomplete="tel" required inputmode="tel" placeholder="+44 7700 900123" /></label>
              <label>Hotel / stay in Sri Lanka<input name="stay_address" required maxlength={200} /></label>
              <label>Emergency contact (name + phone)<input name="emergency_contact" required maxlength={150} /></label>
              <label class="span2">Home address <span class="si">optional</span><input name="home_address" autocomplete="street-address" maxlength={200} /></label>
            </div>
            <h3 class="bk-sub">Driving licence</h3>
            <div class="form-grid">
              <label>Licence number<input name="licence_no" required maxlength={40} /></label>
              <label>Licence country<input name="licence_country" required maxlength={60} /></label>
              <div data-dp="date" data-label="Licence valid until" data-max={addDays(todayLocal(env), 365 * 30)}><label>Licence valid until<input type="date" name="licence_expiry" min={end.slice(0, 10)} required /></label></div>
              <label data-idp>IDP number<input name="idp_no" maxlength={40} required /></label>
              <div data-idp data-dp="date" data-label="IDP valid until" data-max={addDays(todayLocal(env), 365 * 5)}><label>IDP valid until<input type="date" name="idp_expiry" min={end.slice(0, 10)} required /></label></div>
            </div>
            <p class="small muted" data-idp-note hidden style="margin:6px 0 0">International Driving Permit is optional with your licence choice. Bring it if you have one.</p>
          </Sec>
          <Sec n={7} title="Payment">
            <div class="opts">
              <Opt name="payment_pref" value="shop" checked title="Pay at pickup" text={`Cash, or card (+${s.card_fee_pct || 0}% bank fee)`} />
              <Opt name="payment_pref" value="bank" title="Bank transfer before pickup" text="We send the bank details by email." />
              {payhereOn(env) && <Opt name="payment_pref" value="online" title={`Pay a ${int(s.advance_days, 1)}-day advance online now`} text={`By card (+${s.online_fee_pct || 0}% fee). The rest at pickup.`} />}
            </div>
            <details class="bk-more"><summary>Promo code or a note for us</summary>
              <div class="form-grid" style="margin-top:10px">
                <label>Promo code<input name="promo" maxlength={30} autocapitalize="characters" style="text-transform:uppercase" /></label>
                <label>Notes<textarea name="notes" maxlength={1000} style="min-height:44px"></textarea></label>
              </div>
            </details>
          </Sec>
          <p class="small" style="background:var(--warm);border-radius:12px;padding:12px 14px;margin:0"><b>Insurance:</b> scooters have third-party insurance only (full insurance is not offered for foreign riders in Sri Lanka). You pay for any damage, loss or injury yourself, so we strongly advise travel insurance that covers scooters.</p>
          <p class="tiny muted" style="margin:0">Your documents are stored privately and deleted {s.retention_days || 30} days after your rental.</p>
          <div class="bk-bar">
            <span class="bk-sum"><span class="tiny muted">Total</span><b class="bk-total">—</b><span class="bk-what small muted"></span></span>
            <button class="btn big">Continue →</button>
          </div>
        </form>
      )}
      <script src="/js/book.js?v=1" defer></script>
    </GuestPage>,
  )
})

app.post('/book/scooter', async (c) => {
  const env = c.env
  const f = await c.req.parseBody({ all: true })
  const start = normDT(f.start), end = normDT(f.end)
  const back = (msg: string) => c.redirect(`/book/scooter?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&error=${encodeURIComponent(msg)}`)
  const s = await getSettings(env.DB)
  const err = validRange(env, start, end, s, !!c.get('user'))
  if (err) return back(err)
  const rules = await availabilityRules(env.DB, nowLocal(env))
  const v = await env.DB.prepare("SELECT * FROM vehicles WHERE id = ? AND status='active'").bind(int(f.vehicle_id)).first<Vehicle>()
  if (!v) return back('Please choose a scooter.')
  const g = {
    guest_name: str(f.guest_name, 120), nationality: str(f.nationality, 60), dob: normDate(f.dob), passport_no: str(f.passport_no, 30).toUpperCase(),
    email: str(f.email, 160).toLowerCase(), phone: str(f.phone, 30), stay_address: str(f.stay_address, 200), home_address: str(f.home_address, 200),
    emergency_contact: str(f.emergency_contact, 150), licence_no: str(f.licence_no, 40), licence_country: str(f.licence_country, 60), idp_no: str(f.idp_no, 40),
  }
  if (!g.guest_name || !g.passport_no || !g.phone || !g.licence_no || !g.emergency_contact || !g.stay_address) return back('Please fill in all required details.')
  if (!isEmail(g.email)) return back('Please enter a valid email address.')
  const allowed = permitServiceOn(env) ? ['arrange', 'have', 'airport', 'valid'] : ['have', 'airport', 'valid']
  const permit = allowed.includes(String(f.permit_option)) ? String(f.permit_option) : 'airport'
  const payment = String(f.payment_pref) === 'bank' ? 'bank' : String(f.payment_pref) === 'online' && payhereOn(env) ? 'online' : 'shop'
  const licenceExp = normDate(f.licence_expiry), idpExp = normDate(f.idp_expiry)
  if (!licenceExp || licenceExp < end.slice(0, 10)) return back('Your driving licence must be valid until the end of the rental.')
  if (permit !== 'valid' && (!g.idp_no || !idpExp)) return back('Please enter your International Driving Permit number and expiry date.')
  if (idpExp && idpExp < end.slice(0, 10) && permit !== 'valid') return back('Your International Driving Permit must be valid until the end of the rental.')
  const days = rentalDays(start, end)
  const price = quoteScooter(v, start, end, await activeSeasons(env.DB)).total

  // Extras
  const ids = new Set((Array.isArray(f.extras) ? f.extras : f.extras ? [f.extras] : []).map((x) => int(x)))
  const all = await extrasFor(env.DB, 'scooter')
  const lines = []
  for (const e of all.filter((e) => ids.has(e.id))) {
    if (e.stock != null && (await extraInUse(env.DB, e.id, start, end, rules.hold)) >= e.stock) return back(`Sorry, "${e.name}" is not available for these dates.`)
    lines.push(extraLine(e, days, 1))
  }
  const wantsDelivery = String(f.pickup) === 'hotel' && s.delivery_enabled !== '0'
  const deliveryExtra = all.find((e) => /delivery/i.test(e.name))
  if (wantsDelivery && deliveryExtra && !lines.some((l) => /delivery/i.test(l.name))) lines.push(extraLine(deliveryExtra, days, 1))
  else if (wantsDelivery && !deliveryExtra && int(s.delivery_fee))
    lines.push({ extra_id: null as any, name: 'Hotel delivery & collection', qty: 1, unit_price: int(s.delivery_fee), total: int(s.delivery_fee) })
  if (permit === 'arrange' && int(s.permit_service_price))
    lines.push({ extra_id: null as any, name: 'AAC permit service', qty: 1, unit_price: int(s.permit_service_price), total: int(s.permit_service_price) })
  const extrasTotal = lines.reduce((a, l) => a + l.total, 0)
  // Discounts: a promo code, or the returning-guest discount (whichever is bigger).
  const promo = await checkPromo(env.DB, str(f.promo, 30), 'scooter', start.slice(0, 10), price + extrasTotal)
  if (promo && 'error' in promo) return back(promo.error)
  let discount = promo ? promo.discount : 0
  const repeatPct = int(s.repeat_discount_pct)
  if (repeatPct > 0 && (await isReturningGuest(env.DB, g.email, g.passport_no))) discount = Math.max(discount, Math.round(((price + extrasTotal) * repeatPct) / 100))
  const promoCode = promo && discount === promo.discount ? promo.code : discount ? 'RETURNING' : ''

  const ag = await env.DB.prepare('SELECT id FROM agreement_versions WHERE active = 1 ORDER BY id DESC LIMIT 1').first<{ id: number }>()
  const ref = await nextRef(env.DB, 'MS', start.slice(0, 4))
  const token = randomToken(24)
  const pickup = wantsDelivery ? `Delivered to: ${g.stay_address}` : s.shop_address || 'Migga shop, Sigiriya'
  // Check and insert in ONE statement, so two guests can never book the same scooter for the same time.
  const vals = [ref, token, g.guest_name, g.email, g.phone, g.nationality, g.dob, g.passport_no, g.home_address, g.stay_address, g.emergency_contact,
    g.licence_no, g.licence_country, g.idp_no, permit, v.id, start, end, pickup, price, extrasTotal, price + extrasTotal - discount, v.deposit,
    (v.owner_rate_day || 0) * days, payment, ag?.id ?? null, str(f.notes, 1000), licenceExp, idpExp, promoCode, discount]
  const ins = await env.DB.prepare(
    `INSERT INTO bookings (ref, token, kind, status, guest_name, email, phone, nationality, dob, passport_no, home_address, stay_address, emergency_contact,
      licence_no, licence_country, idp_no, permit_option, vehicle_id, start_at, end_at, pickup_location, rental_price, extras_total, total, deposit, cost,
      payment_pref, agreement_version_id, notes, licence_expiry, idp_expiry, promo_code, discount)
     SELECT ?1, ?2, 'scooter', 'pending', ${vals.slice(2).map((_, i) => `?${i + 3}`).join(', ')}
     WHERE NOT ${conflictSql(vals.length)} RETURNING id`,
  ).bind(...vals, ...conflictParams(v.id, start, end, rules)).first<{ id: number }>()
  if (!ins) return back('Sorry, that scooter is not available for these times. Please choose another scooter or other times.')
  if (promo && promoCode === promo.code) await usePromo(env.DB, promo.code)
  if (lines.length)
    await env.DB.batch(lines.map((l) => env.DB.prepare('INSERT INTO booking_extras (booking_id, extra_id, name, qty, unit_price, total) VALUES (?,?,?,?,?,?)')
      .bind(ins!.id, l.extra_id ?? null, l.name, l.qty, l.unit_price, l.total)))
  return c.redirect(`/b/${token}/docs`)
})

// ---------- Step 2: documents ----------
const DOCS: [string, string, boolean, string][] = [
  ['passport', 'Passport photo page', true, 'The page with your photo, name and passport number.'],
  ['licence', 'Driving licence', true, 'Front side, showing the motorcycle (A) category.'],
  ['idp', 'International Driving Permit', true, 'The physical 1949 IDP booklet: page with your photo and categories.'],
  ['permit', 'AAC / DMT permit', false, 'Only if you already have it.'],
]
const docRequired = (b: Booking, type: string, req: boolean) => req && !(type === 'idp' && b.permit_option === 'valid')

async function docTypes(db: D1Database, bookingId: number) {
  return new Set((await db.prepare('SELECT DISTINCT type FROM documents WHERE booking_id = ?').bind(bookingId).all<{ type: string }>()).results.map((r) => r.type))
}

app.get('/b/:token/docs', async (c) => {
  const b = await bookingByToken(c.env.DB, c.req.param('token'))
  if (!b || b.kind !== 'scooter') return c.notFound()
  if (b.status === 'cancelled') return c.redirect(`/b/${b.token}`)
  const have = await docTypes(c.env.DB, b.id)
  return c.html(
    <GuestPage env={c.env} title="Your documents">
      <div class="steps" aria-hidden="true"><i class="on"></i><i class="cur"></i><i></i><i></i></div>
      <h1 style="font-size:28px;margin-bottom:4px">Upload your documents</h1>
      <p class="muted" style="margin:0 0 14px">{b.ref} · {b.vehicle_name} · {fmtDT(b.start_at)} → {fmtDT(b.end_at)}</p>
      <Flash msg={c.req.query('error')} kind="bad" />
      <div class="doc-tips small"><span>💡 Flat on a table</span><span>No glare or shadows</span><span>All 4 corners visible</span></div>
      <form method="post" enctype="multipart/form-data" class="stack" data-docs>
        {DOCS.map(([type, label, req, hint]) => {
          const need = docRequired(b, type, req), done = have.has(type)
          return (
            <div class={`drop${done ? ' done' : ''}`} data-drop data-required={need && !done ? '1' : '0'}>
              <div class="drop-head">
                <span class="drop-ic" aria-hidden="true">{done ? '✓' : type === 'passport' ? '🛂' : type === 'permit' ? '📄' : '🪪'}</span>
                <span class="drop-t"><b>{label}</b>{need ? <span class="si req">required</span> : <span class="si">optional</span>}<br /><span class="small muted">{hint}</span></span>
              </div>
              <div class="drop-zone" tabindex={0} role="button" aria-label={`Add ${label}`}>
                <img class="drop-prev" alt="" hidden />
                <span class="drop-msg">{done ? <><b>Uploaded ✓</b> · tap to replace</> : <><b>Drag a photo here</b> or tap to choose</>}</span>
              </div>
              <div class="drop-btns">
                <button type="button" class="btn dark sm" data-cam>📷 Take photo</button>
                <button type="button" class="btn ghost sm" data-pick>Choose file</button>
              </div>
              <input type="file" name={type} accept="image/*,application/pdf" hidden data-file />
              <input type="file" accept="image/*" capture="environment" hidden data-camfile />
            </div>
          )
        })}
        {b.permit_option === 'have' && <label>AAC / DMT permit number<input name="permit_no" value={b.permit_no} maxlength={40} /></label>}
        <p class="tiny muted" style="margin:0">Photos or PDF, max 10 MB each (photos are made smaller automatically). Stored privately, seen only by Migga staff, deleted after your rental.</p>
        <button class="btn big" data-docs-next>Next: sign the agreement</button>
      </form>
      <script src="/js/docs.js?v=1" defer></script>
    </GuestPage>,
  )
})

app.post('/b/:token/docs', async (c) => {
  const env = c.env
  const b = await bookingByToken(env.DB, c.req.param('token'))
  if (!b || b.kind !== 'scooter' || b.status === 'cancelled') return c.notFound()
  const f = await c.req.parseBody()
  try {
    for (const [type] of DOCS) {
      const up = await putUpload(env.BUCKET, `bookings/${b.ref}`, f[type])
      if (up) {
        await env.DB.prepare('DELETE FROM documents WHERE booking_id = ? AND type = ?').bind(b.id, type).run()
        await env.DB.prepare('INSERT INTO documents (booking_id, type, r2_key, content_type) VALUES (?,?,?,?)').bind(b.id, type, up.key, up.type).run()
      }
    }
  } catch (e: any) {
    return c.redirect(`/b/${b.token}/docs?error=${encodeURIComponent(e.message || 'Upload failed')}`)
  }
  if (f.permit_no != null) await env.DB.prepare('UPDATE bookings SET permit_no = ? WHERE id = ?').bind(str(f.permit_no, 40), b.id).run()
  const have = await docTypes(env.DB, b.id)
  const missing = DOCS.filter(([t, , req]) => docRequired(b, t, req) && !have.has(t)).map(([, l]) => l)
  if (missing.length) return c.redirect(`/b/${b.token}/docs?error=${encodeURIComponent('Still needed: ' + missing.join(', '))}`)
  return c.redirect(`/b/${b.token}/sign`)
})

// ---------- Step 3: sign ----------
app.get('/b/:token/sign', async (c) => {
  const env = c.env
  const b = await bookingByToken(env.DB, c.req.param('token'))
  if (!b || b.kind !== 'scooter') return c.notFound()
  if (b.signed_at) return c.redirect(`/b/${b.token}`)
  const data = await agreementData(env, b)
  return c.html(
    <GuestPage env={env} title="Sign the agreement">
      <div class="steps" aria-hidden="true"><i class="on"></i><i class="on"></i><i class="cur"></i><i></i></div>
      <h1 style="font-size:28px">Check and sign your agreement</h1>
      <Flash msg={c.req.query('error')} kind="bad" />
      <div class="read-bar" data-readbar><span>Please read the whole agreement. The sign box opens at the end.</span><i><b></b></i></div>
      <div class="adoc-scroll" data-adoc><AgreementDoc {...data} env={env} /><div data-adoc-end aria-hidden="true"></div></div>
      <form method="post" class="stack mt sign-form" data-signform>
        <div class="notice ok" style="margin:0">✓ Thanks for reading. Please confirm and sign below.</div>
        <label class="check"><input type="checkbox" name="agree" value="1" required /> I have read and agree to this rental agreement.</label>
        {b.kind === 'scooter' && <label class="check"><input type="checkbox" name="insurance" value="1" required /> <span>I understand the scooter has <b>third-party insurance only</b>, and I pay personally for any damage, loss, injuries or costs.</span></label>}
        <div>
          <div class="row between"><b>Sign here</b><button type="button" class="btn ghost sm" data-clear>Clear</button></div>
          <canvas class="sigpad mt" aria-label="Signature pad"></canvas>
        </div>
        <input type="hidden" name="signature" />
        <button class="btn big">Sign and confirm booking</button>
      </form>
      <script src="/js/sign.js?v=2" defer></script>
    </GuestPage>,
  )
})

app.post('/b/:token/sign', async (c) => {
  const env = c.env
  const b = await bookingByToken(env.DB, c.req.param('token'))
  if (!b || b.kind !== 'scooter' || b.status === 'cancelled') return c.notFound()
  if (b.signed_at) return c.redirect(`/b/${b.token}`)
  const f = await c.req.parseBody()
  if (f.agree !== '1' || (b.kind === 'scooter' && f.insurance !== '1')) return c.redirect(`/b/${b.token}/sign?error=${encodeURIComponent('Please tick both boxes to agree.')}`)
  let key: string
  try { key = await putSignature(env.BUCKET, `bookings/${b.ref}`, String(f.signature || '')) }
  catch (e: any) { return c.redirect(`/b/${b.token}/sign?error=${encodeURIComponent(e.message)}`) }
  // If the scooter got taken meanwhile (pending hold expired), stop here.
  if (b.status === 'pending' && !(await vehicleIsFree(env.DB, b.vehicle_id!, b.start_at, b.end_at!, await availabilityRules(env.DB, nowLocal(env)), b.id)))
    return c.redirect(`/b/${b.token}?error=${encodeURIComponent('Sorry, this scooter was booked by someone else. Please contact us on WhatsApp and we will help.')}`)
  const extras = await bookingExtras(env.DB, b.id)
  const s = await getSettings(env.DB)
  const ag = await env.DB.prepare('SELECT body FROM agreement_versions WHERE id = ?').bind(b.agreement_version_id).first<{ body: string }>()
  const text = fillAgreement(ag?.body || '', b, extras, s)
  const ip = c.req.header('cf-connecting-ip') || ''
  await env.DB.prepare(`UPDATE bookings SET agreement_text=?, signature_key=?, signed_at=?, signed_ip=?, status=CASE WHEN status='pending' THEN 'confirmed' ELSE status END WHERE id=?`)
    .bind(text, key, nowLocal(env), ip, b.id).run()
  const nb = (await bookingByToken(env.DB, b.token))!
  if (b.status === 'pending') {
    const html = scooterConfirmedEmail(env, nb, extras, await moneySummary(env.DB, nb), s)
    later(c, (async () => {
      // Signed agreement as PDF: kept in R2 and attached to the confirmation email.
      let files: { filename: string; content: string; mimeType: string }[] = []
      try {
        const pdf = await buildAgreementPdf(env, nb)
        const key = `bookings/${nb.ref}/agreement-${nb.ref}.pdf`
        await env.BUCKET.put(key, pdf, { httpMetadata: { contentType: 'application/pdf' } })
        await env.DB.prepare('UPDATE bookings SET agreement_pdf_key = ? WHERE id = ?').bind(key, nb.id).run()
        files = [{ filename: `Migga-Rental-Agreement-${nb.ref}.pdf`, content: toBase64(pdf), mimeType: 'application/pdf' }]
      } catch (e) { console.error('agreement pdf failed', nb.ref, e) }
      await sendMail(env, nb.email, `Booking confirmed ${nb.ref} · Migga Scooter Rental`, html, files)
    })())
    alertAdmin(c, nb, 'New scooter booking')
  }
  if (b.payment_pref === 'online' && payhereOn(env)) return c.redirect(`/b/${b.token}/pay`)
  return c.redirect(`/b/${b.token}?signed=1`)
})

// ======================= EXPERIENCES =======================
app.post('/book/experience/:slug', async (c) => {
  const env = c.env
  const slug = c.req.param('slug')
  const e = await env.DB.prepare('SELECT * FROM experiences WHERE slug = ? AND active = 1').bind(slug).first<any>()
  if (!e) return c.notFound()
  const f = await c.req.parseBody({ all: true })
  const back = (m: string) => c.redirect(`/experiences/${slug}?error=${encodeURIComponent(m)}`)
  const date = normDate(f.date)
  const slot = String(f.slot || '').trim()
  if (!date || date < todayLocal(env)) return back('Please choose a date from today onwards.')
  if (!e.slots.split(',').map((x: string) => x.trim()).includes(slot)) return back('Please choose a start time.')
  const pax = Math.max(1, Math.min(int(f.pax, 1), maxGuests(e)))
  const jeeps = jeepsFor(e, pax)
  const name = str(f.guest_name, 120), email = str(f.email, 160).toLowerCase(), phone = str(f.phone, 30), hotel = str(f.pickup_location, 200)
  if (!name || !phone || !hotel) return back('Please fill in your name, phone and pickup hotel.')
  if (!isEmail(email)) return back('Please enter a valid email address.')
  const start = `${date} ${slot}`
  if (toMin(start) < toMin(nowLocal(env))) return back('That time has already passed.')
  // Safaris: capacity = jeeps per time slot. Others: bookings per slot.
  const used = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN jeeps > 0 THEN jeeps ELSE 1 END), 0) AS j FROM bookings WHERE kind='experience' AND experience_id=? AND start_at=? AND status IN ('pending','confirmed','active')").bind(e.id, start).first<{ n: number; j: number }>()
  if (jeeps ? (used?.j ?? 0) + jeeps > e.capacity : (used?.n ?? 0) >= e.capacity) return back(jeeps ? 'Sorry, we do not have enough jeeps free at that time. Please choose another time or date, or message us on WhatsApp.' : 'Sorry, that time is fully booked. Please choose another time or date.')
  const own = expTotal(e, pax)
  const price = toLkr(own, e, usdRate(await getSettings(env.DB)))
  const usdTotal = isUsd(e) ? own : 0
  const ids = new Set((Array.isArray(f.extras) ? f.extras : f.extras ? [f.extras] : []).map((x) => int(x)))
  const lines = (await extrasFor(env.DB, 'experience')).filter((x) => ids.has(x.id)).map((x) => extraLine(x, 1, pax))
  const extrasTotal = lines.reduce((a, l) => a + l.total, 0)
  const promo = await checkPromo(env.DB, str(f.promo, 30), 'experience', date, price + extrasTotal)
  if (promo && 'error' in promo) return back(promo.error)
  const discount = promo ? promo.discount : 0
  const ref = await nextRef(env.DB, 'MX', date.slice(0, 4))
  const token = randomToken(24)
  const r = await env.DB.prepare(
    `INSERT INTO bookings (ref, token, kind, status, guest_name, email, phone, experience_id, start_at, pax, jeeps, usd_total, pickup_location, rental_price, extras_total, total, cost, notes, promo_code, discount)
     VALUES (?,?,'experience','confirmed',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
  ).bind(ref, token, name, email, phone, e.id, start, pax, jeeps, usdTotal, hotel, price, extrasTotal, price + extrasTotal - discount, e.cost * Math.max(1, jeeps), str(f.notes, 1000), promo ? promo.code : '', discount).first<{ id: number }>()
  if (promo) await usePromo(env.DB, promo.code)
  if (lines.length) await env.DB.batch(lines.map((l) => env.DB.prepare('INSERT INTO booking_extras (booking_id, extra_id, name, qty, unit_price, total) VALUES (?,?,?,?,?,?)').bind(r!.id, l.extra_id, l.name, l.qty, l.unit_price, l.total)))
  const b = (await bookingByToken(env.DB, token))!
  later(c, sendMail(env, email, `Confirmed: ${b.experience_name} · ${b.ref}`, experienceConfirmedEmail(env, b, await bookingExtras(env.DB, b.id), await moneySummary(env.DB, b))))
  alertAdmin(c, b, `New booking: ${b.experience_name}`)
  // Safari managers get the same alert.
  const managers = (await env.DB.prepare("SELECT email FROM users WHERE role = 'safari' AND active = 1").all<{ email: string }>()).results
  for (const m of managers) later(c, sendMail(env, m.email, `New safari booking: ${b.ref} · ${b.guest_name}`, adminAlertEmail(env, b, `New booking: ${b.experience_name}`)))
  return c.redirect(`/b/${token}`)
})

// ======================= TAXI =======================
app.post('/book/taxi', async (c) => {
  const env = c.env
  if (!taxiOn(env)) return c.notFound()
  const f = await c.req.parseBody()
  const back = (m: string) => c.redirect(`/taxi?error=${encodeURIComponent(m)}`)
  const start = normDT(f.start)
  if (!start || toMin(start) < toMin(nowLocal(env))) return back('Please choose a pickup date and time in the future.')
  const name = str(f.guest_name, 120), email = str(f.email, 160).toLowerCase(), phone = str(f.phone, 30)
  if (!name || !phone) return back('Please fill in your name and phone.')
  if (!isEmail(email)) return back('Please enter a valid email address.')
  const vt = ['car', 'van', 'tuk'].includes(String(f.vehicle_type)) ? String(f.vehicle_type) : 'car'
  const route = int(f.route_id) ? await env.DB.prepare('SELECT * FROM taxi_routes WHERE id = ? AND active = 1').bind(int(f.route_id)).first<any>() : null
  const dest = route ? route.destination : str(f.destination_other, 200)
  if (!dest) return back('Please choose or type your destination.')
  const s = await getSettings(env.DB)
  let price = route ? (vt === 'van' ? route.price_van : vt === 'car' ? route.price_car : 0) : 0
  if (!price && route?.km) {
    const rate = int(vt === 'van' ? s.taxi_rate_km_van : s.taxi_rate_km_car)
    if (rate) price = Math.max(int(s.taxi_min_fare), Math.ceil((route.km * rate) / 500) * 500)
  }
  const commission = Math.round((price * int(s.taxi_commission_pct, 10)) / 100)
  const ref = await nextRef(env.DB, 'MT', start.slice(0, 4))
  const token = randomToken(24)
  await env.DB.prepare(
    `INSERT INTO bookings (ref, token, kind, status, guest_name, email, phone, start_at, pax, pickup_location, destination, vehicle_type, rental_price, total, commission, notes)
     VALUES (?,?,'taxi','pending',?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(ref, token, name, email, phone, start, Math.max(1, Math.min(int(f.pax, 1), 14)), str(f.pickup_location, 200) || 'Sigiriya', dest, vt, price, price, commission, str(f.notes, 300)).run()
  const b = (await bookingByToken(env.DB, token))!
  later(c, sendMail(env, email, `Taxi request received · ${b.ref}`, taxiEmail(env, b, 'received')))
  alertAdmin(c, b, `Taxi request to ${dest}`)
  return c.redirect(`/b/${token}`)
})

// ======================= GUEST BOOKING PAGE =======================
app.get('/b/:token', async (c) => {
  const env = c.env
  const b = await bookingByToken(env.DB, c.req.param('token'))
  if (!b) return c.notFound()
  const extras = await bookingExtras(env.DB, b.id)
  const m = await moneySummary(env.DB, b)
  const ext = await env.DB.prepare("SELECT * FROM extensions WHERE booking_id = ? ORDER BY id DESC").bind(b.id).all<any>()
  const title = b.kind === 'scooter' ? `${b.vehicle_name}` : b.kind === 'experience' ? `${b.experience_name}` : `Taxi to ${b.destination}`
  const unfinished = b.kind === 'scooter' && b.status === 'pending'
  return c.html(
    <GuestPage env={env} title={b.ref}>
      {c.req.query('signed') && <div class="notice">Booking confirmed! We emailed your confirmation and signed agreement to {b.email}.</div>}
      <Flash msg={c.req.query('error')} kind="bad" />
      <Flash msg={c.req.query('ok')} />
      <div class="row between mt"><h1 style="font-size:28px;margin:0">{title}</h1><span class={`badge ${b.status === 'cancelled' ? 'bad' : b.status === 'pending' ? 'warn' : 'ok'}`}>{b.kind === 'taxi' && b.status === 'pending' ? 'Waiting for confirmation' : STATUS_LABEL[b.status]}</span></div>
      <p class="muted">Booking {b.ref} · {b.guest_name}</p>
      {unfinished && (
        <div class="notice warn">Your booking is not finished yet. <a href={`/b/${b.token}/docs`}>Upload documents</a> and <a href={`/b/${b.token}/sign`}>sign the agreement</a> to confirm it.</div>
      )}
      {b.kind === 'scooter' && !unfinished && b.status !== 'cancelled' && (
        <div class="card stack" style="align-items:center;text-align:center">
          <div class="qr">{raw(qrSvg(`${env.SITE_URL}/staff/booking/${b.ref}`))}</div>
          <b style="font-family:var(--head);font-size:22px;letter-spacing:1px">{b.ref}</b>
          <span class="small muted">Show this QR code at the Migga shop.</span>
        </div>
      )}
      <div class="card mt">
        <dl class="kv">
          {b.kind === 'scooter' && <><dt>Scooter</dt><dd>{b.vehicle_name} · {b.plate}</dd><dt>Pickup</dt><dd>{fmtDT(b.start_at)}</dd><dt>Return</dt><dd>{fmtDT(b.end_at)}</dd><dt>Where</dt><dd>{b.pickup_location}</dd><dt>Permit</dt><dd>{permitLabel(b)}</dd></>}
          {b.kind === 'experience' && <><dt>When</dt><dd>{fmtDT(b.start_at)}</dd><dt>Guests</dt><dd>{b.pax}{b.jeeps > 0 ? ` · ${b.jeeps} ${b.jeeps === 1 ? 'jeep' : 'jeeps'}` : ''}</dd>{b.usd_total > 0 && <><dt>Price</dt><dd><b>{usd(b.usd_total)}</b> <span class="small muted">(about {lkr(b.rental_price)}) · pay in USD or LKR</span></dd></>}<dt>Pickup</dt><dd>{b.pickup_location}</dd></>}
          {b.kind === 'taxi' && <><dt>From</dt><dd>{b.pickup_location}</dd><dt>To</dt><dd>{b.destination}</dd><dt>Pickup</dt><dd>{fmtDT(b.start_at)}</dd><dt>Vehicle</dt><dd>{b.vehicle_type}</dd>{b.driver_name && b.driver_status === 'accepted' && <><dt>Driver</dt><dd>{b.driver_name} · <a href={`tel:${b.driver_phone}`}>{b.driver_phone}</a></dd></>}</>}
          <dt>{b.kind === 'taxi' ? 'Trip price' : 'Price'}</dt><dd>{b.rental_price ? lkr(b.rental_price) : 'We will confirm'}</dd>
          {extras.map((e) => <><dt>{e.name}{e.qty > 1 ? ` ×${e.qty}` : ''}</dt><dd>{e.total ? lkr(e.total) : 'Free'}</dd></>)}
          {b.discount > 0 && <><dt>Discount{b.promo_code && b.promo_code !== 'RETURNING' ? ` (${b.promo_code})` : b.promo_code === 'RETURNING' ? ' (welcome back)' : ''}</dt><dd>−{lkr(b.discount)}</dd></>}
          {m.charges > 0 && <><dt>Other charges</dt><dd>{lkr(m.charges)}</dd></>}
          <dt><b>Total</b></dt><dd><b>{b.total ? lkr(m.due) : '—'}</b></dd>
          {m.paid > 0 && <><dt>Paid</dt><dd>{lkr(m.paid)}</dd></>}
          {b.deposit > 0 && <><dt>Refundable deposit</dt><dd>{lkr(b.deposit)}</dd></>}
        </dl>
      </div>
      {payhereOn(env) && m.balance > 0 && b.total > 0 && !unfinished && ['confirmed', 'active'].includes(b.status) && (
        <p class="mt"><a class="btn big" href={`/b/${b.token}/pay`}>{m.paid > 0 ? 'Pay the balance online' : b.kind === 'scooter' ? 'Pay advance online by card' : 'Pay online by card'}</a></p>
      )}
      {c.req.query('paid') && <div class="notice mt">Thank you! Your payment is being confirmed. You will get an email receipt from PayHere.</div>}
      {b.kind === 'scooter' && b.signed_at && <p class="mt"><a class="btn ghost" href={`/b/${b.token}/agreement`}>View signed agreement</a></p>}
      {b.kind === 'scooter' && ['confirmed', 'active'].includes(b.status) && b.end_at && (
        <form method="post" action={`/b/${b.token}/extend`} class="card stack mt">
          <h2 style="font-size:20px;margin:0">Need more time?</h2>
          {ext.results.filter((x) => x.status === 'pending').map((x) => <div class="notice warn">Extension to {fmtDT(x.new_end_at)} requested, waiting for confirmation.</div>)}
          <div data-dp="datetime" data-label="New return" data-min={b.end_at.slice(0, 10)}><label>New return time<input type="datetime-local" name="new_end" min={b.end_at.replace(' ', 'T')} value={addDays(b.end_at, 1).replace(' ', 'T')} required /></label></div>
          <button class="btn dark">Request extension</button>
        </form>
      )}
      <p class="small muted mt">Questions? <a href={waLink(env.WHATSAPP, `Hi Migga, about booking ${b.ref}`)}>WhatsApp us</a></p>
    </GuestPage>,
  )
})

app.post('/b/:token/extend', async (c) => {
  const env = c.env
  const b = await bookingByToken(env.DB, c.req.param('token'))
  if (!b || b.kind !== 'scooter' || !['confirmed', 'active'].includes(b.status) || !b.end_at) return c.notFound()
  const f = await c.req.parseBody()
  const newEnd = normDT(f.new_end)
  if (!newEnd || toMin(newEnd) <= toMin(b.end_at)) return c.redirect(`/b/${b.token}?error=${encodeURIComponent('Please choose a time after your current return time.')}`)
  if (!(await vehicleIsFree(env.DB, b.vehicle_id!, b.end_at, newEnd, await availabilityRules(env.DB, nowLocal(env)), b.id)))
    return c.redirect(`/b/${b.token}?error=${encodeURIComponent('Sorry, the scooter is booked by someone else then. WhatsApp us and we will try to help.')}`)
  const v = await env.DB.prepare('SELECT rate_day FROM vehicles WHERE id = ?').bind(b.vehicle_id).first<{ rate_day: number }>()
  const amount = rentalDays(b.end_at, newEnd) * (v?.rate_day || 0)
  await env.DB.prepare("UPDATE extensions SET status='rejected' WHERE booking_id = ? AND status='pending'").bind(b.id).run()
  await env.DB.prepare('INSERT INTO extensions (booking_id, new_end_at, amount) VALUES (?,?,?)').bind(b.id, newEnd, amount).run()
  later(c, sendMail(env, b.email, `Extension requested · ${b.ref}`, extensionEmail(env, b, newEnd, amount, false)))
  alertAdmin(c, b, `Extension request to ${fmtDT(newEnd)}`)
  return c.redirect(`/b/${b.token}?ok=${encodeURIComponent('Extension requested. We confirm by email shortly.')}`)
})

// ======================= ONLINE PAYMENT (PayHere) =======================
/** How much the guest pays online now: scooters = advance (N days of rent), others = full balance. */
async function onlineAmount(env: Env, b: Booking) {
  const m = await moneySummary(env.DB, b)
  const s = await getSettings(env.DB)
  let base = m.balance
  if (b.kind === 'scooter' && m.paid === 0) {
    const v = await env.DB.prepare('SELECT rate_day FROM vehicles WHERE id = ?').bind(b.vehicle_id).first<{ rate_day: number }>()
    base = Math.min(m.balance, Math.max(1, int(s.advance_days, 1)) * (v?.rate_day || 0))
  }
  const pct = Number(s.online_fee_pct || 0)
  const fee = cardFee(base, pct)
  return { base, fee, pct, total: base + fee }
}

app.get('/b/:token/pay', async (c) => {
  const env = c.env
  const b = await bookingByToken(env.DB, c.req.param('token'))
  if (!b || !payhereOn(env)) return c.notFound()
  if (b.kind === 'scooter' && !b.signed_at) return c.redirect(`/b/${b.token}/sign`)
  if (!['confirmed', 'active'].includes(b.status)) return c.redirect(`/b/${b.token}`)
  const a = await onlineAmount(env, b)
  if (a.base <= 0) return c.redirect(`/b/${b.token}`)
  const orderId = `${b.ref}-${Date.now().toString(36).toUpperCase()}`
  const [first, ...rest] = b.guest_name.split(' ')
  const site = env.SITE_URL
  const fields: Record<string, string> = {
    merchant_id: env.PAYHERE_MERCHANT_ID!, return_url: `${site}/b/${b.token}?paid=1`, cancel_url: `${site}/b/${b.token}?error=${encodeURIComponent('Payment cancelled. You can try again or pay at the shop.')}`,
    notify_url: `${site}/payhere/notify`, order_id: orderId, items: `${b.kind === 'scooter' ? 'Scooter rental' : b.experience_name || 'Booking'} ${b.ref}`,
    currency: 'LKR', amount: a.total.toFixed(2), first_name: first || b.guest_name, last_name: rest.join(' ') || '-', email: b.email, phone: b.phone,
    address: b.stay_address || 'Sigiriya', city: 'Sigiriya', country: 'Sri Lanka', custom_1: String(a.base), custom_2: b.token,
    hash: await checkoutHash(env, orderId, a.total),
  }
  return c.html(
    <GuestPage env={env} title="Pay online">
      <h1 style="font-size:28px">Pay online</h1>
      <div class="card"><dl class="kv">
        <dt>{b.kind === 'scooter' ? 'Advance payment' : 'Payment'}</dt><dd>{lkr(a.base)}</dd>
        {a.fee > 0 && <><dt>Card service fee ({a.pct}%)</dt><dd>{lkr(a.fee)}</dd></>}
        <dt><b>Total now</b></dt><dd><b>{lkr(a.total)}</b></dd>
      </dl></div>
      <form method="post" action={checkoutUrl(env)} class="stack mt">
        {Object.entries(fields).map(([k, v]) => <input type="hidden" name={k} value={v} />)}
        <button class="btn big">Continue to secure payment (PayHere)</button>
        <a class="btn ghost" href={`/b/${b.token}?signed=1`}>Pay later at the shop</a>
      </form>
      <p class="tiny muted mt">Payments are processed by PayHere, approved by the Central Bank of Sri Lanka. Migga never sees your card details.</p>
    </GuestPage>,
  )
})

// PayHere calls this server-to-server after a payment.
app.post('/payhere/notify', async (c) => {
  const env = c.env
  if (!payhereOn(env)) return c.text('off', 404)
  const f = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]))
  if (!(await validNotify(env, f))) return c.text('bad signature', 400)
  if (f.status_code !== '2') return c.text('ok')
  const b = await bookingByToken(env.DB, f.custom_2 || '')
  if (!b || !f.order_id.startsWith(b.ref + '-')) return c.text('unknown order', 404)
  const paid = Math.round(Number(f.payhere_amount))
  const base = Math.min(paid, Math.max(0, int(f.custom_1)))
  const fee = paid - base
  const pct = Number((await getSettings(env.DB)).online_fee_pct || 0)
  const today = todayLocal(env), biz = b.kind === 'scooter' ? 'scooter' : b.kind === 'experience' ? 'experience' : 'taxi'
  // ext_ref is unique, so a repeated notification is ignored.
  const first = await env.DB.prepare("INSERT OR IGNORE INTO payments (booking_id, business, kind, method, amount, note, ext_ref, paid_on) VALUES (?,?, 'rental', 'online', ?, ?, ?, ?)")
    .bind(b.id, biz, base, `PayHere ${f.payment_id} (${f.method || 'card'})`, `payhere:${f.payment_id}`, today).run()
  if (!first.meta.changes) return c.text('ok')
  const ops = []
  if (fee > 0) {
    ops.push(env.DB.prepare("INSERT INTO charges (booking_id, type, description, amount) VALUES (?, 'other', ?, ?)").bind(b.id, `Online card fee ${pct}%`, fee))
    ops.push(env.DB.prepare("INSERT INTO payments (booking_id, business, kind, method, amount, note, ext_ref, paid_on) VALUES (?,?, 'charge', 'online', ?, 'Online card fee', ?, ?)").bind(b.id, biz, fee, `payhere-fee:${f.payment_id}`, today))
  }
  const cut = Math.round((paid * pct) / 100)
  if (cut > 0) ops.push(env.DB.prepare("INSERT INTO expenses (business, category, amount, spent_on, note) VALUES (?, 'Card bank fee', ?, ?, ?)").bind(biz, cut, today, `PayHere fee on ${b.ref}`))
  if (ops.length) await env.DB.batch(ops)
  alertAdmin(c, b, `Online payment ${lkr(paid)} received`)
  return c.text('ok')
})

app.get('/b/:token/agreement.pdf', async (c) => {
  const env = c.env
  const b = await bookingByToken(env.DB, c.req.param('token'))
  if (!b || b.kind !== 'scooter' || !b.signed_at) return c.notFound()
  const pdf = await buildAgreementPdf(env, b)
  return c.body(pdf as any, 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="Migga-Rental-Agreement-${b.ref}.pdf"`, 'Cache-Control': 'private, no-store' })
})

app.get('/b/:token/agreement', async (c) => {
  const env = c.env
  const b = await bookingByToken(env.DB, c.req.param('token'))
  if (!b || b.kind !== 'scooter') return c.notFound()
  const data = await agreementData(env, b)
  return c.html(
    <GuestPage env={env} title={`Agreement ${b.ref}`} wide>
      <div class="row between noprint" style="margin-bottom:16px">
        <a href={`/b/${b.token}`}>← Back to booking</a>
        <span class="row">{b.signed_at && <a class="btn dark" href={`/b/${b.token}/agreement.pdf`}>Download PDF</a>}<button class="btn ghost" onclick="window.print()">Print</button></span>
      </div>
      <AgreementDoc {...data} env={env} signatureUrl={b.signed_at ? `/b/${b.token}/signature.png` : undefined} />
    </GuestPage>,
  )
})

app.get('/b/:token/signature.png', async (c) => {
  const b = await bookingByToken(c.env.DB, c.req.param('token'))
  if (!b?.signature_key) return c.notFound()
  const o = await c.env.BUCKET.get(b.signature_key)
  if (!o) return c.notFound()
  return c.body(o.body, 200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' })
})

export default app
