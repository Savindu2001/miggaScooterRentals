import type { Env } from './env'

/** Google Places API (New). Needs the GOOGLE_PLACES_API_KEY secret; without it everything here returns empty.
 *  Reviews refresh every 3 hours (one shared cache for all visitors), which keeps 3 listings inside
 *  Google's free monthly allowance. Admin → Reviews → "Refresh now" fetches immediately. */
export type GReview = { author: string; authorUrl: string; photo: string; rating: number; text: string; when: string; time: string; place: string }
export type GPlace = { id: string; name: string; rating: number; count: number; url: string; reviews: GReview[]; photos: { name: string; credit: string; creditUrl: string }[] }

const TTL = 3 * 3600, PHOTO_TTL = 24 * 3600

async function cacheGet(env: Env, key: string): Promise<any | null> {
  const r = await env.DB.prepare('SELECT value FROM api_cache WHERE key = ? AND expires_at > ?').bind(key, Date.now()).first<{ value: string }>().catch(() => null)
  return r ? JSON.parse(r.value) : null
}
async function cachePut(env: Env, key: string, value: unknown, ttl: number) {
  await env.DB.prepare('INSERT INTO api_cache (key, value, expires_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at')
    .bind(key, JSON.stringify(value), Date.now() + ttl * 1000).run().catch(() => {})
}
export async function clearGoogleCache(env: Env) { await env.DB.prepare('DELETE FROM api_cache').run() }

export function googleOn(env: Env) { return !!env.GOOGLE_PLACES_API_KEY }

export async function getPlace(env: Env, id: string, withPhotos = false): Promise<GPlace | null> {
  if (!googleOn(env) || !/^[\w-]{10,}$/.test(id)) return null
  const fields = ['displayName', 'rating', 'userRatingCount', 'reviews', 'googleMapsUri', ...(withPhotos ? ['photos'] : [])].join(',')
  const key = `place:${id}:${fields}`
  let data: any = await cacheGet(env, key)
  if (!data) {
    try {
      const r = await fetch(`https://places.googleapis.com/v1/places/${id}?languageCode=en`, {
        headers: { 'X-Goog-Api-Key': env.GOOGLE_PLACES_API_KEY!, 'X-Goog-FieldMask': fields },
      })
      if (!r.ok) { console.log('Places API', r.status, (await r.text()).slice(0, 300)); return null }
      data = await r.json()
      await cachePut(env, key, data, TTL)
    } catch (e) { console.log('Places API error', e); return null }
  }
  const name = data.displayName?.text || ''
  return {
    id, name, rating: data.rating || 0, count: data.userRatingCount || 0, url: data.googleMapsUri || `https://www.google.com/maps/place/?q=place_id:${id}`,
    reviews: (data.reviews || []).filter((x: any) => (x.text?.text || x.originalText?.text)).map((x: any) => ({
      author: x.authorAttribution?.displayName || 'Google user', authorUrl: x.authorAttribution?.uri || '', photo: x.authorAttribution?.photoUri || '',
      rating: x.rating || 5, text: x.text?.text || x.originalText?.text || '', when: x.relativePublishTimeDescription || '', time: x.publishTime || '', place: name,
    })),
    photos: (data.photos || []).slice(0, 8).map((p: any) => ({ name: p.name, credit: p.authorAttributions?.[0]?.displayName || '', creditUrl: p.authorAttributions?.[0]?.uri || '' })),
  }
}

/** Live photo URL for a Places photo (resolved server-side so the API key never reaches the browser). */
export async function photoUrl(env: Env, name: string, width = 1200): Promise<string | null> {
  if (!googleOn(env) || !/^places\/[\w-]+\/photos\/[\w-]+$/.test(name)) return null
  const key = `photo:${name}:${width}`
  const hit = await cacheGet(env, key)
  if (hit) return hit.u
  const r = await fetch(`https://places.googleapis.com/v1/${name}/media?maxWidthPx=${width}&skipHttpRedirect=true`, { headers: { 'X-Goog-Api-Key': env.GOOGLE_PLACES_API_KEY! } }).catch(() => null)
  if (!r || !r.ok) return null
  const u = ((await r.json()) as any).photoUri as string
  if (u) await cachePut(env, key, { u }, PHOTO_TTL)
  return u || null
}

export function placeLink(id: string) { return `https://www.google.com/maps/place/?q=place_id:${id}` }
export function writeReviewLink(id: string) { return `https://search.google.com/local/writereview?placeid=${id}` }
