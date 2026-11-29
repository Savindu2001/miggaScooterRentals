import type { Env } from './env'
import { randomToken } from './util'

const MAX_BYTES = 10 * 1024 * 1024
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'])
const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif', 'application/pdf': 'pdf',
}

/** Store an uploaded File in the private R2 bucket. Returns the key, or null when the input is empty. Throws on invalid files. */
export async function putUpload(bucket: R2Bucket, folder: string, file: unknown): Promise<{ key: string; type: string } | null> {
  if (!file || typeof file === 'string' || !(file as File).size) return null
  const f = file as File
  const type = (f.type || '').toLowerCase()
  if (!ALLOWED.has(type)) throw new Error('Please upload a photo (JPG, PNG, WEBP, HEIC) or a PDF.')
  if (f.size > MAX_BYTES) throw new Error('Each file must be under 10 MB.')
  const key = `${folder}/${Date.now()}-${randomToken(9)}.${EXT[type]}`
  await bucket.put(key, f.stream(), { httpMetadata: { contentType: type } })
  return { key, type }
}

/** Store a PNG signature sent as a data URL from the signature pad. */
export async function putSignature(bucket: R2Bucket, folder: string, dataUrl: string): Promise<string> {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
  if (!m) throw new Error('Please sign in the box before continuing.')
  const bytes = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))
  if (bytes.length < 800) throw new Error('Please sign in the box before continuing.')
  if (bytes.length > 600_000) throw new Error('Signature image too large.')
  const key = `${folder}/signature-${Date.now()}-${randomToken(6)}.png`
  await bucket.put(key, bytes, { httpMetadata: { contentType: 'image/png' } })
  return key
}

/** Free up R2: delete guest ID documents and inspection photos `days` after the rental ended.
 *  Kept: signed agreement + signature (small legal record), payment slips, expense receipts, bookings marked "keep files". */
export async function cleanFiles(env: Env, days: number) {
  const cutoff = `-${days} days`
  const due = `b.keep_files = 0 AND b.status IN ('completed','cancelled') AND COALESCE(b.actual_return_at, b.end_at, b.start_at) < datetime('now', '+330 minutes', ?)`
  let deleted = 0
  for (let round = 0; round < 10; round++) {
    const docs = (await env.DB.prepare(`SELECT d.id, d.r2_key, 'doc' AS t FROM documents d JOIN bookings b ON b.id = d.booking_id WHERE ${due} AND d.type IN ('passport','licence','idp','permit','other') LIMIT 400`).bind(cutoff).all<any>()).results
    const pics = (await env.DB.prepare(`SELECT p.id, p.r2_key, 'pic' AS t FROM inspection_photos p JOIN inspections i ON i.id = p.inspection_id JOIN bookings b ON b.id = i.booking_id WHERE ${due} LIMIT 400`).bind(cutoff).all<any>()).results
    const all = [...docs, ...pics]
    if (!all.length) break
    await env.BUCKET.delete(all.map((x) => x.r2_key))
    await env.DB.batch([
      ...docs.map((x) => env.DB.prepare('DELETE FROM documents WHERE id = ?').bind(x.id)),
      ...pics.map((x) => env.DB.prepare('DELETE FROM inspection_photos WHERE id = ?').bind(x.id)),
    ])
    deleted += all.length
  }
  if (deleted) await env.DB.prepare(`UPDATE bookings AS b SET files_deleted_at = datetime('now', '+330 minutes') WHERE ${due} AND files_deleted_at IS NULL`).bind(cutoff).run()
  return deleted
}

