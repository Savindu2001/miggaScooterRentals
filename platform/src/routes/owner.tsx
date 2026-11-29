import { Hono } from 'hono'
import type { AppEnv } from '../lib/env'
import { GuestPage } from '../views/layout'
import { fmtDT, lkr, nowLocal, todayLocal } from '../lib/util'
import { rentalDays } from '../lib/pricing'

/** Private page for partner bike owners: their scooters, rentals, earnings and payouts. */
const app = new Hono<AppEnv>()

app.get('/o/:token', async (c) => {
  const env = c.env
  const token = c.req.param('token')
  if (token.length < 16) return c.notFound()
  const { results: vs } = await env.DB.prepare('SELECT id, name, plate, owner_name, owner_rate_day, status, odometer FROM vehicles WHERE owner_token = ?').bind(token).all<any>()
  if (!vs.length) return c.notFound()
  const ids = vs.map((v) => v.id)
  const ph = ids.map(() => '?').join(',')
  const { results: rentals } = await env.DB.prepare(
    `SELECT b.vehicle_id, b.start_at, b.end_at, b.status FROM bookings b WHERE b.kind='scooter' AND b.vehicle_id IN (${ph}) AND b.status IN ('confirmed','active','completed') ORDER BY b.start_at DESC LIMIT 200`,
  ).bind(...ids).all<any>()
  const { results: payouts } = await env.DB.prepare(`SELECT spent_on, amount, note FROM expenses WHERE category = 'Partner owner payout' AND vehicle_id IN (${ph}) ORDER BY spent_on DESC`).bind(...ids).all<any>()
  const rate = (vid: number) => vs.find((v) => v.id === vid)?.owner_rate_day || 0
  const earned = rentals.filter((r) => r.status !== 'confirmed').map((r) => ({ ...r, days: rentalDays(r.start_at, r.end_at), amount: rentalDays(r.start_at, r.end_at) * rate(r.vehicle_id) }))
  const byMonth = new Map<string, { days: number; amount: number }>()
  for (const r of earned) { const m = r.start_at.slice(0, 7); const x = byMonth.get(m) || { days: 0, amount: 0 }; x.days += r.days; x.amount += r.amount; byMonth.set(m, x) }
  const totalEarned = earned.reduce((a, r) => a + r.amount, 0)
  const totalPaid = payouts.reduce((a, p) => a + p.amount, 0)
  const now = nowLocal(env)
  const upcoming = rentals.filter((r) => r.status === 'confirmed' && r.start_at >= todayLocal(env))
  return c.html(
    <GuestPage env={env} title="Owner page">
      <h1 style="font-size:26px">Hi {vs[0].owner_name}</h1>
      <p class="muted">Your scooters rented through Migga. Updated live.</p>
      <div class="tiles">
        <div class="stat">Earned so far<b>{lkr(totalEarned)}</b></div>
        <div class="stat">Paid to you<b>{lkr(totalPaid)}</b></div>
        <div class="stat" style={totalEarned - totalPaid > 0 ? 'background:var(--warm)' : ''}>Still to receive<b>{lkr(Math.max(0, totalEarned - totalPaid))}</b></div>
      </div>
      <h2 class="mt" style="font-size:20px">Your scooters</h2>
      <div class="stack">{vs.map((v) => {
        const out = rentals.find((r) => r.vehicle_id === v.id && r.status === 'active')
        return <div class="card flat row between"><span><b>{v.name}</b> · {v.plate}<br /><span class="small muted">{lkr(v.owner_rate_day)} per rental day · {(v.odometer || 0).toLocaleString('en-US')} km</span></span>
          <span class={`badge ${out ? 'warn' : 'ok'}`}>{out ? `Rented until ${fmtDT(out.end_at < now ? now : out.end_at)}` : v.status === 'active' ? 'At the shop' : v.status}</span></div>
      })}</div>
      {upcoming.length > 0 && <><h2 class="mt" style="font-size:20px">Coming rentals</h2>
        <div class="card scroll"><table class="t"><tbody>{upcoming.map((r) => <tr><td>{vs.find((v) => v.id === r.vehicle_id)?.name}</td><td>{fmtDT(r.start_at)} → {fmtDT(r.end_at)}</td></tr>)}</tbody></table></div></>}
      <h2 class="mt" style="font-size:20px">Earnings by month</h2>
      <div class="card scroll"><table class="t">
        <thead><tr><th>Month</th><th>Rental days</th><th>You earn</th></tr></thead>
        <tbody>{[...byMonth.entries()].map(([m, x]) => <tr><td>{m}</td><td>{x.days}</td><td>{lkr(x.amount)}</td></tr>)}{!byMonth.size && <tr><td colspan={3} class="muted">No rentals yet.</td></tr>}</tbody>
      </table></div>
      {payouts.length > 0 && <><h2 class="mt" style="font-size:20px">Payments to you</h2>
        <div class="card scroll"><table class="t"><tbody>{payouts.map((p) => <tr><td>{p.spent_on}</td><td>{p.note}</td><td>{lkr(p.amount)}</td></tr>)}</tbody></table></div></>}
      <p class="tiny muted mt">Questions about your payments? Contact Migga on WhatsApp {env.BUSINESS_PHONE}.</p>
    </GuestPage>,
  )
})

export default app
