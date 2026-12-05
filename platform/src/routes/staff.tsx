import { Hono } from 'hono'
import type { AppEnv, Env } from '../lib/env'
import { AdminPage, Flash } from '../views/layout'
import { CamInput } from '../views/cam'
import { canSeeBooking, requireStaff } from '../lib/auth'
import { bookingByRef, bookingExtras, KIND_LABEL, moneySummary, permitLabel, STATUS_LABEL, type Booking } from '../lib/bookings'
import { addDays, businessOf, cardFee, utcToLocal, fmtDT, getSettings, int, lkr, normDT, nowLocal, str, todayLocal, toMin, waLink } from '../lib/util'
import { putUpload } from '../lib/files'
import { availabilityRules, conflictParams, conflictSql, rentalDays } from '../lib/pricing'
import { extensionEmail, pickupEmail, returnEmail, sendMail, taxiEmail } from '../lib/email'

const app = new Hono<AppEnv>()
app.use('/staff/*', requireStaff)
app.use('/staff', requireStaff)
app.use('/files/*', requireStaff)

const later = (c: any, p: Promise<unknown>) => { try { c.executionCtx.waitUntil(p) } catch {} }
const back = (c: any, ref: string, msg: string, kind = 'ok') => c.redirect(`/staff/booking/${ref}?${kind}=${encodeURIComponent(msg)}`)

// ---------- private files (documents, photos) ----------
app.get('/files/:key{.+}', async (c) => {
  const key = c.req.param('key')
  // Safari managers may only open expense receipts (no guest passports or scooter photos).
  if (c.get('user')!.role === 'safari' && !key.startsWith('receipts/')) return c.text('Not allowed for your login', 403)
  const o = await c.env.BUCKET.get(key)
  if (!o) return c.notFound()
  return c.body(o.body, 200, { 'Content-Type': o.httpMetadata?.contentType || 'application/octet-stream', 'Cache-Control': 'private, max-age=3600', 'X-Robots-Tag': 'noindex' })
})

// ---------- today ----------
app.get('/staff', async (c) => {
  const env = c.env, user = c.get('user')!
  const today = todayLocal(env), now = nowLocal(env)
  const q = str(c.req.query('q'), 60)
  const safari = user.role === 'safari'
  const K = safari ? " AND b.kind = 'experience'" : ''
  if (q) {
    const exact = await bookingByRef(env.DB, q)
    if (exact && canSeeBooking(user, exact.kind)) return c.redirect(`/staff/booking/${exact.ref}`)
  }
  const list = q
    ? (await env.DB.prepare(`SELECT b.*, v.name AS vehicle_name, e.name AS experience_name FROM bookings b LEFT JOIN vehicles v ON v.id=b.vehicle_id LEFT JOIN experiences e ON e.id=b.experience_id
        WHERE (b.guest_name LIKE ?1 OR b.phone LIKE ?1 OR b.ref LIKE ?1 OR b.passport_no LIKE ?1)${K} ORDER BY b.start_at DESC LIMIT 30`).bind(`%${q}%`).all<Booking>()).results
    : (await env.DB.prepare(`SELECT b.*, v.name AS vehicle_name, e.name AS experience_name FROM bookings b LEFT JOIN vehicles v ON v.id=b.vehicle_id LEFT JOIN experiences e ON e.id=b.experience_id
        WHERE b.status IN ('pending','confirmed','active') AND (substr(b.start_at,1,10) = ?1 OR (b.status='active' AND substr(b.end_at,1,10) <= ?1) OR (b.kind='taxi' AND b.status='pending'))${K}
        ORDER BY CASE WHEN b.status='active' THEN b.end_at ELSE b.start_at END`).bind(today).all<Booking>()).results
  // Reminders: tomorrow's pickups and today's returns (staff send them by WhatsApp; emails go automatically).
  const tomorrow = addDays(today, 1)
  const { results: rem } = await env.DB.prepare(
    `SELECT b.ref, b.kind, b.guest_name, b.phone, b.start_at, b.end_at, b.status, b.pickup_location, v.name AS vehicle_name, e.name AS experience_name FROM bookings b
     LEFT JOIN vehicles v ON v.id=b.vehicle_id LEFT JOIN experiences e ON e.id=b.experience_id
     WHERE ((b.status='confirmed' AND substr(b.start_at,1,10)=?1) OR (b.kind='scooter' AND b.status='active' AND substr(b.end_at,1,10)=?2))${K} ORDER BY b.start_at`,
  ).bind(tomorrow, today).all<any>()
  const reminders = rem.map((r) => r.status === 'active'
    ? { ...r, what: `return today ${r.end_at.slice(11)}`, msg: `Hi ${r.guest_name.split(' ')[0]}, a friendly reminder from Migga: please return the ${r.vehicle_name} today by ${r.end_at.slice(11)}. Need more time? Reply here or extend from your booking email. Booking ${r.ref}` }
    : { ...r, what: `${r.kind === 'scooter' ? 'pickup' : 'safari'} tomorrow ${r.start_at.slice(11)}`, msg: r.kind === 'scooter'
      ? `Hi ${r.guest_name.split(' ')[0]}, see you tomorrow at ${r.start_at.slice(11)} at Migga for your ${r.vehicle_name}! Please bring your passport, licence and IDP, and the QR code from your email. Booking ${r.ref}`
      : `Hi ${r.guest_name.split(' ')[0]}, your ${r.experience_name} is tomorrow. Pickup at ${r.start_at.slice(11)} from ${r.pickup_location}. Booking ${r.ref}` })
  return c.html(
    <AdminPage env={env} user={user} path="/staff" title={safari ? 'Safari today' : 'Shop today'}>
      <div class="row between"><h1 style="font-size:28px;margin:0">{safari ? 'Safari today' : <>Shop today <span class="si">· අද</span></>}</h1><span class="muted">{fmtDT(now)}</span></div>
      <form class="row" method="get" action="/staff">
        <input name="q" value={q} placeholder="Booking ref, name, phone or passport · සොයන්න" style="flex:1 1 260px" autocomplete="off" />
        <button type="button" class="btn green" data-qr-scan>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 7V4h3M21 7V4h-3M3 17v3h3M21 17v3h-3M7 8h3v3H7zM14 8h3v3h-3zM7 14h3v3H7zM14 14h3v3h-3z" /></svg>
          Scan QR · ස්කෑන්
        </button>
        <button class="btn dark">Search</button>
        <a class="btn ghost" href={safari ? '/jeep-safari' : '/book/scooter'}>+ Walk-in booking</a>
        {!safari && <a class="btn ghost" href={`https://wa.me/?text=${encodeURIComponent(`Free Migga scooters (live): ${c.env.SITE_URL}/availability`)}`} target="_blank" rel="noopener">Share availability</a>}
      </form>
      <p class="small muted" style="margin:0">Tap <b>Scan QR</b> and point the tablet at the guest's QR code (from their email or phone). Their booking opens straight away.</p>
      <div class="card scroll">
        <table class="t cards">
          <thead><tr><th>Time</th><th>Type</th><th>Guest</th><th>What</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {list.map((b) => {
              const isReturn = b.status === 'active'
              const overdue = isReturn && b.end_at && b.end_at < now
              return (
                <tr>
                  <td data-label="Time"><span>{isReturn ? `Return ${fmtDT(b.end_at).split(', ')[1] || ''}` : fmtDT(b.start_at).split(', ')[1] || fmtDT(b.start_at)}<br /><span class="tiny muted">{(isReturn ? b.end_at : b.start_at)?.slice(0, 10)}</span></span></td>
                  <td data-label="Type">{KIND_LABEL[b.kind]}</td>
                  <td data-label="Guest"><span>{b.guest_name}<br /><span class="tiny muted">{b.ref}</span></span></td>
                  <td data-label="What">{b.kind === 'scooter' ? b.vehicle_name : b.kind === 'experience' ? b.experience_name : `→ ${b.destination}`}</td>
                  <td data-label="Status"><span class={`badge ${overdue ? 'bad' : b.status === 'pending' ? 'warn' : 'ok'}`}>{overdue ? 'Late return' : STATUS_LABEL[b.status]}</span></td>
                  <td><a class="btn sm dark" href={`/staff/booking/${b.ref}`}>Open</a></td>
                </tr>
              )
            })}
            {!list.length && <tr><td colspan={6} class="muted">Nothing {q ? 'found' : 'scheduled today'}.</td></tr>}
          </tbody>
        </table>
      </div>
      {!q && reminders.length > 0 && (
        <div class="card stack">
          <h2 style="font-size:18px;margin:0">WhatsApp reminders <span class="si">· one tap to send</span></h2>
          {reminders.map((r) => (
            <div class="row between" style="border-bottom:1px solid var(--line);padding-bottom:8px">
              <span><b>{r.guest_name}</b> <span class="small muted">· {r.what}</span></span>
              <a class="btn green sm" target="_blank" rel="noopener" href={waLink(r.phone, r.msg)}>Send on WhatsApp</a>
            </div>
          ))}
        </div>
      )}
    </AdminPage>,
  )
})

// ---------- booking detail (shop tablet + admin) ----------
const ANGLES_PICKUP = ['front', 'back', 'left', 'right', 'odometer', 'fuel']
const FUEL = ['Empty', '¼', '½', '¾', 'Full']

function lateCharge(b: Booking, now: string, s: Record<string, string>, rateDay: number) {
  if (!b.end_at) return { minutes: 0, amount: 0 }
  const minutes = toMin(now) - toMin(b.end_at)
  if (minutes <= int(s.late_grace_min, 60)) return { minutes: Math.max(0, minutes), amount: 0 }
  const hours = Math.ceil(minutes / 60)
  if (hours > int(s.late_full_day_hours, 4)) return { minutes, amount: Math.ceil(minutes / 1440) * rateDay }
  return { minutes, amount: hours * int(s.late_fee_hour, 500) }
}

app.get('/staff/booking/:ref', async (c) => {
  const env = c.env, user = c.get('user')!
  const found = await bookingByRef(env.DB, c.req.param('ref'))
  const b = found && canSeeBooking(user, found.kind) ? found : null
  if (!b) return c.html(<AdminPage env={env} user={user} path="/staff" title="Not found"><div class="notice bad">No booking {c.req.param('ref')}.</div><a href="/staff">Back</a></AdminPage>, 404)
  const [extras, m, s] = await Promise.all([bookingExtras(env.DB, b.id), moneySummary(env.DB, b), getSettings(env.DB)])
  const docs = (await env.DB.prepare('SELECT * FROM documents WHERE booking_id = ? ORDER BY id').bind(b.id).all<any>()).results
  const pays = (await env.DB.prepare('SELECT p.*, u.name AS staff FROM payments p LEFT JOIN users u ON u.id=p.staff_id WHERE booking_id = ? ORDER BY p.id').bind(b.id).all<any>()).results
  const charges = (await env.DB.prepare('SELECT * FROM charges WHERE booking_id = ? ORDER BY id').bind(b.id).all<any>()).results
  const insps = (await env.DB.prepare('SELECT i.*, u.name AS staff FROM inspections i LEFT JOIN users u ON u.id=i.staff_id WHERE booking_id = ? ORDER BY i.id').bind(b.id).all<any>()).results
  const photos = insps.length ? (await env.DB.prepare(`SELECT * FROM inspection_photos WHERE inspection_id IN (${insps.map(() => '?').join(',')})`).bind(...insps.map((i) => i.id)).all<any>()).results : []
  const exts = (await env.DB.prepare("SELECT * FROM extensions WHERE booking_id = ? ORDER BY id DESC").bind(b.id).all<any>()).results
  const damage = (await env.DB.prepare('SELECT * FROM damage_items WHERE active = 1 ORDER BY id').all<any>()).results
  const drivers = b.kind === 'taxi' ? (await env.DB.prepare("SELECT id, name, phone, vehicle_type, token FROM drivers WHERE status='approved' ORDER BY name").all<any>()).results : []
  const v = b.vehicle_id ? await env.DB.prepare('SELECT rate_day, gps_link FROM vehicles WHERE id=?').bind(b.vehicle_id).first<{ rate_day: number; gps_link: string }>() : null
  const expiring = b.kind === 'scooter' && b.end_at && [b.licence_expiry, b.idp_expiry].some((d) => d && d < b.end_at!.slice(0, 10))
  const now = nowLocal(env)
  const late = b.status === 'active' ? lateCharge(b, now, s, v?.rate_day || 0) : { minutes: 0, amount: 0 }
  const pickupInsp = insps.find((i) => i.stage === 'pickup')
  const pickupPhoto = (angle: string) => photos.find((p) => p.inspection_id === pickupInsp?.id && p.angle === angle)
  const has = (t: string) => docs.some((d) => d.type === t)
  const isAdmin = user.role === 'admin'
  const driver = drivers.find((d) => d.id === b.driver_id)
  const docTile = (t: string, label: string, opt = false) => (
    <div class={`tile ${has(t) ? '' : opt ? 'warn' : 'bad'}`}>{label}<b>{has(t) ? '✓ Uploaded' : opt ? 'Not uploaded' : 'Missing'}</b></div>
  )
  return c.html(
    <AdminPage env={env} user={user} path={isAdmin || user.role === 'safari' ? '/admin/bookings' : '/staff'} title={b.ref}>
      <Flash msg={c.req.query('ok')} />
      <Flash msg={c.req.query('error')} kind="bad" />
      <div class="row between">
        <div><h1 style="font-size:28px;margin:0">{b.guest_name}</h1><span class="muted">{b.ref} · {KIND_LABEL[b.kind]} · {b.nationality}</span></div>
        <span class={`badge ${b.status === 'cancelled' ? 'bad' : b.status === 'pending' ? 'warn' : 'ok'}`} style="font-size:15px">{STATUS_LABEL[b.status]}</span>
      </div>

      <div class="grid" style="align-items:start">
        <div class="card stack">
          <dl class="kv">
            <dt>Phone</dt><dd><a href={`tel:${b.phone}`}>{b.phone}</a> · <a href={waLink(b.phone)}>WhatsApp</a></dd>
            <dt>Email</dt><dd>{b.email}</dd>
            {b.kind === 'scooter' && <><dt>Scooter <span class="si">ස්කූටරය</span></dt><dd><b>{b.vehicle_name} · {b.plate}</b></dd><dt>Pickup</dt><dd>{fmtDT(b.start_at)}</dd><dt>Return</dt><dd>{fmtDT(b.end_at)}</dd>
              <dt>Where</dt><dd>{b.pickup_location}</dd><dt>Passport</dt><dd>{b.passport_no}</dd><dt>DOB</dt><dd>{b.dob}</dd><dt>Licence</dt><dd>{b.licence_no} ({b.licence_country}){b.licence_expiry && <> · until {b.licence_expiry}</>}</dd><dt>IDP</dt><dd>{b.idp_no || '—'}{b.idp_expiry && <> · until {b.idp_expiry}</>}</dd>
              <dt>Permit</dt><dd>{permitLabel(b)}</dd><dt>Staying at</dt><dd>{b.stay_address}</dd><dt>Emergency</dt><dd>{b.emergency_contact}</dd></>}
            {b.kind === 'experience' && <><dt>Experience</dt><dd><b>{b.experience_name}</b></dd><dt>When</dt><dd>{fmtDT(b.start_at)}</dd><dt>Guests</dt><dd>{b.pax}{b.jeeps > 0 ? ` · ${b.jeeps} ${b.jeeps === 1 ? 'jeep' : 'jeeps'}` : ''}</dd>{b.usd_total > 0 && <><dt>Price (USD)</dt><dd>${b.usd_total}</dd></>}<dt>Pickup</dt><dd>{b.pickup_location}</dd></>}
            {b.kind === 'taxi' && <><dt>From</dt><dd>{b.pickup_location}</dd><dt>To</dt><dd><b>{b.destination}</b></dd><dt>Pickup</dt><dd>{fmtDT(b.start_at)}</dd><dt>Passengers</dt><dd>{b.pax}</dd><dt>Vehicle</dt><dd>{b.vehicle_type}</dd><dt>Driver</dt><dd>{b.driver_name ? `${b.driver_name} (${b.driver_status || 'offered'})` : '—'}</dd></>}
            {b.notes && <><dt>Guest notes</dt><dd>{b.notes}</dd></>}
          </dl>
          <div class="small">Extras · දිය යුතු දේ: {extras.length ? extras.map((e) => `${e.name}${e.qty > 1 ? ' ×' + e.qty : ''}`).join(', ') : 'none'}</div>
        </div>

        <div class="stack">
          {expiring && <div class="notice bad">A licence or IDP expires before the return date. Check the documents before handing over the scooter.</div>}
          {b.kind === 'scooter' && b.status === 'active' && v?.gps_link && <a class="btn green" href={v.gps_link} target="_blank" rel="noopener">Track scooter (GPS)</a>}
          {b.kind === 'scooter' && (
            <div class="tiles">
              {docTile('passport', 'Passport · ගමන් බලපත්‍රය')}
              {docTile('licence', 'Licence · බලපත්‍රය')}
              {docTile('idp', 'IDP')}
              {docTile('permit', b.permit_option === 'arrange' ? 'AAC permit (we arrange)' : 'AAC / DMT permit', true)}
              <div class={`tile ${b.signed_at ? '' : 'bad'}`}>Agreement · ගිවිසුම<b>{b.signed_at ? `Signed ${fmtDT(b.signed_at)}` : 'Not signed'}</b></div>
            </div>
          )}
          <div class={`tile ${m.balance > 0 ? 'warn' : ''}`} style="padding:16px">
            To collect · මුදල් ලබා ගන්න
            <b style="font-size:22px">{m.balance > 0 ? lkr(m.balance) : 'Fully paid ✓'}</b>
            <span class="small">Total {lkr(m.due)} · paid {lkr(m.paid)}{b.deposit ? ` · deposit held ${lkr(m.depositHeld)} of ${lkr(b.deposit)}` : ''}</span>
          </div>
          {b.kind === 'scooter' && (!b.signed_at || docs.length < 3) && b.status !== 'cancelled' && (
            <div class="row">
              <a class="btn ghost" href={`/b/${b.token}/docs`}>Guest uploads documents on this tablet</a>
              {!b.signed_at && <a class="btn ghost" href={`/b/${b.token}/sign`}>Guest signs on this tablet</a>}
            </div>
          )}
        </div>
      </div>

      {docs.length > 0 && (
        <div class="card"><h2 style="font-size:18px">Documents</h2>
          <div class="photo-grid">{docs.map((d) => (<figure><a href={`/files/${d.r2_key}`} data-preview data-title={d.type}>{d.content_type === 'application/pdf' ? <div class="tile">PDF</div> : <img src={`/files/${d.r2_key}`} alt={d.type} loading="lazy" />}</a><figcaption>{d.type}</figcaption></figure>))}</div>
        </div>
      )}

      {exts.filter((x) => x.status === 'pending').map((x) => (
        <div class="card stack" style="border-color:var(--amber)">
          <b>Extension request: return {fmtDT(b.end_at)} → {fmtDT(x.new_end_at)} · {lkr(x.amount)}</b>
          <form method="post" action={`/staff/booking/${b.ref}/extension/${x.id}`} class="row">
            <label style="flex:0 1 180px">Amount (LKR)<input name="amount" type="number" value={String(x.amount)} min="0" /></label>
            <button class="btn green" name="action" value="approve">Approve</button>
            <button class="btn ghost" name="action" value="reject">Decline</button>
          </form>
        </div>
      ))}

      {b.status !== 'cancelled' && (
        <form class="card stack" method="post" action={`/staff/booking/${b.ref}/payment`} enctype="multipart/form-data">
          <h2 style="font-size:18px;margin:0">Record payment · ගෙවීම</h2>
          <div class="form-grid">
            <label>What for<select name="kind"><option value="rental">Booking payment</option>{b.deposit > 0 && <option value="deposit">Security deposit (held)</option>}<option value="charge">Damage / other charge</option><option value="extension">Extension</option></select></label>
            <label>Amount (LKR)<input name="amount" type="number" min="1" value={m.balance > 0 ? String(m.balance) : ''} required /></label>
            <label>Method<select name="method"><option value="cash">Cash · මුදල්</option><option value="card">Card (+{s.card_fee_pct || 0}% fee)</option><option value="bank">Bank transfer</option><option value="online">Paid online</option></select></label>
            <label>Bank slip (optional)<input type="file" name="slip" accept="image/*,application/pdf" /></label>
          </div>
          <div class="notice warn" data-card-hint data-pct={s.card_fee_pct || '0'} hidden>Card: swipe <b data-swipe></b> on the machine (<span data-base></span> + <span data-fee></span> service fee).
            <label class="check" style="margin-top:6px"><input type="checkbox" name="waive_fee" value="1" /> No card fee this time (Migga pays the bank fee)</label></div>
          <button class="btn dark">Save payment</button>
        </form>
      )}

      {b.kind === 'scooter' && b.status === 'confirmed' && (
        <form class="card stack" method="post" action={`/staff/booking/${b.ref}/pickup`} enctype="multipart/form-data">
          <h2 style="font-size:20px;margin:0">Pickup inspection · ඡායාරූප ගන්න</h2>
          {!b.signed_at && <div class="notice bad">The guest has not signed the agreement yet.</div>}
          {m.balance > 0 && <div class="notice warn">{lkr(m.balance)} still to collect.</div>}
          <div class="photo-grid">
            {ANGLES_PICKUP.map((a) => <CamInput name={`photo_${a}`} label={a} required />)}
          </div>
          <div class="form-grid">
            <label>Odometer (km)<input type="number" name="km" min="0" required /></label>
            <label>Fuel<select name="fuel">{FUEL.map((f) => <option selected={f === '½'}>{f}</option>)}</select></label>
            <label>Handed over<input name="items" value={['1 key', ...extras.map((e) => e.name)].join(', ')} /></label>
            <label>Existing marks / damage<input name="notes" placeholder="e.g. small scratch front panel" /></label>
          </div>
          <button class="btn big">Hand over scooter · ස්කූටරය දෙන්න</button>
        </form>
      )}

      {b.kind === 'scooter' && b.status === 'active' && (
        <form class="card stack" method="post" action={`/staff/booking/${b.ref}/return`} enctype="multipart/form-data">
          <h2 style="font-size:20px;margin:0">Return inspection · ආපසු පරීක්ෂාව</h2>
          {late.minutes > 0 && <div class={`notice ${late.amount ? 'bad' : 'warn'}`}>Returned {Math.round(late.minutes)} min late{late.amount ? ` · late fee ${lkr(late.amount)}` : ' (within grace period)'}</div>}
          <div class="photo-grid">
            {ANGLES_PICKUP.map((a) => {
              const p = pickupPhoto(a)
              return <CamInput name={`photo_${a}`} label={a} before={p ? `/files/${p.r2_key}` : undefined} />
            })}
          </div>
          <div class="form-grid">
            <label>Odometer (km){pickupInsp?.km != null && <span class="si">at pickup {pickupInsp.km}</span>}<input type="number" name="km" min="0" required /></label>
            <label>Fuel{pickupInsp?.fuel && <span class="si">at pickup {pickupInsp.fuel}</span>}<select name="fuel">{FUEL.map((f) => <option selected={f === pickupInsp?.fuel}>{f}</option>)}</select></label>
            <label>Notes<input name="notes" /></label>
          </div>
          <fieldset><legend>New damage · ගාස්තු</legend>
            {damage.map((d) => (<label class="check"><input type="checkbox" name="damage" value={String(d.id)} /> {d.name} <span class="muted small">{d.price ? lkr(d.price) : 'set price below'}</span></label>))}
            <div class="form-grid mt">
              <label>Other charge (description)<input name="other_desc" /></label>
              <label>Other charge (LKR)<input type="number" name="other_amount" min="0" /></label>
            </div>
          </fieldset>
          <label class="check"><input type="checkbox" name="apply_late" value="1" checked={late.amount > 0} /> Charge late fee {late.amount ? lkr(late.amount) : ''}</label>
          <label class="check"><input type="checkbox" name="fuel_short" value="1" /> Fuel lower than at pickup ({lkr(int(s.fuel_charge))})</label>
          <label>Refund deposit by<select name="refund_method"><option value="cash">Cash</option><option value="card">Card</option><option value="bank">Bank transfer</option></select></label>
          <button class="btn big">Close rental & email invoice</button>
        </form>
      )}

      {b.kind === 'taxi' && isAdmin && b.status !== 'cancelled' && b.status !== 'completed' && (
        <div class="card stack">
          <h2 style="font-size:18px;margin:0">Taxi: price & driver</h2>
          <form method="post" action={`/staff/booking/${b.ref}/taxi`} class="form-grid" style="align-items:end">
            <label>Trip price (LKR)<input name="price" type="number" min="0" value={String(b.total)} required /></label>
            <label>Migga commission (LKR)<input name="commission" type="number" min="0" value={String(b.commission)} required /></label>
            <label>Driver<select name="driver_id"><option value="">— choose —</option>{drivers.map((d) => <option value={String(d.id)} selected={d.id === b.driver_id}>{d.name} · {d.vehicle_type}</option>)}</select></label>
            <button class="btn dark">Save & offer to driver</button>
          </form>
          {driver && b.driver_status === 'offered' && (
            <a class="btn green" target="_blank" href={waLink(driver.phone, `Migga Taxi job ${b.ref}: ${b.pickup_location} → ${b.destination}, ${fmtDT(b.start_at)}, ${b.pax} pax, ${b.vehicle_type}. Price ${lkr(b.total)}, Migga commission ${lkr(b.commission)}. Accept here: ${env.SITE_URL}/d/${driver.token}`)}>Send job to {driver.name} on WhatsApp</a>
          )}
          {b.driver_status === 'accepted' && <form method="post" action={`/staff/booking/${b.ref}/taxi-done`}><button class="btn green">Mark trip done (adds commission to driver balance)</button></form>}
        </div>
      )}

      {b.kind === 'experience' && ['confirmed', 'active'].includes(b.status) && (
        <form method="post" action={`/staff/booking/${b.ref}/complete`}><button class="btn green">Mark as completed</button></form>
      )}

      {(charges.length > 0 || pays.length > 0) && (
        <div class="card scroll"><h2 style="font-size:18px">Money</h2>
          <table class="t"><thead><tr><th>Date</th><th>Item</th><th>Method</th><th>Amount</th></tr></thead><tbody>
            {charges.map((ch) => <tr><td>{ch.created_at.slice(0, 10)}</td><td>Charge: {ch.description}</td><td></td><td>{lkr(ch.amount)}</td></tr>)}
            {pays.map((p) => <tr><td>{p.paid_on}</td><td>{p.kind.replace('_', ' ')}{p.note ? ` · ${p.note}` : ''}{p.slip_key && <> · <a href={`/files/${p.slip_key}`} data-preview>slip</a></>}</td><td>{p.method}{p.staff ? ` · ${p.staff}` : ''}</td><td>{lkr(p.amount)}</td></tr>)}
          </tbody></table>
        </div>
      )}

      {insps.map((i) => (
        <div class="card"><h2 style="font-size:18px">{i.stage === 'pickup' ? 'Pickup' : 'Return'} inspection · {fmtDT(utcToLocal(env, i.created_at))} · {i.staff}</h2>
          <p class="small">Km {i.km ?? '—'} · Fuel {i.fuel} · {i.items} {i.notes && `· ${i.notes}`}</p>
          <div class="photo-grid">{photos.filter((p) => p.inspection_id === i.id).map((p) => <figure><a href={`/files/${p.r2_key}`} data-preview data-title={`${i.stage} · ${p.angle}`}><img src={`/files/${p.r2_key}`} alt={p.angle} loading="lazy" /></a><figcaption>{p.angle}</figcaption></figure>)}</div>
        </div>
      ))}

      {b.kind === 'scooter' && (
        <form class="card flat row between" method="post" action={`/staff/booking/${b.ref}/keep-files`}>
          <span class="small">{(b as any).files_deleted_at ? <>Documents and inspection photos were deleted on {fmtDT((b as any).files_deleted_at)} (30-day storage rule). The signed agreement is kept.</>
            : (b as any).keep_files ? <><b>Files kept</b>: documents and photos will not be deleted automatically.</>
            : <>Documents and inspection photos are deleted automatically {int((await getSettings(env.DB)).retention_days, 30)} days after the return.</>}</span>
          {!(b as any).files_deleted_at && <button class="btn ghost sm" name="keep" value={(b as any).keep_files ? '0' : '1'}>{(b as any).keep_files ? 'Allow auto-delete' : 'Keep files (damage / dispute)'}</button>}
        </form>
      )}

      <form class="card stack" method="post" action={`/staff/booking/${b.ref}/notes`}>
        <label>Staff notes (only staff see this)<textarea name="staff_notes">{b.staff_notes}</textarea></label>
        <div class="row"><button class="btn ghost">Save notes</button>
          {b.signed_at && <a href={`/b/${b.token}/agreement`} target="_blank">Signed agreement</a>}
          <a href={`/b/${b.token}`} target="_blank">Guest page</a>
        </div>
      </form>

      {(isAdmin || (user.role === 'safari' && b.kind === 'experience')) && !['cancelled', 'completed'].includes(b.status) && (
        <form method="post" action={`/staff/booking/${b.ref}/status`} class="row">
          {b.status === 'pending' && b.kind !== 'taxi' && <button class="btn ghost" name="status" value="confirmed">Confirm without signing online</button>}
          <button class="btn red" name="status" value="cancelled" onclick="return confirm('Cancel this booking?')">Cancel booking</button>
        </form>
      )}
    </AdminPage>,
  )
})

// ---------- scooter calendar + blocked periods ----------
app.get('/staff/tours-calendar', async (c) => {
  const env = c.env, user = c.get('user')!
  const today = todayLocal(env)
  const m = /^\d{4}-\d{2}$/.test(c.req.query('m') || '') ? c.req.query('m')! : today.slice(0, 7)
  const first = m + '-01'
  const lead = (new Date(first + 'T12:00Z').getUTCDay() + 6) % 7
  const gridStart = addDays(first, -lead)
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
  const gridEnd = addDays(gridStart, 42)
  const cat = c.req.query('cat') === 'safari' ? 'safari' : c.req.query('cat') === 'tour' ? 'tour' : ''
  const { results } = await env.DB.prepare(
    `SELECT b.ref, b.guest_name, b.start_at, b.pax, b.jeeps, b.status, b.pickup_location, e.name AS exp, e.category, e.capacity, e.slug
     FROM bookings b JOIN experiences e ON e.id = b.experience_id
     WHERE b.kind = 'experience' AND b.status IN ('pending','confirmed','active','completed') AND b.start_at >= ?1 AND b.start_at < ?2
     ${user.role === 'safari' || cat === 'safari' ? "AND e.category = 'safari'" : cat === 'tour' ? "AND e.category IN ('tour','activity')" : ''}
     ORDER BY b.start_at`,
  ).bind(gridStart, gridEnd).all<any>()
  const on = (d: string) => results.filter((b) => b.start_at.slice(0, 10) === d)
  const kind = (b: any) => (b.category === 'safari' ? 'safari' : 'tour')
  const prevM = addDays(first, -1).slice(0, 7), nextM = addDays(first, 32).slice(0, 7)
  const monthName = fmtDT(first + ' 12:00').replace(/,/g, '').split(' ').slice(2, 4).join(' ')
  const agendaDays = Array.from({ length: 31 }, (_, i) => addDays(m === today.slice(0, 7) ? today : first, i)).filter((d) => on(d).length)
  const totalPax = results.filter((b) => b.start_at.slice(0, 7) === m).reduce((a, b) => a + b.pax, 0)
  const q = (x: string) => `/staff/tours-calendar?m=${x}${cat ? `&cat=${cat}` : ''}`
  return c.html(
    <AdminPage env={env} user={user} path="/staff/tours-calendar" title="Safari & tours calendar">
      <div class="row between"><h1 style="font-size:28px;margin:0">{user.role === 'safari' ? 'Safari calendar' : 'Safari & tours calendar'}</h1>
        <div class="row"><a class="btn ghost sm" href={q(prevM)}>‹</a><b style="min-width:130px;text-align:center">{monthName}</b><a class="btn ghost sm" href={q(nextM)}>›</a><a class="btn ghost sm" href={q(today.slice(0, 7))}>Today</a></div></div>
      <div class="row between small">
        {user.role !== 'safari' ? <div class="row" style="gap:6px">{[['', 'All'], ['safari', 'Safari'], ['tour', 'Tours & activities']].map(([k, l]) => <a class={`btn sm ${cat === k ? 'dark' : 'ghost'}`} href={`/staff/tours-calendar?m=${m}${k ? `&cat=${k}` : ''}`}>{l}</a>)}</div> : <span></span>}
        <span class="muted">{results.filter((b) => b.start_at.slice(0, 7) === m).length} bookings · {totalPax} guests this month</span>
      </div>
      <div class="cal-view-month">
        <div class="mc">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => <div class="mc-wd">{w}</div>)}
          {cells.map((d) => {
            const list = on(d)
            return (
              <div class={`mc-day${d.slice(0, 7) !== m ? ' out' : ''}${d === today ? ' today' : ''}`}>
                <div class="mc-num"><span>{Number(d.slice(8))}</span>{list.length > 0 && <span class="tiny muted">{list.reduce((a, b) => a + b.pax, 0)} pax</span>}</div>
                {list.slice(0, 4).map((b) => <a class={`mc-chip ${kind(b)}${b.status === 'pending' ? ' pending' : ''}`} href={`/staff/booking/${b.ref}`} title={`${b.exp} · ${b.guest_name} · ${b.pax} pax${b.jeeps ? ` · ${b.jeeps} jeep(s)` : ''} · ${b.pickup_location}`}>{b.start_at.slice(11)} {b.exp.replace(/ (National Park|Jeep Safari|Safari)/g, '')} · {b.pax}</a>)}
                {list.length > 4 && <span class="tiny muted">+{list.length - 4} more</span>}
              </div>
            )
          })}
        </div>
      </div>
      <div class="cal-view-agenda card">
        {agendaDays.map((d) => { const t = fmtDT(d + ' 12:00').split(' '); return (
          <div class="ag-day"><div class="ag-date"><span>{t[0].replace(',', '')}</span><b>{t[1]}</b><span>{t[2]}</span></div>
            <div class="ag-list">{on(d).map((b) => (
              <a class={`ag-item ${kind(b)}`} href={`/staff/booking/${b.ref}`}><span><b>{b.start_at.slice(11)} · {b.exp}</b><br /><span class="small muted">{b.guest_name} · {b.pickup_location || 'pickup not set'}</span></span>
                <span style="text-align:right"><b>{b.pax}</b><br /><span class="tiny muted">{b.status === 'pending' ? 'pending' : b.jeeps > 1 ? `pax · ${b.jeeps} jeeps` : 'pax'}</span></span></a>
            ))}</div></div>
        ) })}
        {!agendaDays.length && <p class="muted" style="margin:0">No safari or tour bookings in this period.</p>}
      </div>
    </AdminPage>,
  )
})

app.get('/staff/calendar', async (c) => {
  const env = c.env, user = c.get('user')!
  if (user.role === 'safari') return c.text('Not allowed for your login', 403)
  const today = todayLocal(env), now = nowLocal(env)
  const from = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query('from') || '') ? c.req.query('from')! : today
  const DAYS = 14
  const days = Array.from({ length: DAYS }, (_, i) => addDays(from, i))
  const to = addDays(from, DAYS)
  const { results: vs } = await env.DB.prepare("SELECT id, name, plate, status FROM vehicles WHERE status != 'retired' ORDER BY sort, id").all<any>()
  const rules = await availabilityRules(env.DB, now)
  const { results: bs } = await env.DB.prepare(
    `SELECT id, ref, guest_name, vehicle_id, start_at, end_at, status FROM bookings WHERE kind='scooter'
     AND (status IN ('confirmed','active') OR (status='pending' AND created_at > datetime('now','-' || ?3 || ' minutes')))
     AND start_at < ?2 AND (CASE WHEN status='active' AND end_at < ?4 THEN ?4 ELSE end_at END) >= ?1 ORDER BY start_at`,
  ).bind(from, to, rules.hold, now).all<any>()
  const { results: blocks } = await env.DB.prepare('SELECT k.*, v.name AS vehicle FROM vehicle_blocks k JOIN vehicles v ON v.id = k.vehicle_id WHERE k.end_at > ?1 ORDER BY k.start_at').bind(from + ' 00:00').all<any>()
  const effEnd = (b: any) => (b.status === 'active' && b.end_at < now ? now : b.end_at)
  // Half-day columns: column = day * 2 + (afternoon ? 1 : 0) + 1
  const dayIdx = (dt: string) => Math.round((Date.parse(dt.slice(0, 10) + 'T00:00Z') - Date.parse(from + 'T00:00Z')) / 864e5)
  const span = (s0: string, e0: string): [number, number, boolean, boolean] => {
    const sa = dayIdx(s0) * 2 + (Number(s0.slice(11, 13)) >= 12 ? 1 : 0)
    const eh = Number(e0.slice(11, 13)) + Number(e0.slice(14, 16)) / 60
    const ea = dayIdx(e0) * 2 + (eh === 0 ? 0 : eh <= 12 ? 1 : 2)
    const max = DAYS * 2
    return [Math.max(0, sa) + 1, Math.max(Math.max(0, sa) + 1, Math.min(max, ea)) + 1, sa < 0, ea > max]
  }
  const onDay = (start: string, end: string, d: string) => start.slice(0, 10) <= d && end.slice(0, 10) >= d && !(end.slice(0, 10) === d && end.slice(11) === '00:00' && start.slice(0, 10) !== d)
  const label = (d: string) => { const t = fmtDT(d).split(' '); return <>{t[0]}<br />{t[1]} {t[2]}</> }
  return c.html(
    <AdminPage env={env} user={user} path="/staff/calendar" title="Scooter calendar">
      <div class="row between"><h1 style="font-size:28px;margin:0">Scooter calendar</h1>
        <div class="row"><a class="btn ghost sm" href={`/staff/calendar?from=${addDays(from, -7)}`}>‹ Week</a><a class="btn ghost sm" href="/staff/calendar">Today</a><a class="btn ghost sm" href={`/staff/calendar?from=${addDays(from, 7)}`}>Week ›</a>
          <form method="get" action="/staff/calendar" class="row" style="gap:6px"><div data-dp="date" data-dp-compact data-dp-submit data-label="Jump to date" style="min-width:170px"><input type="date" name="from" value={from} aria-label="Jump to date" required /></div></form></div></div>
      <Flash msg={c.req.query('ok')} /><Flash msg={c.req.query('error')} kind="bad" />
      <p class="tiny muted" style="margin:0">A {rules.buffer}-minute gap is kept between rentals. Late returns stay blocked until the scooter comes back.</p>
      <div class="tl-legend small"><span><i class="bk"></i>Booked</span><span><i class="pend"></i>Waiting for documents</span><span><i class="late"></i>Late return</span><span><i class="blk"></i>Blocked</span><span class="muted">Tap an empty day to book it</span></div>
      <div class="tl card" style={`--days:${DAYS}`}>
        <div class="tl-head">
          <div class="tl-corner">{fmtDT(from + ' 12:00').replace(/,/g, '').split(' ').slice(2, 4).join(' ')}</div>
          <div class="tl-days">{days.map((d) => { const t = fmtDT(d + ' 12:00').split(' '); return <div class={`tl-day${d === today ? ' today' : ''}${[0, 6].includes(new Date(d + 'T12:00').getDay()) ? ' we' : ''}`}><span>{t[0].replace(',', '')}</span><b>{t[1]}</b></div> })}</div>
        </div>
        {vs.map((v) => {
          const items = bs.filter((b) => b.vehicle_id === v.id)
          const blk = blocks.filter((k) => k.vehicle_id === v.id && k.start_at < to && k.end_at > from)
          return (
            <div class={`tl-row${v.status !== 'active' ? ' off' : ''}`}>
              <div class="tl-name"><b>{v.name}</b><span class="tiny muted">{v.plate}{v.status !== 'active' ? ` · ${v.status}` : ''}</span></div>
              <div class="tl-lane">
                {days.map((d, i) => <a class={`tl-cell${d === today ? ' today' : ''}`} style={`grid-column:${i * 2 + 1} / span 2`} href={`/book/scooter?vehicle=${v.id}&start=${d} 09:00&end=${addDays(d, 1)} 09:00`} aria-label={`Book ${v.name} on ${d}`}></a>)}
                {items.map((b) => {
                  const late = b.status === 'active' && b.end_at < now
                  const [a, z, cutL, cutR] = span(b.start_at, effEnd(b))
                  return <a class={`tl-bar ${late ? 'late' : b.status === 'pending' ? 'pend' : 'bk'}${cutL ? ' cutl' : ''}${cutR ? ' cutr' : ''}`} style={`grid-column:${a} / ${z}`} href={`/staff/booking/${b.ref}`} title={`${b.ref} ${b.guest_name} ${fmtDT(b.start_at)} → ${fmtDT(b.end_at)}`}>
                    <b>{b.guest_name.split(' ')[0]}</b><span>{b.start_at.slice(11)} → {late ? 'late' : effEnd(b).slice(11)}</span></a>
                })}
                {blk.map((k) => { const [a, z, cutL, cutR] = span(k.start_at, k.end_at); return <span class={`tl-bar blk${cutL ? ' cutl' : ''}${cutR ? ' cutr' : ''}`} style={`grid-column:${a} / ${z}`} title={`${fmtDT(k.start_at)} → ${fmtDT(k.end_at)}`}><b>{k.reason || 'Blocked'}</b></span> })}
              </div>
            </div>
          )
        })}
      </div>
      <form class="card stack" method="post" action="/staff/calendar/block">
        <h2 style="font-size:18px;margin:0">Block a scooter</h2>
        <p class="small muted" style="margin:0">For servicing, repairs, the owner using it, or a booking taken by phone / WhatsApp. Guests cannot book it during this time.</p>
        <div class="form-grid">
          <label>Scooter<select name="vehicle_id">{vs.map((v) => <option value={String(v.id)}>{v.name} {v.plate}</option>)}</select></label>
          <div data-dp="range" style="grid-column:1/-1"><label>From<input type="datetime-local" name="start" required /></label>
          <label>Until<input type="datetime-local" name="end" required /></label></div>
          <label>Reason<input name="reason" maxlength={80} placeholder="Service, repair, phone booking…" required /></label>
        </div>
        <button class="btn dark">Block</button>
      </form>
      {blocks.length > 0 && (
        <div class="card scroll"><h2 style="font-size:18px">Blocked periods</h2>
          <table class="t"><tbody>{blocks.map((k) => (
            <tr><td>{k.vehicle}</td><td>{fmtDT(k.start_at)} → {fmtDT(k.end_at)}</td><td>{k.reason}</td>
              <td><form method="post" action={`/staff/calendar/block/${k.id}/delete`}><button class="btn ghost sm">Remove</button></form></td></tr>
          ))}</tbody></table>
        </div>
      )}
    </AdminPage>,
  )
})

app.post('/staff/calendar/block', async (c) => {
  const env = c.env, user = c.get('user')!
  if (user.role === 'safari') return c.text('Not allowed for your login', 403)
  const f = await c.req.parseBody()
  const start = normDT(f.start), end = normDT(f.end), vid = int(f.vehicle_id)
  if (!start || !end || toMin(end) <= toMin(start)) return c.redirect('/staff/calendar?error=' + encodeURIComponent('Choose a valid period.'))
  const clash = await env.DB.prepare(`SELECT ref FROM bookings WHERE kind='scooter' AND vehicle_id=? AND status IN ('confirmed','active') AND start_at < ? AND end_at > ? LIMIT 1`).bind(vid, end, start).first<{ ref: string }>()
  await env.DB.prepare('INSERT INTO vehicle_blocks (vehicle_id, start_at, end_at, reason, created_by) VALUES (?,?,?,?,?)').bind(vid, start, end, str(f.reason, 80), user.id).run()
  return c.redirect(`/staff/calendar?from=${start.slice(0, 10)}&` + (clash ? 'error=' + encodeURIComponent(`Blocked, but booking ${clash.ref} is already in this period. Contact the guest.`) : 'ok=Blocked'))
})

app.post('/staff/calendar/block/:id/delete', async (c) => {
  if (c.get('user')!.role === 'safari') return c.text('Not allowed for your login', 403)
  await c.env.DB.prepare('DELETE FROM vehicle_blocks WHERE id = ?').bind(int(c.req.param('id'))).run()
  return c.redirect('/staff/calendar?ok=Removed')
})

async function mustGet(c: any) {
  const b = await bookingByRef(c.env.DB, c.req.param('ref'))
  if (!b || !canSeeBooking(c.get('user'), b.kind)) throw new Error('not found')
  return b
}

app.post('/staff/booking/:ref/payment', async (c) => {
  const env = c.env, user = c.get('user')!
  const b = await mustGet(c)
  const f = await c.req.parseBody()
  const kind = ['rental', 'deposit', 'charge', 'extension'].includes(String(f.kind)) ? String(f.kind) : 'rental'
  const method = ['cash', 'card', 'bank', 'online'].includes(String(f.method)) ? String(f.method) : 'cash'
  const amount = int(f.amount)
  if (amount <= 0) return back(c, b.ref, 'Enter an amount.', 'error')
  let slip: string | null = null
  try { slip = (await putUpload(env.BUCKET, `bookings/${b.ref}`, f.slip))?.key ?? null } catch (e: any) { return back(c, b.ref, e.message, 'error') }
  const today = todayLocal(env), biz = businessOf(b.kind)
  const ops = [env.DB.prepare('INSERT INTO payments (booking_id, business, kind, method, amount, slip_key, staff_id, paid_on) VALUES (?,?,?,?,?,?,?,?)')
    .bind(b.id, biz, kind, method, amount, slip, user.id, today)]
  let fee = 0
  if (method === 'card') {
    // Guest pays the card service fee; the bank's cut is booked as an expense so profit stays correct.
    const pct = Number((await getSettings(env.DB)).card_fee_pct || 0)
    fee = f.waive_fee === '1' ? 0 : cardFee(amount, pct)
    const bankCut = Math.round(((amount + fee) * pct) / 100)
    if (fee > 0) {
      const desc = `Card service fee ${pct}% (on ${lkr(amount)})`
      ops.push(env.DB.prepare("INSERT INTO charges (booking_id, type, description, amount) VALUES (?, 'other', ?, ?)").bind(b.id, desc, fee))
      ops.push(env.DB.prepare("INSERT INTO payments (booking_id, business, kind, method, amount, note, staff_id, paid_on) VALUES (?,?, 'charge', 'card', ?, 'Card service fee', ?, ?)").bind(b.id, biz, fee, user.id, today))
    }
    if (bankCut > 0)
      ops.push(env.DB.prepare("INSERT INTO expenses (business, category, amount, spent_on, note, created_by) VALUES (?, 'Card bank fee', ?, ?, ?, ?)").bind(biz, bankCut, today, `${pct}% on card payment ${b.ref}`, user.id))
  }
  await env.DB.batch(ops)
  return back(c, b.ref, fee ? `Card: swipe ${lkr(amount + fee)} (${lkr(amount)} + ${lkr(fee)} service fee). Saved.` : `Saved ${lkr(amount)} (${method}).`)
})

async function savePhotos(env: Env, f: Record<string, any>, ref: string, inspectionId: number) {
  const stmts = []
  for (const a of ANGLES_PICKUP) {
    const up = await putUpload(env.BUCKET, `bookings/${ref}/inspection`, f[`photo_${a}`])
    if (up) stmts.push(env.DB.prepare('INSERT INTO inspection_photos (inspection_id, angle, r2_key) VALUES (?,?,?)').bind(inspectionId, a, up.key))
  }
  if (stmts.length) await env.DB.batch(stmts)
  return stmts.length
}

app.post('/staff/booking/:ref/pickup', async (c) => {
  const env = c.env, user = c.get('user')!
  const b = await mustGet(c)
  if (b.kind !== 'scooter' || b.status !== 'confirmed') return back(c, b.ref, 'This booking is not ready for pickup.', 'error')
  const f = await c.req.parseBody()
  const ins = await env.DB.prepare('INSERT INTO inspections (booking_id, stage, km, fuel, items, notes, staff_id) VALUES (?,?,?,?,?,?,?) RETURNING id')
    .bind(b.id, 'pickup', int(f.km), str(f.fuel, 10), str(f.items, 300), str(f.notes, 500), user.id).first<{ id: number }>()
  let n = 0
  try { n = await savePhotos(env, f, b.ref, ins!.id) } catch (e: any) { return back(c, b.ref, e.message, 'error') }
  await env.DB.batch([
    env.DB.prepare("UPDATE bookings SET status='active' WHERE id=?").bind(b.id),
    env.DB.prepare('UPDATE vehicles SET odometer = MAX(odometer, ?) WHERE id = ?').bind(int(f.km), b.vehicle_id),
  ])
  later(c, sendMail(env, b.email, `Pickup receipt · ${b.ref}`, pickupEmail(env, b, { km: int(f.km), fuel: str(f.fuel, 10), items: str(f.items, 300), notes: str(f.notes, 500) }, n)))
  return back(c, b.ref, 'Scooter handed over. Pickup receipt emailed to the guest.')
})

app.post('/staff/booking/:ref/return', async (c) => {
  const env = c.env, user = c.get('user')!
  const b = await mustGet(c)
  if (b.kind !== 'scooter' || b.status !== 'active') return back(c, b.ref, 'This scooter is not out.', 'error')
  const f = await c.req.parseBody({ all: true })
  const s = await getSettings(env.DB)
  const now = nowLocal(env)
  const v = await env.DB.prepare('SELECT rate_day FROM vehicles WHERE id=?').bind(b.vehicle_id).first<{ rate_day: number }>()
  const ins = await env.DB.prepare('INSERT INTO inspections (booking_id, stage, km, fuel, notes, staff_id) VALUES (?,?,?,?,?,?) RETURNING id')
    .bind(b.id, 'return', int(f.km), str(f.fuel, 10), str(f.notes, 500), user.id).first<{ id: number }>()
  await env.DB.prepare('UPDATE vehicles SET odometer = MAX(odometer, ?) WHERE id = ?').bind(int(f.km), b.vehicle_id).run()
  try { await savePhotos(env, f as any, b.ref, ins!.id) } catch (e: any) { return back(c, b.ref, e.message, 'error') }
  const charges: { type: string; description: string; amount: number }[] = []
  const ids = (Array.isArray(f.damage) ? f.damage : f.damage ? [f.damage] : []).map((x) => int(x))
  if (ids.length) {
    const { results } = await env.DB.prepare(`SELECT name, price FROM damage_items WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<any>()
    for (const d of results) if (d.price > 0) charges.push({ type: 'damage', description: d.name, amount: d.price })
  }
  if (int(f.other_amount) > 0) charges.push({ type: 'other', description: str(f.other_desc, 200) || 'Other', amount: int(f.other_amount) })
  if (f.apply_late === '1') {
    const late = lateCharge(b, now, s, v?.rate_day || 0)
    if (late.amount) charges.push({ type: 'late', description: `Late return (${Math.round(late.minutes)} min)`, amount: late.amount })
  }
  if (f.fuel_short === '1' && int(s.fuel_charge)) charges.push({ type: 'fuel', description: 'Fuel shortfall', amount: int(s.fuel_charge) })
  if (charges.length) await env.DB.batch(charges.map((ch) => env.DB.prepare('INSERT INTO charges (booking_id, type, description, amount) VALUES (?,?,?,?)').bind(b.id, ch.type, ch.description, ch.amount)))
  // Settle against the deposit: unpaid charges come out of the deposit first, the rest is refunded.
  const m = await moneySummary(env.DB, b)
  const method = ['cash', 'card', 'bank'].includes(String(f.refund_method)) ? String(f.refund_method) : 'cash'
  const fromDeposit = Math.max(0, Math.min(m.balance, m.depositHeld))
  const refund = m.depositHeld - fromDeposit
  const today = todayLocal(env)
  const ops = []
  if (fromDeposit > 0) {
    ops.push(env.DB.prepare("INSERT INTO payments (booking_id, business, kind, method, amount, note, staff_id, paid_on) VALUES (?, 'scooter', 'deposit_refund', 'cash', ?, 'Kept from deposit for charges', ?, ?)").bind(b.id, -fromDeposit, user.id, today))
    ops.push(env.DB.prepare("INSERT INTO payments (booking_id, business, kind, method, amount, note, staff_id, paid_on) VALUES (?, 'scooter', 'charge', 'cash', ?, 'Paid from deposit', ?, ?)").bind(b.id, fromDeposit, user.id, today))
  }
  if (refund > 0) ops.push(env.DB.prepare("INSERT INTO payments (booking_id, business, kind, method, amount, note, staff_id, paid_on) VALUES (?, 'scooter', 'deposit_refund', ?, ?, 'Deposit refunded', ?, ?)").bind(b.id, method, -refund, user.id, today))
  ops.push(env.DB.prepare("UPDATE bookings SET status='completed', actual_return_at=? WHERE id=?").bind(now, b.id))
  await env.DB.batch(ops)
  const nb = (await bookingByRef(env.DB, b.ref))!
  const m2 = await moneySummary(env.DB, nb)
  later(c, sendMail(env, b.email, `Rental closed · invoice ${b.ref}`, returnEmail(env, nb, charges, m2, refund)))
  const left = m2.balance > 0 ? ` Still to collect: ${lkr(m2.balance)}.` : ''
  return back(c, b.ref, `Rental closed. Refund ${lkr(refund)} to the guest.${left}`, m2.balance > 0 ? 'error' : 'ok')
})

app.post('/staff/booking/:ref/extension/:id', async (c) => {
  const env = c.env
  const b = await mustGet(c)
  const x = await env.DB.prepare("SELECT * FROM extensions WHERE id=? AND booking_id=? AND status='pending'").bind(int(c.req.param('id')), b.id).first<any>()
  if (!x) return back(c, b.ref, 'Request not found.', 'error')
  const f = await c.req.parseBody()
  if (f.action === 'approve') {
    const amount = Math.max(0, int(f.amount, x.amount))
    const rules = await availabilityRules(env.DB, nowLocal(env))
    // Only extends when the scooter is still free (checked in the same statement).
    const upd = await env.DB.prepare(`UPDATE bookings SET end_at = ?1, total = total + ?2, rental_price = rental_price + ?2 WHERE id = ?3 AND NOT ${conflictSql(3)}`)
      .bind(x.new_end_at, amount, b.id, ...conflictParams(b.vehicle_id!, b.end_at!, x.new_end_at, rules, b.id)).run()
    if (!upd.meta.changes) return back(c, b.ref, 'The scooter is booked or blocked by someone else in that time.', 'error')
    await env.DB.prepare("UPDATE extensions SET status='approved', amount=? WHERE id=?").bind(amount, x.id).run()
    later(c, sendMail(env, b.email, `Extension approved · ${b.ref}`, extensionEmail(env, b, x.new_end_at, amount, true)))
    return back(c, b.ref, 'Extension approved and emailed.')
  }
  await env.DB.prepare("UPDATE extensions SET status='rejected' WHERE id=?").bind(x.id).run()
  return back(c, b.ref, 'Extension declined. Please message the guest.')
})

app.post('/staff/booking/:ref/keep-files', async (c) => {
  const b = await mustGet(c)
  const keep = (await c.req.parseBody()).keep === '1' ? 1 : 0
  await c.env.DB.prepare('UPDATE bookings SET keep_files = ? WHERE id = ?').bind(keep, b.id).run()
  return back(c, b.ref, keep ? 'Files will be kept until you allow auto-delete again.' : 'Files will be deleted automatically after the storage period.')
})

app.post('/staff/booking/:ref/notes', async (c) => {
  const b = await mustGet(c)
  const f = await c.req.parseBody()
  await c.env.DB.prepare('UPDATE bookings SET staff_notes=? WHERE id=?').bind(str(f.staff_notes, 3000), b.id).run()
  return back(c, b.ref, 'Notes saved.')
})

app.post('/staff/booking/:ref/complete', async (c) => {
  const b = await mustGet(c)
  await c.env.DB.prepare("UPDATE bookings SET status='completed', actual_return_at=? WHERE id=?").bind(nowLocal(c.env), b.id).run()
  return back(c, b.ref, 'Marked as completed.')
})

app.post('/staff/booking/:ref/status', async (c) => {
  const b = await mustGet(c)
  const role = c.get('user')!.role
  if (!(role === 'admin' || (role === 'safari' && b.kind === 'experience'))) return c.text('Admins only', 403)
  const f = await c.req.parseBody()
  const st = String(f.status)
  if (!['confirmed', 'cancelled'].includes(st)) return back(c, b.ref, 'Unknown status', 'error')
  await c.env.DB.prepare('UPDATE bookings SET status=? WHERE id=?').bind(st, b.id).run()
  return back(c, b.ref, st === 'cancelled' ? 'Booking cancelled.' : 'Booking confirmed.')
})

app.post('/staff/booking/:ref/taxi', async (c) => {
  if (c.get('user')!.role !== 'admin') return c.text('Admins only', 403)
  const env = c.env
  const b = await mustGet(c)
  const f = await c.req.parseBody()
  const driverId = int(f.driver_id) || null
  const price = int(f.price), commission = int(f.commission)
  const changedDriver = driverId !== b.driver_id
  await env.DB.prepare(`UPDATE bookings SET rental_price=?1, total=?1, commission=?2, driver_id=?3,
    driver_status=CASE WHEN ?5 = 1 THEN (CASE WHEN ?3 IS NULL THEN '' ELSE 'offered' END) ELSE driver_status END WHERE id=?4`)
    .bind(price, commission, driverId, b.id, changedDriver ? 1 : 0).run()
  return back(c, b.ref, driverId ? 'Saved. Now send the job to the driver on WhatsApp.' : 'Saved.')
})

app.post('/staff/booking/:ref/taxi-done', async (c) => {
  if (c.get('user')!.role !== 'admin') return c.text('Admins only', 403)
  const b = await mustGet(c)
  await completeTaxi(c.env, b)
  return back(c, b.ref, 'Trip done. Commission added to the driver balance.')
})

/** Shared by admin and the driver portal. Idempotent. */
export async function completeTaxi(env: Env, b: Booking) {
  if (b.status === 'completed' || !b.driver_id) return
  await env.DB.batch([
    env.DB.prepare("UPDATE bookings SET status='completed', driver_status='done', actual_return_at=? WHERE id=?").bind(nowLocal(env), b.id),
    env.DB.prepare("INSERT INTO driver_ledger (driver_id, booking_id, amount, note) VALUES (?,?,?,?)").bind(b.driver_id, b.id, b.commission, `Commission ${b.ref} → ${b.destination}`),
  ])
}

export async function notifyTaxiConfirmed(c: any, env: Env, ref: string) {
  const nb = await bookingByRef(env.DB, ref)
  if (nb) later(c, sendMail(env, nb.email, `Driver confirmed · ${nb.ref}`, taxiEmail(env, nb, 'confirmed')))
}

export default app
