import { priceLabel } from '../lib/expPrice'
import { clearGoogleCache, getPlace, googleOn } from '../lib/google'
import { clearContactCache, toWhatsApp } from '../lib/contact'
import { Hono } from 'hono'
import type { AppEnv } from '../lib/env'
import { AdminPage, Flash } from '../views/layout'
import { hashPassword, requireAdminOrSafari } from '../lib/auth'
import { KIND_LABEL, STATUS_LABEL } from '../lib/bookings'
import { fmtDT, getSettings, int, isEmail, lkr, normDate, nowLocal, randomToken, str, todayLocal, waLink } from '../lib/util'
import { cleanFiles, putUpload } from '../lib/files'
import { rentalDays } from '../lib/pricing'
import { driverBalance } from './driver'

const app = new Hono<AppEnv>()
app.use('/admin', requireAdminOrSafari)
app.use('/admin/*', requireAdminOrSafari)

const ok = (c: any, path: string, msg: string) => c.redirect(`${path}${path.includes('?') ? '&' : '?'}ok=${encodeURIComponent(msg)}`)
const errTo = (c: any, path: string, msg: string) => c.redirect(`${path}${path.includes('?') ? '&' : '?'}error=${encodeURIComponent(msg)}`)
const Msgs = (p: { c: any }) => <><Flash msg={p.c.req.query('ok')} /><Flash msg={p.c.req.query('error')} kind="bad" /></>
const nullInt = (v: unknown) => (String(v ?? '').trim() === '' ? null : int(v))

// ---------------- Dashboard ----------------
app.get('/admin', async (c) => {
  const env = c.env, user = c.get('user')!
  const month = todayLocal(env).slice(0, 7)
  const now = nowLocal(env)
  const [inc, exp, out, ext, taxi, unsigned, slips, drivers, today] = await Promise.all([
    env.DB.prepare("SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE kind NOT IN ('deposit','deposit_refund') AND substr(paid_on,1,7)=?").bind(month).first<{ s: number }>(),
    env.DB.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM expenses WHERE substr(spent_on,1,7)=?').bind(month).first<{ s: number }>(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE kind='scooter' AND status='active'").first<{ n: number }>(),
    env.DB.prepare("SELECT x.*, b.ref, b.guest_name FROM extensions x JOIN bookings b ON b.id=x.booking_id WHERE x.status='pending'").all<any>(),
    env.DB.prepare("SELECT ref, guest_name, destination, start_at, total, driver_status FROM bookings WHERE kind='taxi' AND status='pending' ORDER BY start_at").all<any>(),
    env.DB.prepare("SELECT ref, guest_name, start_at FROM bookings WHERE kind='scooter' AND status='pending' AND created_at > datetime('now','-3 days') ORDER BY start_at").all<any>(),
    env.DB.prepare("SELECT l.*, d.name FROM driver_ledger l JOIN drivers d ON d.id=l.driver_id WHERE l.status='pending'").all<any>(),
    env.DB.prepare("SELECT id, name FROM drivers WHERE status='pending'").all<any>(),
    env.DB.prepare(`SELECT b.ref, b.kind, b.guest_name, b.start_at, b.end_at, b.status, v.name AS vehicle_name, e.name AS experience_name, b.destination FROM bookings b
      LEFT JOIN vehicles v ON v.id=b.vehicle_id LEFT JOIN experiences e ON e.id=b.experience_id
      WHERE b.status IN ('confirmed','active','pending') AND (substr(b.start_at,1,10)=?1 OR (b.status='active' AND substr(b.end_at,1,10)<=?1)) ORDER BY b.start_at`).bind(todayLocal(env)).all<any>(),
  ])
  const owed = (await env.DB.prepare("SELECT COALESCE(SUM(amount),0) AS s FROM driver_ledger WHERE status='confirmed'").first<{ s: number }>())?.s ?? 0
  const warnKm = int((await getSettings(env.DB)).service_warn_km, 200)
  const service = (await env.DB.prepare("SELECT id, name, plate, odometer, last_service_km, service_interval_km FROM vehicles WHERE status != 'retired'").all<any>()).results
    .map((x) => ({ ...x, sv: serviceInfo(x, warnKm) })).filter((x) => x.sv.cls !== 'ok')
  const vcount = (await env.DB.prepare("SELECT COUNT(*) AS n FROM vehicles WHERE status='active'").first<{ n: number }>())?.n ?? 0
  return c.html(
    <AdminPage env={env} user={user} path="/admin" title="Dashboard">
      <div class="row between"><h1 style="font-size:28px;margin:0">Dashboard</h1><a class="btn dark" href="/admin/finance">+ Add expense</a></div>
      <div class="tiles">
        <div class="stat">Income this month<b>{lkr(inc?.s)}</b></div>
        <div class="stat">Expenses this month<b>{lkr(exp?.s)}</b></div>
        <div class="stat">Scooters out now<b>{out?.n} of {vcount}</b></div>
        <div class="stat" style="background:var(--warm)">Drivers owe you<b>{lkr(owed)}</b></div>
      </div>
      <div class="grid" style="align-items:start">
        <div class="card scroll"><h2 style="font-size:18px">Today</h2>
          <table class="t"><tbody>
            {today.results.map((b) => <tr><td>{(b.status === 'active' ? b.end_at : b.start_at).slice(11)}</td><td>{KIND_LABEL[b.kind]}</td><td><a href={`/staff/booking/${b.ref}`}>{b.guest_name}</a></td><td>{b.vehicle_name || b.experience_name || b.destination}</td><td>{b.status === 'active' ? 'Return' : STATUS_LABEL[b.status]}</td></tr>)}
            {!today.results.length && <tr><td class="muted">Nothing today.</td></tr>}
          </tbody></table>
        </div>
        <div class="card stack"><h2 style="font-size:18px;margin:0">Needs you</h2>
          {ext.results.map((x) => <a href={`/staff/booking/${x.ref}`}>Extension: {x.guest_name} → {fmtDT(x.new_end_at)}</a>)}
          {taxi.results.map((t) => <a href={`/staff/booking/${t.ref}`}>Taxi {t.ref}: {t.destination}, {fmtDT(t.start_at)} · {!t.total ? 'needs price' : t.driver_status === 'offered' ? 'waiting for driver' : 'needs driver'}</a>)}
          {slips.results.map((l) => <a href="/admin/taxi">Driver payment to confirm: {l.name} {lkr(-l.amount)}</a>)}
          {drivers.results.map((d) => <a href="/admin/taxi">New driver to approve: {d.name}</a>)}
          {unsigned.results.map((u) => <a href={`/staff/booking/${u.ref}`}>Unfinished scooter booking: {u.guest_name} ({fmtDT(u.start_at)})</a>)}
          {service.map((x) => <a href={`/admin/vehicles?edit=${x.id}#service`} style={x.sv.cls === 'bad' ? 'color:var(--bad-ink)' : ''}>{x.name} {x.plate}: {x.sv.text}</a>)}
          {!(ext.results.length + taxi.results.length + slips.results.length + drivers.results.length + unsigned.results.length + service.length) && <span class="muted">All clear.</span>}
        </div>
      </div>
    </AdminPage>,
  )
})

// ---------------- Bookings ----------------
app.get('/admin/bookings', async (c) => {
  const env = c.env, user = c.get('user')!
  const q = c.req.query()
  const where: string[] = ['1=1'], args: unknown[] = []
  const safari = user.role === 'safari'
  if (safari) where.push("b.kind = 'experience'")
  else if (q.kind) { where.push('b.kind = ?'); args.push(q.kind) }
  if (q.status) { where.push('b.status = ?'); args.push(q.status) }
  if (q.from) { where.push('substr(b.start_at,1,10) >= ?'); args.push(normDate(q.from)) }
  if (q.q) { where.push('(b.guest_name LIKE ? OR b.ref LIKE ? OR b.phone LIKE ? OR b.email LIKE ?)'); const l = `%${str(q.q, 60)}%`; args.push(l, l, l, l) }
  const { results } = await env.DB.prepare(`SELECT b.*, v.name AS vehicle_name, e.name AS experience_name FROM bookings b LEFT JOIN vehicles v ON v.id=b.vehicle_id
    LEFT JOIN experiences e ON e.id=b.experience_id WHERE ${where.join(' AND ')} ORDER BY b.start_at DESC LIMIT 200`).bind(...args).all<any>()
  return c.html(
    <AdminPage env={env} user={user} path="/admin/bookings" title="Bookings">
      <h1 style="font-size:28px;margin:0">{safari ? 'Safari & tour bookings' : 'Bookings'}</h1>
      <form class="row" method="get">
        <input name="q" value={q.q || ''} placeholder="Name, ref, phone, email" style="flex:1 1 200px" />
        {!safari && <select name="kind" style="flex:0 1 160px"><option value="">All types</option>{Object.entries(KIND_LABEL).map(([k, l]) => <option value={k} selected={q.kind === k}>{l}</option>)}</select>}
        <select name="status" style="flex:0 1 160px"><option value="">All statuses</option>{Object.entries(STATUS_LABEL).map(([k, l]) => <option value={k} selected={q.status === k}>{l}</option>)}</select>
        <div data-dp="date" data-dp-compact data-label="From date" style="flex:0 1 190px"><input type="date" name="from" value={q.from || ''} aria-label="From date" /></div>
        <button class="btn dark">Filter</button>
      </form>
      <div class="card scroll"><table class="t cards">
        <thead><tr><th>Ref</th><th>Start</th><th>Type</th><th>Guest</th><th>What</th><th>Total</th><th>Status</th></tr></thead>
        <tbody>{results.map((b) => (
          <tr><td data-label="Ref"><a href={`/staff/booking/${b.ref}`}>{b.ref}</a></td><td data-label="Start">{fmtDT(b.start_at)}</td><td data-label="Type">{KIND_LABEL[b.kind]}</td><td data-label="Guest"><span>{b.guest_name}<br /><span class="tiny muted">{b.phone}</span></span></td>
            <td data-label="What">{b.vehicle_name || b.experience_name || `→ ${b.destination}`}</td><td data-label="Total">{b.total ? lkr(b.total) : '—'}</td><td data-label="Status"><span class="badge">{STATUS_LABEL[b.status]}</span></td></tr>
        ))}</tbody>
      </table></div>
    </AdminPage>,
  )
})

// ---------------- Scooters ----------------
function serviceInfo(x: any, warnKm: number) {
  const next = (x.last_service_km || 0) + (x.service_interval_km || 2000)
  const left = next - (x.odometer || 0)
  return { next, left, cls: left <= 0 ? 'bad' : left <= warnKm ? 'warn' : 'ok', text: left <= 0 ? `Service overdue by ${(-left).toLocaleString('en-US')} km` : `Service in ${left.toLocaleString('en-US')} km` }
}

app.get('/admin/vehicles', async (c) => {
  const env = c.env, user = c.get('user')!
  const { results } = await env.DB.prepare('SELECT * FROM vehicles ORDER BY sort, id').all<any>()
  const warnKm = int((await getSettings(env.DB)).service_warn_km, 200)
  const editId = int(c.req.query('edit'))
  const v = results.find((x) => x.id === editId) || {}
  const logs = editId ? (await env.DB.prepare('SELECT * FROM service_log WHERE vehicle_id = ? ORDER BY id DESC LIMIT 10').bind(editId).all<any>()).results : []
  return c.html(
    <AdminPage env={env} user={user} path="/admin/vehicles" title="Scooters">
      <div class="row between"><h1 style="font-size:28px;margin:0">Scooters & partner bikes</h1><a class="btn dark sm" href="/admin/vehicles?edit=0#form">+ Add scooter</a></div>
      <Msgs c={c} />
      <div class="grid">
        {results.map((x) => {
          const sv = serviceInfo(x, warnKm)
          return (
            <div class="card stack" style="gap:10px">
              <div class="row between"><b style="font-size:18px">{x.name}</b><span class={`badge ${x.status === 'active' ? 'ok' : 'warn'}`}>{x.status}</span></div>
              <div class="small muted">{x.plate} · {x.owner_name ? `Partner: ${x.owner_name} (${lkr(x.owner_rate_day)}/day)` : 'Owned by Migga'}</div>
              <div class="prices">
                <div><small>Day</small><b>{x.rate_day.toLocaleString('en-US')}</b></div>
                <div><small>3 days</small><b>{x.rate_3day?.toLocaleString('en-US') ?? '—'}</b></div>
                <div><small>Week</small><b>{x.rate_week?.toLocaleString('en-US') ?? '—'}</b></div>
                <div><small>Month</small><b>{x.rate_month?.toLocaleString('en-US') ?? '—'}</b></div>
              </div>
              <div class={`tile ${sv.cls === 'ok' ? '' : sv.cls}`}>Odometer {(x.odometer || 0).toLocaleString('en-US')} km<b>{sv.text}</b><span class="tiny">Last service {x.last_service_on || '—'} at {(x.last_service_km || 0).toLocaleString('en-US')} km · every {x.service_interval_km} km</span></div>
              <div class="row" style="gap:8px">
                <a class="btn ghost sm" href={`/admin/vehicles?edit=${x.id}#form`}>Edit</a>
                <a class="btn ghost sm" href={`/admin/vehicles?edit=${x.id}#service`}>Log service</a>
                {x.gps_link && <a class="btn green sm" href={x.gps_link} target="_blank" rel="noopener">Track (GPS)</a>}
                {x.owner_token && <a class="btn ghost sm" href={`/o/${x.owner_token}`} target="_blank">Owner page</a>}
              </div>
            </div>
          )
        })}
      </div>
      <form id="form" class="card stack" method="post" action="/admin/vehicles" enctype="multipart/form-data">
        <h2 style="font-size:20px;margin:0">{v.id ? `Edit ${v.name}` : 'Add a scooter'}</h2>
        <input type="hidden" name="id" value={v.id ? String(v.id) : ''} />
        <div class="form-grid">
          <label>Name / model<input name="name" value={v.name || ''} required /></label>
          <label>Plate<input name="plate" value={v.plate || ''} required /></label>
          <label>Price 1 day (LKR)<input type="number" name="rate_day" value={v.rate_day ?? ''} required min="0" /></label>
          <label>Price 3 days total<input type="number" name="rate_3day" value={v.rate_3day ?? ''} min="0" placeholder="empty = 3 × day" /></label>
          <label>Price week total<input type="number" name="rate_week" value={v.rate_week ?? ''} min="0" /></label>
          <label>Price month total<input type="number" name="rate_month" value={v.rate_month ?? ''} min="0" /></label>
          <label>Security deposit<input type="number" name="deposit" value={v.deposit ?? 0} min="0" /></label>
          <label>Status<select name="status">{['active', 'maintenance', 'retired'].map((s) => <option selected={v.status === s}>{s}</option>)}</select></label>
          <label>Partner owner (empty = Migga)<input name="owner_name" value={v.owner_name || ''} /></label>
          <label>Owner gets per day (LKR)<input type="number" name="owner_rate_day" value={v.owner_rate_day ?? ''} min="0" /></label>
          <label>Service every (km)<input type="number" name="service_interval_km" value={v.service_interval_km ?? 2000} min="100" /></label>
          <label>Odometer now (km)<input type="number" name="odometer" value={v.odometer ?? 0} min="0" /></label>
          <label>GPS tracker IMEI<input name="gps_imei" value={v.gps_imei || ''} maxlength={20} placeholder="ST-901 IMEI" /></label>
          <label>GPS tracking link<input type="url" name="gps_link" value={v.gps_link || ''} placeholder="https://…" /></label>
          <label>Sort order<input type="number" name="sort" value={v.sort ?? 0} /></label>
          <label>Photo<input type="file" name="photo_file" accept="image/*" /></label>
        </div>
        <label>Description<input name="description" value={v.description || ''} /></label>
        <p class="small muted" style="margin:0">GPS link: the tracking page for this scooter from your GPS app (for the SinoTrack ST-901 this is the SinoTrack web/app link). Staff see a "Track scooter" button while it is rented.</p>
        <div class="row"><button class="btn dark">Save</button>{v.id && <a href="/admin/vehicles">Cancel</a>}</div>
      </form>
      {v.id && (
        <form id="service" class="card stack" method="post" action={`/admin/vehicles/${v.id}/service`}>
          <h2 style="font-size:20px;margin:0">Log a service for {v.name}</h2>
          <div class="form-grid">
            <div data-dp="date" data-label="Service date"><label>Date<input type="date" name="serviced_on" value={todayLocal(env)} max={todayLocal(env)} required /></label></div>
            <label>Odometer (km)<input type="number" name="km" value={v.odometer ?? 0} min="0" required /></label>
            <label>Cost (LKR, adds an expense)<input type="number" name="cost" min="0" /></label>
            <label>What was done<input name="note" placeholder="Oil change, brake pads…" /></label>
          </div>
          <button class="btn dark">Save service</button>
          {logs.length > 0 && <table class="t"><tbody>{logs.map((l) => <tr><td>{l.serviced_on}</td><td>{l.km.toLocaleString('en-US')} km</td><td>{l.note}</td><td>{l.cost ? lkr(l.cost) : ''}</td></tr>)}</tbody></table>}
        </form>
      )}
    </AdminPage>,
  )
})

app.post('/admin/vehicles/:id/service', async (c) => {
  const env = c.env
  const id = int(c.req.param('id'))
  const f = await c.req.parseBody()
  const km = int(f.km), date = normDate(f.serviced_on) || todayLocal(env), cost = int(f.cost)
  const ops = [
    env.DB.prepare('INSERT INTO service_log (vehicle_id, km, serviced_on, note, cost, created_by) VALUES (?,?,?,?,?,?)').bind(id, km, date, str(f.note, 200), cost, c.get('user')!.id),
    env.DB.prepare('UPDATE vehicles SET last_service_km = ?, last_service_on = ?, odometer = MAX(odometer, ?) WHERE id = ?').bind(km, date, km, id),
  ]
  if (cost > 0) ops.push(env.DB.prepare("INSERT INTO expenses (business, category, amount, spent_on, note, vehicle_id, created_by) VALUES ('scooter', 'Repairs & service', ?, ?, ?, ?, ?)").bind(cost, date, str(f.note, 200) || 'Service', id, c.get('user')!.id))
  await env.DB.batch(ops)
  return ok(c, '/admin/vehicles', 'Service saved.')
})

app.post('/admin/vehicles', async (c) => {
  const env = c.env
  const f = await c.req.parseBody()
  const id = int(f.id)
  let photo: string | null = null
  try { const up = await putUpload(env.BUCKET, 'public/vehicles', f.photo_file); if (up) photo = '/media/' + up.key } catch (e: any) { return errTo(c, '/admin/vehicles', e.message) }
  const vals = [str(f.name, 80), str(f.plate, 20).toUpperCase(), str(f.description, 200), int(f.rate_day), nullInt(f.rate_3day), nullInt(f.rate_week), nullInt(f.rate_month),
    int(f.deposit), str(f.owner_name, 80) || null, nullInt(f.owner_rate_day), ['active', 'maintenance', 'retired'].includes(String(f.status)) ? String(f.status) : 'active', int(f.sort)]
  if (!vals[0] || !vals[1] || !vals[3]) return errTo(c, '/admin/vehicles', 'Name, plate and day price are required.')
  // Fields left out of the form keep their current value (null → COALESCE in SQL).
  const has = (k: string) => f[k] !== undefined && f[k] !== ''
  const more = [has('service_interval_km') ? Math.max(100, int(f.service_interval_km)) : null, has('odometer') ? int(f.odometer) : null,
    f.gps_imei !== undefined ? str(f.gps_imei, 20) : null, f.gps_link !== undefined ? (/^https?:\/\//.test(String(f.gps_link)) ? str(f.gps_link, 300) : '') : null]
  try {
    if (id) {
      await env.DB.prepare('UPDATE vehicles SET name=?, plate=?, description=?, rate_day=?, rate_3day=?, rate_week=?, rate_month=?, deposit=?, owner_name=?, owner_rate_day=?, status=?, sort=?, service_interval_km=COALESCE(?, service_interval_km), odometer=COALESCE(?, odometer), gps_imei=COALESCE(?, gps_imei), gps_link=COALESCE(?, gps_link) WHERE id=?').bind(...vals, ...more, id).run()
      if (photo) await env.DB.prepare('UPDATE vehicles SET photo=? WHERE id=?').bind(photo, id).run()
    } else {
      await env.DB.prepare('INSERT INTO vehicles (name, plate, description, rate_day, rate_3day, rate_week, rate_month, deposit, owner_name, owner_rate_day, status, sort, photo, service_interval_km, odometer, gps_imei, gps_link) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE(?,2000),COALESCE(?,0),COALESCE(?,\'\'),COALESCE(?,\'\'))').bind(...vals, photo || '', ...more).run()
    }
    // Partner owners share one private page per owner name.
    if (vals[8]) {
      const existing = await env.DB.prepare('SELECT owner_token FROM vehicles WHERE owner_name = ? AND owner_token IS NOT NULL LIMIT 1').bind(vals[8]).first<{ owner_token: string }>()
      await env.DB.prepare('UPDATE vehicles SET owner_token = ? WHERE owner_name = ? AND owner_token IS NULL').bind(existing?.owner_token || randomToken(18), vals[8]).run()
    } else if (id) await env.DB.prepare('UPDATE vehicles SET owner_token = NULL WHERE id = ?').bind(id).run()
  } catch { return errTo(c, '/admin/vehicles', 'That plate number already exists.') }
  return ok(c, '/admin/vehicles', 'Saved.')
})

// ---------------- Experiences ----------------
app.get('/admin/experiences', async (c) => {
  const env = c.env, user = c.get('user')!
  const { results } = await env.DB.prepare('SELECT * FROM experiences ORDER BY sort, id').all<any>()
  const e = results.find((x) => x.id === int(c.req.query('edit'))) || {}
  return c.html(
    <AdminPage env={env} user={user} path="/admin/experiences" title="Safari & tours">
      <h1 style="font-size:28px;margin:0">Safaris, tours & activities</h1>
      <Msgs c={c} />
      <div class="card scroll"><table class="t">
        <thead><tr><th>Name</th><th>Type</th><th>Price</th><th>Your cost</th><th>Times</th><th>Per slot</th><th>Active</th><th></th></tr></thead>
        <tbody>{results.map((x) => <tr><td><a href={`/experiences/${x.slug}`} target="_blank">{x.name}</a></td><td>{x.category}</td><td>{priceLabel(x)}</td><td>{lkr(x.cost)}</td><td>{x.slots}</td><td>{x.capacity}</td><td>{x.active ? 'yes' : 'no'}</td><td><a href={`/admin/experiences?edit=${x.id}`}>Edit</a></td></tr>)}</tbody>
      </table></div>
      <form class="card stack" method="post" action="/admin/experiences" enctype="multipart/form-data">
        <h2 style="font-size:20px;margin:0">{e.id ? `Edit ${e.name}` : 'Add an experience'}</h2>
        <input type="hidden" name="id" value={e.id ? String(e.id) : ''} />
        <div class="form-grid">
          <label>Name<input name="name" value={e.name || ''} required /></label>
          <label>Web address (slug)<input name="slug" value={e.slug || ''} placeholder="minneriya-jeep-safari" required pattern="[a-z0-9-]+" /></label>
          <label>Type<select name="category">{['safari', 'tour', 'activity'].map((x) => <option selected={e.category === x}>{x}</option>)}</select></label>
          <label>Currency<select name="currency"><option value="LKR" selected={e.currency !== 'USD'}>LKR</option><option value="USD" selected={e.currency === 'USD'}>USD ($)</option></select></label>
          <label>Price (0 = on request)<input type="number" name="price" value={e.price ?? 0} min="0" /></label>
          <label>Each extra guest adds (0 = off)<input type="number" name="extra_price" value={e.extra_price ?? 0} min="0" /><span class="tiny muted">If set, Price is for the first guest. Safari: 75 + 10.</span></label>
          <label>Price is per<select name="price_per"><option value="group" selected={e.price_per === 'group'}>jeep / group</option><option value="person" selected={e.price_per === 'person'}>person</option></select></label>
          <label>Max people (safari: per jeep, more jeeps added)<input type="number" name="max_pax" value={e.max_pax ?? 6} min="1" /></label>
          <label>Your cost (LKR, per jeep / guide)<input type="number" name="cost" value={e.cost ?? 0} min="0" /></label>
          <label>Start times (comma separated)<input name="slots" value={e.slots || '06:00,14:00'} /></label>
          <label>Per time slot (safari: jeeps, others: bookings)<input type="number" name="capacity" value={e.capacity ?? 3} min="1" /></label>
          <label>Sort order<input type="number" name="sort" value={e.sort ?? 0} /></label>
          <label>Photo<input type="file" name="photo_file" accept="image/*" /></label>
          <label class="check"><input type="checkbox" name="active" value="1" checked={e.id ? !!e.active : true} /> Show on website</label>
        </div>
        <label>Short summary<input name="summary" value={e.summary || ''} maxlength={200} /></label>
        <label>Description<textarea name="description">{e.description || ''}</textarea></label>
        <label>Duration (e.g. About 3–4 hours)<input name="duration" value={e.duration || ''} maxlength={60} /></label>
        <label>Highlights (one per line)<textarea name="highlights">{e.highlights || ''}</textarea></label>
        <label>Best time to go<textarea name="best_time" style="min-height:70px">{e.best_time || ''}</textarea></label>
        <label>How the day goes (one step per line: Step | details)<textarea name="itinerary">{e.itinerary || ''}</textarea></label>
        <div class="form-grid">
          <label>Included (one per line, e.g. free breakfast pack)<textarea name="includes">{e.includes || ''}</textarea></label>
          <label>Not included (one per line)<textarea name="excludes">{e.excludes || ''}</textarea></label>
          <label>What to bring (one per line)<textarea name="bring">{e.bring || ''}</textarea></label>
        </div>
        <label>Questions (one per line: Question? | Answer)<textarea name="faq">{e.faq || ''}</textarea></label>
        <label>Photo gallery (one per line: image link | photo credit)<textarea name="gallery">{e.gallery || ''}</textarea></label>
        <div class="form-grid">
          <label>Add gallery photos<input type="file" name="gallery_files" accept="image/*" multiple /></label>
          <label>Credit for new photos (optional)<input name="gallery_credit" placeholder="e.g. Photo: Migga" /></label>
        </div>
        <div class="row"><button class="btn dark">Save</button>{e.id && <a href="/admin/experiences">Cancel</a>}</div>
      </form>
    </AdminPage>,
  )
})

app.post('/admin/experiences', async (c) => {
  const env = c.env
  const f = await c.req.parseBody({ all: true }) as Record<string, any>
  const id = int(f.id)
  const slug = str(f.slug, 80).toLowerCase().replace(/[^a-z0-9-]/g, '-')
  const slots = str(f.slots, 100).split(',').map((s) => s.trim()).filter((s) => /^\d{2}:\d{2}$/.test(s)).join(',') || '06:00'
  let photo: string | null = null
  try { const up = await putUpload(env.BUCKET, 'public/experiences', f.photo_file); if (up) photo = '/media/' + up.key } catch (e: any) { return errTo(c, '/admin/experiences', e.message) }
  let gallery = String(f.gallery || '').replace(/\r\n/g, '\n').trim()
  try {
    for (const file of Array.isArray(f.gallery_files) ? f.gallery_files : [f.gallery_files]) {
      const up = await putUpload(env.BUCKET, 'public/experiences', file)
      if (up) gallery += `${gallery ? '\n' : ''}/media/${up.key}${str(f.gallery_credit, 120) ? ' | ' + str(f.gallery_credit, 120) : ''}`
    }
  } catch (e: any) { return errTo(c, '/admin/experiences', e.message) }
  const details = [str(f.duration, 60), str(f.highlights, 3000), str(f.best_time, 2000), str(f.itinerary, 3000), str(f.excludes, 2000), str(f.bring, 2000), str(f.faq, 6000), gallery.slice(0, 6000)]
  const vals = [slug, str(f.name, 120), ['safari', 'tour', 'activity'].includes(String(f.category)) ? String(f.category) : 'tour', str(f.summary, 200), str(f.description, 4000), str(f.includes, 2000),
    int(f.price), String(f.price_per) === 'person' ? 'person' : 'group', Math.max(1, int(f.max_pax, 6)), int(f.cost), slots, Math.max(1, int(f.capacity, 3)), f.active === '1' ? 1 : 0, int(f.sort)]
  if (!vals[0] || !vals[1]) return errTo(c, '/admin/experiences', 'Name and slug are required.')
  try {
    if (id) {
      await env.DB.prepare('UPDATE experiences SET slug=?, name=?, category=?, summary=?, description=?, includes=?, price=?, price_per=?, max_pax=?, cost=?, slots=?, capacity=?, active=?, sort=?, duration=?, highlights=?, best_time=?, itinerary=?, excludes=?, bring=?, faq=?, gallery=? WHERE id=?').bind(...vals, ...details, id).run()
      if (photo) await env.DB.prepare('UPDATE experiences SET photo=? WHERE id=?').bind(photo, id).run()
    } else await env.DB.prepare('INSERT INTO experiences (slug, name, category, summary, description, includes, price, price_per, max_pax, cost, slots, capacity, active, sort, photo, duration, highlights, best_time, itinerary, excludes, bring, faq, gallery) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(...vals, photo || '', ...details).run()
    await env.DB.prepare('UPDATE experiences SET extra_price=?, currency=? WHERE slug=?').bind(int(f.extra_price), String(f.currency) === 'USD' ? 'USD' : 'LKR', slug).run()
  } catch { return errTo(c, '/admin/experiences', 'That web address (slug) is already used.') }
  return ok(c, '/admin/experiences', 'Saved.')
})

// ---------------- Taxi ----------------
app.get('/admin/taxi', async (c) => {
  const env = c.env, user = c.get('user')!
  const [routes, drivers, pending, s] = await Promise.all([
    env.DB.prepare('SELECT * FROM taxi_routes ORDER BY sort, id').all<any>(),
    env.DB.prepare('SELECT * FROM drivers ORDER BY status, name').all<any>(),
    env.DB.prepare("SELECT l.*, d.name FROM driver_ledger l JOIN drivers d ON d.id=l.driver_id WHERE l.status='pending' ORDER BY l.id").all<any>(),
    getSettings(env.DB),
  ])
  const balances = await Promise.all(drivers.results.map((d) => driverBalance(env.DB, d.id)))
  return c.html(
    <AdminPage env={env} user={user} path="/admin/taxi" title="Taxi">
      <h1 style="font-size:28px;margin:0">Taxi & drivers</h1>
      <Msgs c={c} />
      {pending.results.length > 0 && (
        <div class="card stack"><h2 style="font-size:18px;margin:0">Driver payments to confirm</h2>
          {pending.results.map((l) => (
            <form method="post" action={`/admin/taxi/ledger/${l.id}`} class="row">
              <span style="flex:1">{l.name} paid <b>{lkr(-l.amount)}</b> {l.slip_key && <a href={`/files/${l.slip_key}`} data-preview>slip</a>}</span>
              <button class="btn green sm" name="action" value="confirm">Confirm</button><button class="btn ghost sm" name="action" value="reject">Reject</button>
            </form>
          ))}
        </div>
      )}
      <div class="card scroll"><h2 style="font-size:18px">Drivers</h2>
        <table class="t"><thead><tr><th>Name</th><th>Vehicle</th><th>NIC / licence</th><th>Owes Migga</th><th>Status</th><th></th></tr></thead>
          <tbody>{drivers.results.map((d, i) => (
            <tr><td>{d.name}<br /><a class="tiny" href={waLink(d.phone)}>{d.phone}</a></td><td>{d.vehicle_type} · {d.vehicle_no} {d.vehicle_model}</td><td class="small">{d.nic}<br />{d.licence_no}</td>
              <td><b>{lkr(balances[i])}</b></td><td><span class={`badge ${d.status === 'approved' ? 'ok' : d.status === 'pending' ? 'warn' : 'bad'}`}>{d.status}</span></td>
              <td><form method="post" action={`/admin/taxi/driver/${d.id}`} class="row" style="gap:6px">
                {d.status !== 'approved' && <button class="btn green sm" name="status" value="approved">Approve</button>}
                {d.status !== 'blocked' && <button class="btn ghost sm" name="status" value="blocked">Block</button>}
                {d.status === 'approved' && <a class="btn ghost sm" target="_blank" href={`/d/${d.token}`}>Driver page</a>}
                {d.status === 'approved' && <a class="btn ghost sm" target="_blank" href={waLink(d.phone, `Hi ${d.name}, your Migga Taxi driver page: ${env.SITE_URL}/d/${d.token}`)}>Send link</a>}
              </form></td></tr>
          ))}</tbody></table>
        <p class="small muted">New drivers register at <a href="/drivers/join">{env.SITE_URL}/drivers/join</a>.</p>
      </div>
      <form class="card stack" method="post" action="/admin/taxi/settings">
        <h2 style="font-size:18px;margin:0">Price formula (used when a route has no fixed price)</h2>
        <div class="form-grid">
          <label>Car: LKR per km<input type="number" name="taxi_rate_km_car" value={s.taxi_rate_km_car} min="0" /></label>
          <label>Van: LKR per km<input type="number" name="taxi_rate_km_van" value={s.taxi_rate_km_van} min="0" /></label>
          <label>Minimum fare<input type="number" name="taxi_min_fare" value={s.taxi_min_fare} min="0" /></label>
          <label>Migga commission %<input type="number" name="taxi_commission_pct" value={s.taxi_commission_pct} min="0" max="100" /></label>
        </div>
        <p class="small muted" style="margin:0">Price = max(minimum fare, km × rate), rounded up to the next LKR 500.</p>
        <button class="btn dark">Save formula</button>
      </form>
      <div class="card scroll"><h2 style="font-size:18px">Fixed route prices from Sigiriya</h2>
        <table class="t"><thead><tr><th>Destination</th><th>km</th><th>Car</th><th>Van</th><th>Active</th><th></th></tr></thead>
          <tbody>
            {routes.results.map((r) => (
              <tr><td colspan={6}><form method="post" action="/admin/taxi/route" class="row" style="gap:8px">
                <input type="hidden" name="id" value={String(r.id)} />
                <input name="destination" value={r.destination} style="flex:2 1 200px" />
                <input type="number" name="km" value={r.km} aria-label="km" />
                <input type="number" name="price_car" value={r.price_car} style="flex:0 1 120px" aria-label="Car price" />
                <input type="number" name="price_van" value={r.price_van} style="flex:0 1 120px" aria-label="Van price" />
                <label class="check"><input type="checkbox" name="active" value="1" checked={!!r.active} /> on</label>
                <button class="btn sm dark">Save</button></form></td></tr>
            ))}
            <tr><td colspan={6}><form method="post" action="/admin/taxi/route" class="row" style="gap:8px">
              <input name="destination" placeholder="New destination" style="flex:2 1 200px" required />
              <input type="number" name="km" placeholder="km" />
              <input type="number" name="price_car" placeholder="Car" style="flex:0 1 120px" />
              <input type="number" name="price_van" placeholder="Van" style="flex:0 1 120px" />
              <input type="hidden" name="active" value="1" />
              <button class="btn sm">Add</button></form></td></tr>
          </tbody></table>
        <p class="small muted">Price 0 = guests see "Price on request" and you set the price on the booking.</p>
      </div>
    </AdminPage>,
  )
})

app.post('/admin/taxi/route', async (c) => {
  const f = await c.req.parseBody()
  const vals = [str(f.destination, 120), int(f.km), int(f.price_car), int(f.price_van), f.active === '1' ? 1 : 0]
  if (!vals[0]) return errTo(c, '/admin/taxi', 'Destination is required.')
  if (int(f.id)) await c.env.DB.prepare('UPDATE taxi_routes SET destination=?, km=?, price_car=?, price_van=?, active=? WHERE id=?').bind(...vals, int(f.id)).run()
  else await c.env.DB.prepare('INSERT INTO taxi_routes (destination, km, price_car, price_van, active, sort) VALUES (?,?,?,?,?,100)').bind(...vals).run()
  return ok(c, '/admin/taxi', 'Route saved.')
})

app.post('/admin/taxi/settings', async (c) => {
  const f = await c.req.parseBody()
  const keys = ['taxi_rate_km_car', 'taxi_rate_km_van', 'taxi_min_fare', 'taxi_commission_pct']
  await c.env.DB.batch(keys.map((k) => c.env.DB.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k, String(int(f[k])))))
  return ok(c, '/admin/taxi', 'Formula saved.')
})

app.post('/admin/taxi/driver/:id', async (c) => {
  const st = String((await c.req.parseBody()).status)
  if (!['approved', 'blocked', 'pending'].includes(st)) return errTo(c, '/admin/taxi', 'Unknown status')
  await c.env.DB.prepare('UPDATE drivers SET status=? WHERE id=?').bind(st, int(c.req.param('id'))).run()
  return ok(c, '/admin/taxi', `Driver ${st}.`)
})

app.post('/admin/taxi/ledger/:id', async (c) => {
  const env = c.env
  const action = String((await c.req.parseBody()).action)
  const l = await env.DB.prepare("SELECT * FROM driver_ledger WHERE id=? AND status='pending'").bind(int(c.req.param('id'))).first<any>()
  if (!l) return errTo(c, '/admin/taxi', 'Not found')
  await env.DB.prepare('UPDATE driver_ledger SET status=? WHERE id=?').bind(action === 'confirm' ? 'confirmed' : 'rejected', l.id).run()
  if (action === 'confirm')
    await env.DB.prepare("INSERT INTO payments (business, kind, method, amount, note, slip_key, staff_id, paid_on) VALUES ('taxi','commission','bank',?,?,?,?,?)")
      .bind(-l.amount, `Driver commission payment (ledger #${l.id})`, l.slip_key, c.get('user')!.id, todayLocal(env)).run()
  return ok(c, '/admin/taxi', action === 'confirm' ? 'Payment confirmed and added to income.' : 'Payment rejected.')
})

// ---------------- Finance ----------------
const EXP_CATS = ['Fuel', 'Repairs & service', 'Spare parts', 'Staff salary', 'Partner owner payout', 'Jeep / supplier', 'Shop rent', 'Marketing', 'Insurance & licences', 'Other']

app.get('/admin/finance', async (c) => {
  const env = c.env, user = c.get('user')!
  const month = /^\d{4}-\d{2}$/.test(c.req.query('month') || '') ? c.req.query('month')! : todayLocal(env).slice(0, 7)
  const safari = user.role === 'safari'
  const B = safari ? " AND business = 'experience'" : ''
  const [inc, exps, list, vehicles, partner, supplier] = await Promise.all([
    env.DB.prepare(`SELECT business, method, SUM(amount) AS s FROM payments WHERE kind NOT IN ('deposit','deposit_refund') AND substr(paid_on,1,7)=?${B} GROUP BY business, method`).bind(month).all<any>(),
    env.DB.prepare(`SELECT business, SUM(amount) AS s FROM expenses WHERE substr(spent_on,1,7)=?${B} GROUP BY business`).bind(month).all<any>(),
    env.DB.prepare(`SELECT x.*, v.name AS vehicle FROM expenses x LEFT JOIN vehicles v ON v.id=x.vehicle_id WHERE substr(spent_on,1,7)=?${B.replace('business', 'x.business')} ORDER BY spent_on DESC, id DESC`).bind(month).all<any>(),
    env.DB.prepare('SELECT id, name, plate FROM vehicles ORDER BY sort').all<any>(),
    env.DB.prepare(`SELECT v.owner_name, v.name, v.plate, b.ref, b.start_at, b.end_at, v.owner_rate_day FROM bookings b JOIN vehicles v ON v.id=b.vehicle_id
      WHERE b.kind='scooter' AND b.status IN ('active','completed') AND v.owner_name IS NOT NULL AND substr(b.start_at,1,7)=?`).bind(month).all<any>(),
    env.DB.prepare("SELECT COALESCE(SUM(cost),0) AS s FROM bookings WHERE kind='experience' AND status IN ('confirmed','completed') AND substr(start_at,1,7)=?").bind(month).first<{ s: number }>(),
  ])
  const biz = safari ? ['experience'] : ['scooter', 'experience', 'taxi', 'other']
  const incBy = (b: string) => inc.results.filter((r) => r.business === b).reduce((a, r) => a + r.s, 0)
  const expBy = (b: string) => exps.results.find((r) => r.business === b)?.s || 0
  const totalInc = biz.reduce((a, b) => a + incBy(b), 0), totalExp = biz.reduce((a, b) => a + expBy(b), 0)
  const byMethod = (m: string) => inc.results.filter((r) => r.method === m).reduce((a, r) => a + r.s, 0)
  const ownerOwed = partner.results.map((p) => ({ ...p, days: rentalDays(p.start_at, p.end_at), amount: rentalDays(p.start_at, p.end_at) * (p.owner_rate_day || 0) }))
  return c.html(
    <AdminPage env={env} user={user} path="/admin/finance" title="Finance">
      <div class="row between"><h1 style="font-size:28px;margin:0">{safari ? 'Safari finance' : 'Finance'}</h1>
        <form method="get" class="row"><div data-dp="month" data-dp-compact data-dp-submit data-label="Month" style="min-width:170px"><input type="month" name="month" value={month} aria-label="Month" required /></div><button class="btn dark sm dp-native">Show</button></form></div>
      <Msgs c={c} />
      <div class="tiles">
        <div class="stat">Income<b>{lkr(totalInc)}</b></div>
        <div class="stat">Expenses<b>{lkr(totalExp)}</b></div>
        <div class="stat" style={totalInc - totalExp >= 0 ? 'background:var(--ok)' : 'background:var(--bad)'}>Profit<b>{lkr(totalInc - totalExp)}</b></div>
      </div>
      <div class="card scroll"><table class="t">
        <thead><tr><th>Business</th><th>Income</th><th>Expenses</th><th>Profit</th></tr></thead>
        <tbody>{biz.map((b) => <tr><td>{b === 'experience' ? 'Safari & tours' : b[0].toUpperCase() + b.slice(1)}</td><td>{lkr(incBy(b))}</td><td>{lkr(expBy(b))}</td><td><b>{lkr(incBy(b) - expBy(b))}</b></td></tr>)}</tbody>
      </table>
        <p class="small muted">By method: cash {lkr(byMethod('cash'))} · card {lkr(byMethod('card'))} · bank {lkr(byMethod('bank'))} · online {lkr(byMethod('online'))}. Deposits are not counted as income.</p>
        <p class="small muted">Supplier costs for safaris & tours booked this month: {lkr(supplier?.s)} (add them as expenses when you pay).</p>
      </div>
      {!safari && ownerOwed.length > 0 && (
        <div class="card scroll"><h2 style="font-size:18px">Partner bike payouts this month</h2>
          <table class="t"><tbody>{ownerOwed.map((o) => <tr><td>{o.owner_name}</td><td>{o.name} {o.plate}</td><td>{o.ref}</td><td>{o.days} days</td><td><b>{lkr(o.amount)}</b></td></tr>)}</tbody></table>
        </div>
      )}
      <form class="card stack" method="post" action="/admin/finance/expense" enctype="multipart/form-data">
        <h2 style="font-size:18px;margin:0">Add expense</h2>
        <div class="form-grid">
          <div data-dp="date" data-label="Date"><label>Date<input type="date" name="spent_on" value={todayLocal(env)} required /></label></div>
          <label>Business<select name="business">{biz.map((b) => <option value={b}>{b === 'experience' ? 'safari & tours' : b}</option>)}</select></label>
          <label>Category<select name="category">{EXP_CATS.map((x) => <option>{x}</option>)}</select></label>
          <label>Amount (LKR)<input type="number" name="amount" min="1" required /></label>
          {!safari && <label>Scooter (optional)<select name="vehicle_id"><option value="">—</option>{vehicles.results.map((v) => <option value={String(v.id)}>{v.name} {v.plate}</option>)}</select></label>}
          <label>Receipt photo<input type="file" name="receipt" accept="image/*,application/pdf" /></label>
        </div>
        <label>Note<input name="note" /></label>
        <button class="btn dark">Save expense</button>
      </form>
      <div class="card scroll"><h2 style="font-size:18px">Expenses in {month}</h2>
        <table class="t"><tbody>{list.results.map((x) => <tr><td>{x.spent_on}</td><td>{x.business}</td><td>{x.category}{x.vehicle ? ` · ${x.vehicle}` : ''}</td><td>{x.note}{x.receipt_key && <> · <a href={`/files/${x.receipt_key}`} data-preview>receipt</a></>}</td><td>{lkr(x.amount)}</td>
          <td><form method="post" action={`/admin/finance/expense/${x.id}/delete`}><button class="btn ghost sm" onclick="return confirm('Delete this expense?')">Delete</button></form></td></tr>)}</tbody></table>
      </div>
      <p><a class="btn ghost" href={`/admin/finance/export.csv?month=${month}`}>Download {month} as CSV (Excel)</a></p>
    </AdminPage>,
  )
})

app.post('/admin/finance/expense', async (c) => {
  const env = c.env
  const f = await c.req.parseBody()
  const amount = int(f.amount)
  const date = normDate(f.spent_on)
  if (amount <= 0 || !date) return errTo(c, '/admin/finance', 'Date and amount are required.')
  let key: string | null = null
  try { key = (await putUpload(env.BUCKET, 'receipts', f.receipt))?.key ?? null } catch (e: any) { return errTo(c, '/admin/finance', e.message) }
  const biz = c.get('user')!.role === 'safari' ? 'experience' : ['scooter', 'experience', 'taxi', 'other'].includes(String(f.business)) ? String(f.business) : 'other'
  await env.DB.prepare('INSERT INTO expenses (business, category, amount, spent_on, note, vehicle_id, receipt_key, created_by) VALUES (?,?,?,?,?,?,?,?)')
    .bind(biz, str(f.category, 60) || 'Other', amount, date, str(f.note, 300), nullInt(f.vehicle_id), key, c.get('user')!.id).run()
  return ok(c, `/admin/finance?month=${date.slice(0, 7)}`, 'Expense saved.')
})

app.post('/admin/finance/expense/:id/delete', async (c) => {
  const only = c.get('user')!.role === 'safari' ? " AND business = 'experience'" : ''
  await c.env.DB.prepare(`DELETE FROM expenses WHERE id=?${only}`).bind(int(c.req.param('id'))).run()
  return ok(c, '/admin/finance', 'Expense deleted.')
})

app.get('/admin/finance/export.csv', async (c) => {
  const env = c.env
  const month = /^\d{4}-\d{2}$/.test(c.req.query('month') || '') ? c.req.query('month')! : todayLocal(env).slice(0, 7)
  const only = c.get('user')!.role === 'safari'
  const p = await env.DB.prepare(`SELECT p.paid_on AS date, p.business, p.kind, p.method, p.amount, b.ref, p.note FROM payments p LEFT JOIN bookings b ON b.id=p.booking_id WHERE substr(p.paid_on,1,7)=?${only ? " AND p.business='experience'" : ''} ORDER BY p.paid_on`).bind(month).all<any>()
  const e = await env.DB.prepare(`SELECT spent_on AS date, business, category, amount, note FROM expenses WHERE substr(spent_on,1,7)=?${only ? " AND business='experience'" : ''} ORDER BY spent_on`).bind(month).all<any>()
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const rows = [['date', 'type', 'business', 'detail', 'method', 'amount', 'booking', 'note'].join(',')]
  for (const r of p.results) rows.push([r.date, 'income', r.business, r.kind, r.method, r.amount, r.ref, r.note].map(q).join(','))
  for (const r of e.results) rows.push([r.date, 'expense', r.business, r.category, '', -r.amount, '', r.note].map(q).join(','))
  return c.body('﻿' + rows.join('\n'), 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="migga-${month}.csv"` })
})

// ---------------- Agreement ----------------
const PLACEHOLDERS = '{ref} {guest_name} {nationality} {dob} {passport_no} {phone} {email} {stay_address} {home_address} {emergency_contact} {licence_no} {licence_country} {idp_no} {permit} {vehicle} {plate} {start} {end} {days} {rental_price} {extras} {total} {deposit} and any setting key such as {late_fee_hour}'

app.get('/admin/agreement', async (c) => {
  const env = c.env, user = c.get('user')!
  const { results } = await env.DB.prepare('SELECT id, title, active, created_at, body FROM agreement_versions ORDER BY id DESC').all<any>()
  const current = results.find((r) => r.active) || results[0]
  return c.html(
    <AdminPage env={env} user={user} path="/admin/agreement" title="Agreement">
      <h1 style="font-size:28px;margin:0">Rental agreement</h1>
      <Msgs c={c} />
      <p class="muted" style="margin:0">Saving creates a new version for new bookings. Guests who already signed keep the exact text they signed.</p>
      <form class="card stack" method="post" action="/admin/agreement">
        <label>Title<input name="title" value={`Scooter Rental Agreement v${results.length + 1}`} required /></label>
        <label>Text<textarea name="body" style="min-height:480px;font-family:ui-monospace,monospace;font-size:14px" required>{current?.body || ''}</textarea></label>
        <p class="small muted" style="margin:0">Lines starting with "## " become headings. Placeholders: {PLACEHOLDERS}.</p>
        <button class="btn dark">Save as new version</button>
      </form>
      <div class="card scroll"><table class="t"><thead><tr><th>Version</th><th>Created</th><th></th></tr></thead>
        <tbody>{results.map((r) => <tr><td>{r.title}</td><td>{r.created_at.slice(0, 10)}</td><td>{r.active ? <span class="badge ok">In use</span> : ''}</td></tr>)}</tbody></table></div>
    </AdminPage>,
  )
})

app.post('/admin/agreement', async (c) => {
  const f = await c.req.parseBody()
  const body = String(f.body || '').replace(/\r\n/g, '\n').trim().slice(0, 30000)
  if (body.length < 50) return errTo(c, '/admin/agreement', 'The agreement text is too short.')
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE agreement_versions SET active=0'),
    c.env.DB.prepare('INSERT INTO agreement_versions (title, body, active) VALUES (?,?,1)').bind(str(f.title, 120), body),
  ])
  return ok(c, '/admin/agreement', 'New agreement version saved and in use.')
})

// ---------------- Settings, extras, damage price list ----------------
const SETTING_LABELS: [string, string][] = [
  ['business_phone', 'Shop phone (shown on website, emails, agreement)'], ['whatsapp', 'WhatsApp number (empty = same as phone)'],
  ['shop_address', 'Shop address (shown to guests)'], ['maps_url', 'Google Maps link to the shop'], ['late_grace_min', 'Late return grace (minutes)'],
  ['late_fee_hour', 'Late fee per hour (LKR)'], ['late_full_day_hours', 'Charge a full day after this many hours late'], ['fuel_charge', 'Fuel shortfall charge (LKR)'],
  ['key_fee', 'Lost key (LKR)'], ['cancel_hours', 'Free cancellation until (hours before)'], ['retention_days', 'Delete documents & inspection photos after (days from return)'],
  ['card_fee_pct', 'Card service fee % (bank charge, paid by guest)'], ['permit_service_price', 'AAC permit service price (LKR)'], ['delivery_enabled', 'Hotel delivery'], ['usd_rate', 'USD rate (LKR for $1, used for safari prices)'], ['delivery_fee', 'Hotel delivery fee (LKR, 0 = free)'],
]

app.get('/admin/settings', async (c) => {
  const env = c.env, user = c.get('user')!
  const [s, extras, damage, files] = await Promise.all([getSettings(env.DB), env.DB.prepare('SELECT * FROM extras ORDER BY sort, id').all<any>(), env.DB.prepare('SELECT * FROM damage_items ORDER BY id').all<any>(),
    env.DB.prepare("SELECT (SELECT COUNT(*) FROM documents WHERE type IN ('passport','licence','idp','permit','other')) AS docs, (SELECT COUNT(*) FROM inspection_photos) AS pics, (SELECT COUNT(*) FROM bookings WHERE keep_files = 1) AS kept").first<any>()])
  return c.html(
    <AdminPage env={env} user={user} path="/admin/settings" title="Settings">
      <h1 style="font-size:28px;margin:0">Prices & settings</h1>
      <Msgs c={c} />
      <form class="card flat row between" method="post" action="/admin/files/clean">
        <span class="small"><b>File storage (R2):</b> {files?.docs || 0} guest documents · {files?.pics || 0} inspection photos{files?.kept ? ` · ${files.kept} bookings kept for disputes` : ''}.<br />
          <span class="muted">Deleted automatically every night, {int(s.retention_days, 30)} days after each return. Signed agreements are kept.</span></span>
        <button class="btn ghost sm">Clean up now</button>
      </form>
      <form class="card stack" method="post" action="/admin/settings">
        <h2 style="font-size:18px;margin:0">Rules & fees</h2>
        <div class="form-grid">{SETTING_LABELS.map(([k, l]) => k === 'delivery_enabled'
          ? <label>{l}<select name={k}><option value="1" selected={s[k] !== '0'}>On: guests can choose hotel delivery</option><option value="0" selected={s[k] === '0'}>Off: shop pickup only</option></select></label>
          : <label>{l}<input name={k} value={s[k] ?? ''} /></label>)}</div>
        <button class="btn dark">Save</button>
      </form>
      <div class="card scroll"><h2 style="font-size:18px">Extras (free or paid)</h2>
        {[...extras.results, { id: 0, name: '', price: 0, per: 'rental', applies_to: 'scooter', stock: null, active: 1, sort: 50 }].map((e) => (
          <form method="post" action="/admin/settings/extra" class="row" style="gap:8px;margin-bottom:8px">
            <input type="hidden" name="id" value={String(e.id)} />
            <input name="name" value={e.name} placeholder="New extra" style="flex:2 1 180px" required />
            <input type="number" name="price" value={e.price} min="0" style="flex:0 1 110px" aria-label="Price" />
            <select name="per" style="flex:0 1 120px">{['rental', 'day', 'person'].map((x) => <option selected={e.per === x}>{x}</option>)}</select>
            <select name="applies_to" style="flex:0 1 130px">{['scooter', 'experience', 'all'].map((x) => <option selected={e.applies_to === x}>{x}</option>)}</select>
            <input type="number" name="stock" value={e.stock ?? ''} placeholder="stock" aria-label="Stock" />
            <label class="check"><input type="checkbox" name="active" value="1" checked={!!e.active} /> on</label>
            <button class="btn sm dark">{e.id ? 'Save' : 'Add'}</button>
          </form>
        ))}
        <p class="small muted">Price 0 = free. Stock = how many you own (empty = unlimited).</p>
      </div>
      <div class="card scroll"><h2 style="font-size:18px">Damage price list</h2>
        {[...damage.results, { id: 0, name: '', price: 0, active: 1 }].map((d) => (
          <form method="post" action="/admin/settings/damage" class="row" style="gap:8px;margin-bottom:8px">
            <input type="hidden" name="id" value={String(d.id)} />
            <input name="name" value={d.name} placeholder="New damage item" style="flex:2 1 220px" required />
            <input type="number" name="price" value={d.price} min="0" style="flex:0 1 130px" aria-label="Price" />
            <label class="check"><input type="checkbox" name="active" value="1" checked={!!d.active} /> on</label>
            <button class="btn sm dark">{d.id ? 'Save' : 'Add'}</button>
          </form>
        ))}
      </div>
    </AdminPage>,
  )
})

app.post('/admin/settings', async (c) => {
  const f = await c.req.parseBody()
  if (f.whatsapp !== undefined) f.whatsapp = toWhatsApp(String(f.whatsapp))
  await c.env.DB.batch(SETTING_LABELS.map(([k]) => c.env.DB.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k, str(f[k], 500))))
  clearContactCache()
  return ok(c, '/admin/settings', 'Settings saved.')
})
app.post('/admin/files/clean', async (c) => {
  const raw = (await getSettings(c.env.DB)).retention_days
  const days = raw == null || raw === '' ? 30 : Math.max(0, int(raw, 30))
  const n = await cleanFiles(c.env, days)
  return ok(c, '/admin/settings', n ? `Deleted ${n} old files from storage.` : 'Nothing to delete: no files are older than the storage period.')
})
app.post('/admin/settings/extra', async (c) => {
  const f = await c.req.parseBody()
  const vals = [str(f.name, 80), int(f.price), ['rental', 'day', 'person'].includes(String(f.per)) ? String(f.per) : 'rental', ['scooter', 'experience', 'all'].includes(String(f.applies_to)) ? String(f.applies_to) : 'scooter', nullInt(f.stock), f.active === '1' ? 1 : 0]
  if (int(f.id)) await c.env.DB.prepare('UPDATE extras SET name=?, price=?, per=?, applies_to=?, stock=?, active=? WHERE id=?').bind(...vals, int(f.id)).run()
  else await c.env.DB.prepare('INSERT INTO extras (name, price, per, applies_to, stock, active, sort) VALUES (?,?,?,?,?,?,50)').bind(...vals).run()
  return ok(c, '/admin/settings', 'Extra saved.')
})
app.post('/admin/settings/damage', async (c) => {
  const f = await c.req.parseBody()
  const vals = [str(f.name, 80), int(f.price), f.active === '1' ? 1 : 0]
  if (int(f.id)) await c.env.DB.prepare('UPDATE damage_items SET name=?, price=?, active=? WHERE id=?').bind(...vals, int(f.id)).run()
  else await c.env.DB.prepare('INSERT INTO damage_items (name, price, active) VALUES (?,?,?)').bind(...vals).run()
  return ok(c, '/admin/settings', 'Damage item saved.')
})

// ---------------- Seasons & promo codes ----------------
app.get('/admin/promos', async (c) => {
  const env = c.env, user = c.get('user')!
  const [seasons, codes, uses] = await Promise.all([
    env.DB.prepare('SELECT * FROM seasons ORDER BY id').all<any>(),
    env.DB.prepare('SELECT * FROM promo_codes ORDER BY active DESC, id DESC').all<any>(),
    env.DB.prepare("SELECT promo_code, COUNT(*) AS n, SUM(total) AS revenue FROM bookings WHERE promo_code != '' AND status != 'cancelled' GROUP BY promo_code").all<any>(),
  ])
  const use = (code: string) => uses.results.find((u) => u.promo_code === code)
  return c.html(
    <AdminPage env={env} user={user} path="/admin/promos" title="Seasons & promos">
      <h1 style="font-size:28px;margin:0">Seasons & promo codes</h1>
      <Msgs c={c} />
      <div class="card stack">
        <h2 style="font-size:18px;margin:0">Seasonal scooter prices</h2>
        <p class="small muted" style="margin:0">Each year between these dates, scooter prices change by this percent (for example +20% in high season, −10% in low season). Dates can cross the new year.</p>
        {[...seasons.results, { id: 0, name: '', start_md: '', end_md: '', pct: 0, active: 1 }].map((x) => (
          <form method="post" action="/admin/promos/season" class="season-row">
            <input type="hidden" name="id" value={String(x.id)} />
            <input name="name" value={x.name} placeholder="New season name" required class="sn" aria-label="Season name" />
            <input name="start_md" value={x.start_md} placeholder="From MM-DD" pattern="\d{2}-\d{2}" required aria-label="From (MM-DD)" />
            <input name="end_md" value={x.end_md} placeholder="To MM-DD" pattern="\d{2}-\d{2}" required aria-label="To (MM-DD)" />
            <input type="number" name="pct" value={x.pct} min="-90" max="300" aria-label="Percent change" placeholder="%" />
            <label class="check"><input type="checkbox" name="active" value="1" checked={!!x.active} /> on</label>
            <button class="btn dark sm">{x.id ? 'Save' : 'Add'}</button>
          </form>
        ))}
      </div>
      <div class="card stack">
        <h2 style="font-size:18px;margin:0">Promo codes</h2>
        <p class="small muted" style="margin:0">Give a code to a hotel or partner and see how many bookings it brings. Guests enter it when booking.</p>
        <div class="scroll"><table class="t cards">
          <thead><tr><th>Code</th><th>Discount</th><th>For</th><th>Partner</th><th>Valid</th><th>Used</th><th>Bookings</th><th></th></tr></thead>
          <tbody>{codes.results.map((p) => (
            <tr><td data-label="Code"><b>{p.code}</b></td><td data-label="Discount">{p.pct ? `${p.pct}%` : ''}{p.amount ? ` ${lkr(p.amount)}` : ''}</td><td data-label="For">{p.applies_to}</td><td data-label="Partner">{p.partner || '—'}</td>
              <td data-label="Valid" class="small">{p.valid_from || 'any'} → {p.valid_to || 'any'}</td><td data-label="Used">{p.used}{p.max_uses != null ? ` / ${p.max_uses}` : ''}</td>
              <td data-label="Bookings">{use(p.code)?.n || 0} · {lkr(use(p.code)?.revenue || 0)}</td>
              <td><form method="post" action={`/admin/promos/code/${p.id}/toggle`}><button class="btn ghost sm">{p.active ? 'Turn off' : 'Turn on'}</button></form></td></tr>
          ))}</tbody>
        </table></div>
        <form method="post" action="/admin/promos/code" class="stack">
          <div class="form-grid">
            <label>Code<input name="code" required maxlength={30} placeholder="HOTELSIGIRIYA10" style="text-transform:uppercase" /></label>
            <label>Percent off<input type="number" name="pct" min="0" max="100" value="10" /></label>
            <label>Or LKR off<input type="number" name="amount" min="0" value="0" /></label>
            <label>For<select name="applies_to"><option value="all">Everything</option><option value="scooter">Scooters</option><option value="experience">Safari & tours</option></select></label>
            <label>Partner (hotel)<input name="partner" maxlength={80} /></label>
            <div data-dp="date" data-label="Valid from (optional)"><label>Valid from<input type="date" name="valid_from" /></label></div>
            <div data-dp="date" data-label="Valid until (optional)"><label>Valid until<input type="date" name="valid_to" /></label></div>
            <label>Max uses (empty = unlimited)<input type="number" name="max_uses" min="1" /></label>
          </div>
          <button class="btn dark">Create code</button>
        </form>
      </div>
      <p class="small muted">Returning guests can get an automatic discount: set "Returning guest discount %" in <a href="/admin/settings">Prices & settings</a>.</p>
    </AdminPage>,
  )
})

app.post('/admin/promos/season', async (c) => {
  const f = await c.req.parseBody()
  const md = (v: unknown) => (/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(v)) ? String(v) : '')
  const vals = [str(f.name, 60), md(f.start_md), md(f.end_md), Math.max(-90, Math.min(300, int(f.pct))), f.active === '1' ? 1 : 0]
  if (!vals[0] || !vals[1] || !vals[2]) return errTo(c, '/admin/promos', 'Name and dates (MM-DD) are required.')
  if (int(f.id)) await c.env.DB.prepare('UPDATE seasons SET name=?, start_md=?, end_md=?, pct=?, active=? WHERE id=?').bind(...vals, int(f.id)).run()
  else await c.env.DB.prepare('INSERT INTO seasons (name, start_md, end_md, pct, active) VALUES (?,?,?,?,?)').bind(...vals).run()
  return ok(c, '/admin/promos', 'Season saved.')
})

app.post('/admin/promos/code', async (c) => {
  const f = await c.req.parseBody()
  const code = str(f.code, 30).toUpperCase().replace(/[^A-Z0-9_-]/g, '')
  if (!code || (!int(f.pct) && !int(f.amount))) return errTo(c, '/admin/promos', 'A code and a discount are required.')
  try {
    await c.env.DB.prepare('INSERT INTO promo_codes (code, pct, amount, applies_to, valid_from, valid_to, max_uses, partner) VALUES (?,?,?,?,?,?,?,?)')
      .bind(code, Math.min(100, Math.max(0, int(f.pct))), Math.max(0, int(f.amount)), ['scooter', 'experience'].includes(String(f.applies_to)) ? String(f.applies_to) : 'all',
        normDate(f.valid_from) || null, normDate(f.valid_to) || null, nullInt(f.max_uses), str(f.partner, 80)).run()
  } catch { return errTo(c, '/admin/promos', 'That code already exists.') }
  return ok(c, '/admin/promos', `Code ${code} created.`)
})

app.post('/admin/promos/code/:id/toggle', async (c) => {
  await c.env.DB.prepare('UPDATE promo_codes SET active = 1 - active WHERE id = ?').bind(int(c.req.param('id'))).run()
  return ok(c, '/admin/promos', 'Updated.')
})

// ---------------- Reviews ----------------
app.get('/admin/reviews', async (c) => {
  const env = c.env, user = c.get('user')!
  const { results } = await env.DB.prepare('SELECT * FROM reviews ORDER BY active DESC, sort, id DESC').all<any>()
  const s = await getSettings(env.DB)
  const ids = String(s.google_place_ids || '').split(/[\s,]+/).filter(Boolean)
  const places = googleOn(env) ? (await Promise.all(ids.map((id) => getPlace(env, id)))).filter(Boolean) as any[] : []
  return c.html(
    <AdminPage env={env} user={user} path="/admin/reviews" title="Reviews">
      <h1 style="font-size:28px;margin:0">Reviews</h1>
      <Msgs c={c} />
      <div class="card stack">
        <h2 style="font-size:18px;margin:0">Google reviews (automatic)</h2>
        {googleOn(env)
          ? places.length ? <div class="stack">{places.map((p) => <div class="row between"><span><b>{p.name}</b> · ★ {p.rating.toFixed(1)} from {p.count} reviews</span><span class="badge ok">{p.reviews.length} latest shown</span></div>)}</div>
            : <p class="small" style="margin:0;color:var(--bad-ink)">The Google key is set but no place loaded. Check the Place IDs below and that "Places API (New)" is enabled for the key.</p>
          : <p class="small muted" style="margin:0">Off. Add a Google Places API key to show your latest Google reviews, rating and review count automatically (see README → Google reviews). Google only gives the 5 newest/most helpful reviews per listing, so add your other favourite reviews below.</p>}
        {googleOn(env) && <form method="post" action="/admin/reviews/refresh"><button class="btn ghost sm">Refresh Google reviews & photos now</button> <span class="tiny muted">They also refresh by themselves every 3 hours.</span></form>}
        <form method="post" action="/admin/reviews/places" class="row" style="gap:8px;align-items:end">
          <label style="flex:1 1 320px">Google Place IDs (comma separated)<input name="google_place_ids" value={s.google_place_ids || ''} /></label>
          <label style="flex:0 1 120px">Rating shown<input name="google_rating" value={s.google_rating || ''} inputmode="decimal" /></label>
          <label style="flex:0 1 140px">Review count<input name="google_review_count" value={s.google_review_count || ''} inputmode="numeric" /></label>
          <div class="tiny muted" style="flex:1 1 100%;margin-top:6px"><b>Jeep safari listing</b> (shown on the safari pages)</div>
          <label style="flex:1 1 260px">Safari Place ID<input name="safari_place_id" value={s.safari_place_id || ''} /></label>
          <label style="flex:1 1 260px">Safari reviews link<input name="safari_review_link" type="url" value={s.safari_review_link || ''} placeholder="https://share.google/…" /></label>
          <label style="flex:0 1 120px">Safari rating<input name="safari_rating" value={s.safari_rating || ''} inputmode="decimal" /></label>
          <label style="flex:0 1 140px">Safari review count<input name="safari_review_count" value={s.safari_review_count || ''} inputmode="numeric" /></label>
          <button class="btn dark sm">Save</button>
        </form>
      </div>
      <div class="card stack">
        <h2 style="font-size:18px;margin:0">Add a review</h2>
        <p class="small muted" style="margin:0">Copy real reviews guests left on Google, TripAdvisor, Facebook or WhatsApp. They scroll on the website next to the Google ones.</p>
        <form method="post" action="/admin/reviews" class="stack">
          <div class="form-grid">
            <label>Guest name<input name="author" required maxlength={60} /></label>
            <label>Stars<select name="rating">{[5, 4, 3, 2, 1].map((n) => <option value={String(n)}>{n} ★</option>)}</select></label>
            <label>Where<select name="source">{['Google', 'TripAdvisor', 'Facebook', 'WhatsApp', 'Booking.com', 'Airbnb'].map((x) => <option>{x}</option>)}</select></label>
            <label>For<select name="business"><option value="scooter">Scooters</option><option value="safari">Safari</option><option value="tours">Tours & activities</option><option value="all">Everything</option></select></label>
            <label>When (e.g. "March 2026")<input name="review_date" maxlength={30} /></label>
            <label>Link to the review (optional)<input name="link" type="url" maxlength={300} /></label>
          </div>
          <label>Review text<textarea name="text" rows={4} required maxlength={1200}></textarea></label>
          <button class="btn dark">Add review</button>
        </form>
      </div>
      <div class="card scroll"><table class="t cards">
        <thead><tr><th>Guest</th><th>Stars</th><th>Where</th><th>For</th><th>Review</th><th></th></tr></thead>
        <tbody>{results.map((r) => (
          <tr style={r.active ? '' : 'opacity:.5'}><td data-label="Guest"><b>{r.author}</b><br /><span class="tiny muted">{r.review_date}</span></td><td data-label="Stars">{'★'.repeat(r.rating)}</td><td data-label="Where">{r.source}</td><td data-label="For">{r.business}</td>
            <td data-label="Review" class="small" style="max-width:420px">{r.text.slice(0, 160)}{r.text.length > 160 ? '…' : ''}</td>
            <td><form method="post" action={`/admin/reviews/${r.id}/toggle`}><button class="btn ghost sm">{r.active ? 'Hide' : 'Show'}</button></form></td></tr>
        ))}{!results.length && <tr><td colspan={6} class="muted">No reviews added yet.</td></tr>}</tbody>
      </table></div>
    </AdminPage>,
  )
})
app.post('/admin/reviews', async (c) => {
  const f = await c.req.parseBody()
  if (!str(f.author, 60) || !str(f.text, 1200)) return errTo(c, '/admin/reviews', 'Name and review text are required.')
  const link = /^https?:\/\//.test(String(f.link || '')) ? str(f.link, 300) : ''
  await c.env.DB.prepare('INSERT INTO reviews (author, rating, text, review_date, source, link, business) VALUES (?,?,?,?,?,?,?)')
    .bind(str(f.author, 60), Math.min(5, Math.max(1, int(f.rating, 5))), str(f.text, 1200), str(f.review_date, 30), str(f.source, 20) || 'Google', link,
      ['scooter', 'safari', 'tours', 'all'].includes(String(f.business)) ? String(f.business) : 'all').run()
  return ok(c, '/admin/reviews', 'Review added.')
})
app.post('/admin/reviews/:id/toggle', async (c) => {
  await c.env.DB.prepare('UPDATE reviews SET active = 1 - active WHERE id = ?').bind(int(c.req.param('id'))).run()
  return ok(c, '/admin/reviews', 'Updated.')
})
app.post('/admin/reviews/refresh', async (c) => {
  await clearGoogleCache(c.env)
  return ok(c, '/admin/reviews', 'Refreshed: the newest Google reviews and photos load on the next page view.')
})
app.post('/admin/reviews/places', async (c) => {
  const f = await c.req.parseBody()
  const ids = String(f.google_place_ids || '').split(/[\s,]+/).filter((x) => /^[\w-]{10,}$/.test(x)).join(',')
  const put = (k: string, v: string) => c.env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v)
  const rate = (v: unknown) => { const n = Math.min(5, Math.max(0, Number(v) || 0)); return n ? n.toFixed(1) : '' }
  const sid = /^[\w-]{10,}$/.test(String(f.safari_place_id || '').trim()) ? String(f.safari_place_id).trim() : ''
  const slink = /^https:\/\//.test(String(f.safari_review_link || '')) ? str(f.safari_review_link, 300) : ''
  await c.env.DB.batch([put('google_place_ids', ids), put('google_rating', rate(f.google_rating)), put('google_review_count', String(int(f.google_review_count) || '')),
    put('safari_place_id', sid), put('safari_review_link', slink), put('safari_rating', rate(f.safari_rating)), put('safari_review_count', String(int(f.safari_review_count) || ''))])
  return ok(c, '/admin/reviews', 'Place IDs saved.')
})

// ---------------- Places to eat ----------------
app.get('/admin/places', async (c) => {
  const env = c.env, user = c.get('user')!
  const { results } = await env.DB.prepare('SELECT * FROM places ORDER BY sort, id').all<any>()
  const editId = int(c.req.query('edit'))
  const blank = { id: 0, slug: '', name: '', category: 'eat', tagline: '', description: '', highlights: '', address: '', phone: '', hours: '', maps_url: '', place_id: '', gallery: '', active: 1, sort: 10 }
  const v = results.find((x) => x.id === editId) || (c.req.query('new') ? blank : null)
  return c.html(
    <AdminPage env={env} user={user} path="/admin/places" title="Places to eat">
      <div class="row between"><h1 style="font-size:28px;margin:0">Places to eat</h1><a class="btn dark sm" href="/admin/places?new=1">+ Add place</a></div>
      <Msgs c={c} />
      <p class="small muted" style="margin:0">Shown on the home page and the tours page as "Best place to eat". With a Google key, photos and rating load from Google automatically; you can also upload your own photos.</p>
      <div class="stack">{results.map((x) => (
        <div class="card flat row between"><span><b>{x.name}</b> <span class="small muted">· {x.tagline}</span>{!x.active && <span class="badge">hidden</span>}</span>
          <span class="row"><a class="btn ghost sm" href={`/eat/${x.slug}`} target="_blank">View</a><a class="btn dark sm" href={`/admin/places?edit=${x.id}`}>Edit</a></span></div>
      ))}</div>
      {v && (
        <form class="card stack" method="post" action="/admin/places" enctype="multipart/form-data">
          <input type="hidden" name="id" value={String(v.id)} />
          <div class="form-grid">
            <label>Name<input name="name" value={v.name} required maxlength={80} /></label>
            <label>Badge (e.g. "Best place to eat in Sigiriya")<input name="tagline" value={v.tagline} maxlength={60} /></label>
            <label>Opening hours<input name="hours" value={v.hours} maxlength={80} /></label>
            <label>Address<input name="address" value={v.address} maxlength={120} /></label>
            <label>Phone / WhatsApp<input name="phone" value={v.phone} maxlength={20} /></label>
            <label>Google Maps link<input name="maps_url" value={v.maps_url} maxlength={300} /></label>
            <label>Google Place ID<input name="place_id" value={v.place_id} maxlength={80} /></label>
            <label>Order<input type="number" name="sort" value={v.sort} /></label>
          </div>
          <label>Description<textarea name="description" rows={3} maxlength={800}>{v.description}</textarea></label>
          <label>Highlights (one per line)<textarea name="highlights" rows={4}>{v.highlights}</textarea></label>
          <label>Your photos (one per line: "url | credit")<textarea name="gallery" rows={3}>{v.gallery}</textarea></label>
          <label>Upload photos<input type="file" name="photos" accept="image/*" multiple /></label>
          <label class="check"><input type="checkbox" name="active" value="1" checked={!!v.active} /> Show on the website</label>
          <button class="btn dark">Save</button>
        </form>
      )}
    </AdminPage>,
  )
})
app.post('/admin/places', async (c) => {
  const env = c.env
  const f = await c.req.parseBody({ all: true })
  const one = (k: string) => (Array.isArray(f[k]) ? (f[k] as any[])[0] : f[k])
  const id = int(one('id'))
  const name = str(one('name'), 80)
  if (!name) return errTo(c, '/admin/places', 'Name is required.')
  let gallery = String(one('gallery') || '').trim()
  const files = ([] as any[]).concat(f.photos || []).filter((x) => x && typeof x === 'object' && x.size > 0)
  try {
    for (const file of files) { const up = await putUpload(env.BUCKET, 'public/places', file); if (up) gallery = `/media/${up.key}${gallery ? '\n' + gallery : ''}` }
  } catch (e: any) { return errTo(c, `/admin/places?edit=${id}`, e.message) }
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const vals = [name, str(one('tagline'), 60), str(one('description'), 800), str(one('highlights'), 800), str(one('address'), 120), str(one('phone'), 20), str(one('hours'), 80),
    /^https?:\/\//.test(String(one('maps_url') || '')) ? str(one('maps_url'), 300) : '', str(one('place_id'), 80).replace(/[^\w-]/g, ''), gallery.slice(0, 4000), one('active') === '1' ? 1 : 0, int(one('sort'))]
  if (id) await env.DB.prepare('UPDATE places SET name=?, tagline=?, description=?, highlights=?, address=?, phone=?, hours=?, maps_url=?, place_id=?, gallery=?, active=?, sort=? WHERE id=?').bind(...vals, id).run()
  else await env.DB.prepare('INSERT INTO places (name, tagline, description, highlights, address, phone, hours, maps_url, place_id, gallery, active, sort, slug) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(...vals, slug + '-' + Date.now().toString(36).slice(-3)).run()
  return ok(c, '/admin/places', 'Saved.')
})

// ---------------- Users ----------------
app.get('/admin/users', async (c) => {
  const env = c.env, user = c.get('user')!
  const { results } = await env.DB.prepare('SELECT id, email, name, role, active FROM users ORDER BY id').all<any>()
  return c.html(
    <AdminPage env={env} user={user} path="/admin/users" title="Staff logins">
      <h1 style="font-size:28px;margin:0">Staff logins</h1>
      <Msgs c={c} />
      <div class="card scroll"><table class="t"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Active</th><th></th></tr></thead>
        <tbody>{results.map((u) => (
          <tr><td>{u.name}</td><td>{u.email}</td><td>{u.role === 'safari' ? 'safari manager' : u.role}</td><td>{u.active ? 'yes' : 'no'}</td>
            <td><form method="post" action={`/admin/users/${u.id}`} class="row" style="gap:6px">
              <input type="password" name="password" placeholder="New password" minlength={10} style="flex:1 1 160px" autocomplete="new-password" />
              <button class="btn sm ghost" name="action" value="password">Set password</button>
              {u.id !== user.id && <button class="btn sm ghost" name="action" value="toggle">{u.active ? 'Disable' : 'Enable'}</button>}
            </form></td></tr>
        ))}</tbody></table></div>
      <form class="card stack" method="post" action="/admin/users">
        <h2 style="font-size:18px;margin:0">Add login</h2>
        <div class="form-grid">
          <label>Name<input name="name" required /></label>
          <label>Email<input type="email" name="email" required /></label>
          <label>Password (min 10 characters)<input type="password" name="password" minlength={10} required autocomplete="new-password" /></label>
          <label>Role<select name="role"><option value="staff">Shop staff (tablet)</option><option value="safari">Safari manager (only safari & tours)</option><option value="admin">Admin (everything)</option></select></label>
        </div>
        <button class="btn dark">Add</button>
      </form>
    </AdminPage>,
  )
})

app.post('/admin/users', async (c) => {
  const f = await c.req.parseBody()
  const email = str(f.email, 160).toLowerCase(), pw = String(f.password || '')
  if (!isEmail(email) || pw.length < 10) return errTo(c, '/admin/users', 'Valid email and a password of at least 10 characters are required.')
  try {
    await c.env.DB.prepare('INSERT INTO users (email, name, role, pass_hash) VALUES (?,?,?,?)').bind(email, str(f.name, 80), ['admin', 'safari'].includes(String(f.role)) ? String(f.role) : 'staff', await hashPassword(pw)).run()
  } catch { return errTo(c, '/admin/users', 'That email already has a login.') }
  return ok(c, '/admin/users', 'Login created.')
})

app.post('/admin/users/:id', async (c) => {
  const f = await c.req.parseBody()
  const id = int(c.req.param('id'))
  if (f.action === 'password') {
    const pw = String(f.password || '')
    if (pw.length < 10) return errTo(c, '/admin/users', 'Password must be at least 10 characters.')
    await c.env.DB.prepare('UPDATE users SET pass_hash=? WHERE id=?').bind(await hashPassword(pw), id).run()
    return ok(c, '/admin/users', 'Password updated.')
  }
  if (f.action === 'toggle' && id !== c.get('user')!.id) await c.env.DB.prepare('UPDATE users SET active = 1 - active WHERE id=?').bind(id).run()
  return ok(c, '/admin/users', 'Updated.')
})

export default app
