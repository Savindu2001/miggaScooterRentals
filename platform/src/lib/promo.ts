export type PromoResult = { code: string; discount: number; label: string } | { error: string }

/** Validate a promo code for a booking subtotal. Does not count the use; call usePromo() after the booking is saved. */
export async function checkPromo(db: D1Database, raw: string, kind: 'scooter' | 'experience', date: string, subtotal: number): Promise<PromoResult | null> {
  const code = raw.trim().toUpperCase().replace(/\s+/g, '')
  if (!code) return null
  const p = await db.prepare('SELECT * FROM promo_codes WHERE code = ? AND active = 1').bind(code).first<any>()
  if (!p) return { error: 'That promo code is not valid.' }
  if (p.applies_to !== 'all' && p.applies_to !== kind) return { error: 'That promo code is not valid for this booking.' }
  if ((p.valid_from && date < p.valid_from) || (p.valid_to && date > p.valid_to)) return { error: 'That promo code is not valid for these dates.' }
  if (p.max_uses != null && p.used >= p.max_uses) return { error: 'That promo code has been fully used.' }
  const discount = Math.min(subtotal, Math.round((subtotal * (p.pct || 0)) / 100) + (p.amount || 0))
  return { code, discount, label: `Promo ${code}${p.pct ? ` −${p.pct}%` : ''}` }
}

export const usePromo = (db: D1Database, code: string) => db.prepare('UPDATE promo_codes SET used = used + 1 WHERE code = ?').bind(code).run()

/** Returning guests (same email or passport with a completed booking) get the repeat discount. */
export async function isReturningGuest(db: D1Database, email: string, passport: string) {
  const r = await db.prepare("SELECT 1 AS y FROM bookings WHERE status = 'completed' AND (email = ?1 OR (?2 != '' AND passport_no = ?2)) LIMIT 1").bind(email, passport).first()
  return !!r
}
