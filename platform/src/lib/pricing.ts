import { toMin } from './util'

export type Vehicle = {
  id: number
  name: string
  plate: string
  description: string
  photo: string
  rate_day: number
  rate_3day: number | null
  rate_week: number | null
  rate_month: number | null
  deposit: number
  owner_name: string | null
  owner_rate_day: number | null
  status: string
}

/** Number of 24h rental days (minimum 1). */
export function rentalDays(start: string, end: string): number {
  const mins = toMin(end) - toMin(start)
  return Math.max(1, Math.ceil(mins / 1440))
}

/**
 * Cheapest combination of day / 3-day / week / month packages covering `days`.
 * Packages may over-cover (e.g. a week is cheaper than 6 single days).
 */
export function bestPrice(v: Pick<Vehicle, 'rate_day' | 'rate_3day' | 'rate_week' | 'rate_month'>, days: number) {
  const packs: { d: number; p: number; label: string }[] = [{ d: 1, p: v.rate_day, label: 'day' }]
  if (v.rate_3day) packs.push({ d: 3, p: v.rate_3day, label: '3-day package' })
  if (v.rate_week) packs.push({ d: 7, p: v.rate_week, label: 'week' })
  if (v.rate_month) packs.push({ d: 30, p: v.rate_month, label: 'month' })
  const best: number[] = new Array(days + 1).fill(Infinity)
  const pick: number[] = new Array(days + 1).fill(-1)
  best[0] = 0
  for (let i = 1; i <= days; i++) {
    for (let k = 0; k < packs.length; k++) {
      const prev = Math.max(0, i - packs[k].d)
      const cost = best[prev] + packs[k].p
      if (cost < best[i]) {
        best[i] = cost
        pick[i] = k
      }
    }
  }
  const counts = new Map<string, number>()
  for (let i = days; i > 0; ) {
    const k = pick[i]
    counts.set(packs[k].label, (counts.get(packs[k].label) || 0) + 1)
    i = Math.max(0, i - packs[k].d)
  }
  const breakdown = [...counts.entries()].map(([l, n]) => `${n} × ${l}`).join(' + ')
  return { total: best[days], breakdown }
}

export type ExtraRow = { id: number; name: string; price: number; per: string; stock: number | null }
export function extraLine(e: ExtraRow, days: number, pax: number) {
  const qty = e.per === 'day' ? days : e.per === 'person' ? pax : 1
  return { extra_id: e.id, name: e.name, qty, unit_price: e.price, total: e.price * qty }
}

/** Rules that make availability strict. Load once per request with availabilityRules(). */
export type AvailRules = { now: string; buffer: number; hold: number }

export async function availabilityRules(db: D1Database, now: string): Promise<AvailRules> {
  const { results } = await db.prepare("SELECT key, value FROM settings WHERE key IN ('turnaround_min','hold_minutes')").all<{ key: string; value: string }>()
  const s = Object.fromEntries(results.map((r) => [r.key, r.value]))
  const n = (v: string | undefined, d: number) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Math.max(0, Math.round(Number(v))) : d)
  return { now, buffer: n(s.turnaround_min, 60), hold: n(s.hold_minutes, 60) }
}

/**
 * SQL that is TRUE when a scooter is NOT available for [start, end).
 * Blocks: confirmed and active rentals (+ turnaround buffer on both sides), active rentals that are overdue
 * (blocked until they come back), unfinished online bookings for `hold` minutes, and admin-blocked periods.
 * Parameters are numbered from `o + 1`: vehicle, start, end, ignore booking id, now, buffer, hold.
 */
export function conflictSql(o: number) {
  const p = (i: number) => `?${o + i}`
  return `(EXISTS (SELECT 1 FROM bookings x WHERE x.kind = 'scooter' AND x.vehicle_id = ${p(1)} AND x.id != ${p(4)}
      AND (x.status IN ('confirmed','active') OR (x.status = 'pending' AND x.created_at > datetime('now', '-' || ${p(7)} || ' minutes')))
      AND strftime('%Y-%m-%d %H:%M', x.start_at, '-' || ${p(6)} || ' minutes') < ${p(3)}
      AND strftime('%Y-%m-%d %H:%M', CASE WHEN x.status = 'active' AND x.end_at < ${p(5)} THEN ${p(5)} ELSE x.end_at END, '+' || ${p(6)} || ' minutes') > ${p(2)})
    OR EXISTS (SELECT 1 FROM vehicle_blocks k WHERE k.vehicle_id = ${p(1)} AND k.start_at < ${p(3)} AND k.end_at > ${p(2)})
    OR NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.id = ${p(1)} AND v.status = 'active'))`
}
export const conflictParams = (vehicleId: number, start: string, end: string, r: AvailRules, ignoreBookingId = 0) =>
  [vehicleId, start, end, ignoreBookingId, r.now, r.buffer, r.hold]

export async function vehicleIsFree(db: D1Database, vehicleId: number, start: string, end: string, r: AvailRules, ignoreBookingId = 0) {
  const row = await db.prepare(`SELECT ${conflictSql(0)} AS busy`).bind(...conflictParams(vehicleId, start, end, r, ignoreBookingId)).first<{ busy: number }>()
  return !row?.busy
}

/** Statuses that hold limited-stock extras. */
export const holdSql = (alias: string, holdMin: number) =>
  `(${alias}.status IN ('confirmed','active') OR (${alias}.status = 'pending' AND ${alias}.created_at > datetime('now','-${Math.max(0, Math.round(holdMin))} minutes')))`

/** When the scooter is next free if it is busy right now (null = free now). */
export async function nextFree(db: D1Database, vehicleId: number, r: AvailRules): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT MAX(CASE WHEN status = 'active' AND end_at < ?2 THEN ?2 ELSE end_at END) AS until FROM bookings
       WHERE kind = 'scooter' AND vehicle_id = ?1 AND ${holdSql('bookings', r.hold)} AND start_at <= ?2 AND (end_at > ?2 OR status = 'active')`,
    )
    .bind(vehicleId, r.now)
    .first<{ until: string | null }>()
  return row?.until ?? null
}

// ---------------- seasonal prices ----------------
export type Season = { name: string; start_md: string; end_md: string; pct: number }

/** Percent change for one date ('YYYY-MM-DD') from the active yearly seasons (first match wins). */
export function seasonFor(date: string, seasons: Season[]): Season | null {
  const md = date.slice(5, 10)
  for (const s of seasons) {
    const inside = s.start_md <= s.end_md ? md >= s.start_md && md <= s.end_md : md >= s.start_md || md <= s.end_md
    if (inside) return s
  }
  return null
}

/** Scooter price for a rental: cheapest package, then adjusted day by day for seasons, rounded to LKR 100. */
export function quoteScooter(v: Pick<Vehicle, 'rate_day' | 'rate_3day' | 'rate_week' | 'rate_month'>, start: string, end: string, seasons: Season[]) {
  const days = rentalDays(start, end)
  const base = bestPrice(v, days)
  let sum = 0
  const names = new Set<string>()
  for (let i = 0; i < days; i++) {
    const d = new Date((toMin(start) + i * 1440) * 60000).toISOString().slice(0, 10)
    const s = seasonFor(d, seasons)
    if (s && s.pct) { sum += s.pct; names.add(`${s.name} ${s.pct > 0 ? '+' : ''}${s.pct}%`) }
  }
  const avgPct = sum / days
  const total = avgPct ? Math.round((base.total * (1 + avgPct / 100)) / 100) * 100 : base.total
  return { days, total, base: base.total, breakdown: base.breakdown, season: [...names].join(', '), seasonAdj: total - base.total }
}

export async function activeSeasons(db: D1Database): Promise<Season[]> {
  return (await db.prepare('SELECT name, start_md, end_md, pct FROM seasons WHERE active = 1 ORDER BY id').all<Season>()).results
}
