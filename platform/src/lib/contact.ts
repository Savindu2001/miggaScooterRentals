import type { Env } from './env'

/** Phone & WhatsApp come from Admin → Prices & settings, so they can be changed without a deploy.
 *  wrangler.toml BUSINESS_PHONE / WHATSAPP are only the fallback. Cached for 60 s per worker. */
let cache: { at: number; phone: string; wa: string } | null = null

export function clearContactCache() { cache = null }

/** "076 179 4522" → "94761794522" (wa.me format). */
export function toWhatsApp(v: string): string {
  const d = String(v || '').replace(/\D/g, '')
  return d.startsWith('0') ? '94' + d.slice(1) : d
}

export async function withContact(env: Env): Promise<Env> {
  if (!cache || Date.now() - cache.at > 60_000) {
    try {
      const { results } = await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('business_phone','whatsapp')").all<{ key: string; value: string }>()
      const m = Object.fromEntries(results.map((r) => [r.key, r.value]))
      const phone = (m.business_phone || '').trim() || env.BUSINESS_PHONE
      cache = { at: Date.now(), phone, wa: toWhatsApp(m.whatsapp || '') || toWhatsApp(phone) || env.WHATSAPP }
    } catch { return env }
  }
  return { ...env, BUSINESS_PHONE: cache.phone, WHATSAPP: cache.wa }
}
