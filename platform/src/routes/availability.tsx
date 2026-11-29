import { Hono } from 'hono'
import type { AppEnv } from '../lib/env'
import { Page } from '../views/layout'
import { addDays, fmtDT, lkr, nowLocal, todayLocal } from '../lib/util'
import { availabilityRules } from '../lib/pricing'

/** Public, shareable scooter availability for the next 14 days. No guest details. */
const app = new Hono<AppEnv>()

app.get('/availability', async (c) => {
  const env = c.env
  const today = todayLocal(env), now = nowLocal(env)
  const DAYS = 30
  const days = Array.from({ length: DAYS }, (_, i) => addDays(today, i))
  const to = addDays(today, DAYS)
  const rules = await availabilityRules(env.DB, now)
  const { results: vs } = await env.DB.prepare("SELECT id, name, photo, rate_day FROM vehicles WHERE status = 'active' ORDER BY sort, id").all<any>()
  const { results: bs } = await env.DB.prepare(
    `SELECT vehicle_id, start_at, CASE WHEN status='active' AND end_at < ?3 THEN ?3 ELSE end_at END AS end_at FROM bookings WHERE kind='scooter'
     AND (status IN ('confirmed','active') OR (status='pending' AND created_at > datetime('now','-' || ?4 || ' minutes')))
     AND start_at < ?2 AND (CASE WHEN status='active' AND end_at < ?3 THEN ?3 ELSE end_at END) >= ?1`,
  ).bind(today, to, now, rules.hold).all<any>()
  const { results: blocks } = await env.DB.prepare('SELECT vehicle_id, start_at, end_at FROM vehicle_blocks WHERE end_at > ?1 AND start_at < ?2').bind(today + ' 00:00', to).all<any>()
  const busy = [...bs, ...blocks]
  // free = nothing that day · part = busy part of the day · full = busy the whole day
  const state = (vid: number, d: string): 'free' | 'part' | 'full' => {
    const ds = d + ' 00:00', de = addDays(d, 1) + ' 00:00'
    const hits = busy.filter((b) => b.vehicle_id === vid && b.start_at < de && b.end_at > ds)
    if (!hits.length) return 'free'
    return hits.some((b) => b.start_at <= ds && b.end_at >= de) ? 'full' : 'part'
  }
  const freeToday = vs.filter((v) => state(v.id, today) === 'free').length
  const wd = (d: string) => fmtDT(d + ' 12:00').split(' ')
  // Today: start a couple of hours from now so the booking page doesn't reject it.
  const startOf = (d: string) => d !== today ? `${d} 09:00` : `${d} ${String(Math.min(19, Math.max(9, Number(now.slice(11, 13)) + 2))).padStart(2, '0')}:00`
  return c.html(
    <Page env={env} title="Scooter availability in Sigiriya · Migga" description="See which Migga scooters are free in Sigiriya for the next 30 days, pick your dates and book online in minutes." path="/availability">
      <section class="wrap" style="padding-top:18px;padding-bottom:30px">
        <h1 style="font-size:28px;margin:0 0 6px">Free scooters</h1>
        <p class="muted" style="margin:0 0 14px">Live for the next 30 days. Tap your pickup day, then your return day.</p>
        <div class="card flat row between" style="margin-bottom:14px">
          <span><b style="font-size:22px">{freeToday} of {vs.length}</b><br /><span class="small muted">scooters free today</span></span>
          <a class="btn dark" href="/book/scooter">Choose dates</a>
        </div>
        <div class="avl-key small muted"><span><i class="free"></i>Free</span><span><i class="part"></i>Part of the day</span><span><i class="full"></i>Booked</span></div>
        <div class="stack">{vs.map((v) => (
          <div class="card avl" data-avl={String(v.id)} data-name={v.name} data-time={startOf(addDays(today, 1)).slice(11)}>
            <div class="row" style="gap:10px">{v.photo && <img src={v.photo} alt="" width="52" height="52" loading="lazy" style="border-radius:10px;object-fit:cover;width:52px;height:52px;flex:none" />}<span><b>{v.name}</b><br /><span class="small muted">from {lkr(v.rate_day)} / day</span></span></div>
            <div class="avl-strip" role="group" aria-label={`${v.name} availability`}>{days.map((d, i) => {
              const s = state(v.id, d), [w, n] = wd(d)
              const showMonth = i === 0 || d.slice(8) === '01'
              return <button type="button" class={`avl-d ${s}`} data-d={d} data-s={s} disabled={s === 'full'} aria-label={`${d} ${s === 'free' ? 'free' : s === 'part' ? 'partly free' : 'booked'}`}>
                {showMonth && <em>{fmtDT(d + ' 12:00').split(' ')[2]}</em>}<span>{w.replace(',', '')}</span><b>{n}</b></button>
            })}</div>
          </div>
        ))}</div>
        <p class="small muted mt">Orange days are free for part of the day: pick your times on the booking page. Questions? <a href={`https://wa.me/${env.WHATSAPP}`}>WhatsApp us</a>.</p>
        <div class="avl-bar" hidden><span class="avl-sum"></span><a class="btn" href="#">Book</a><button type="button" class="avl-clear" aria-label="Clear">×</button></div>
        <script src="/js/avail.js?v=1" defer></script>
      </section>
    </Page>,
  )
})

export default app
