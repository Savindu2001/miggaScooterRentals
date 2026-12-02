import type { Env } from '../lib/env'
import { getPlace, googleOn, placeLink, writeReviewLink, type GPlace } from '../lib/google'
import { getSettings } from '../lib/util'

export type ShownReview = { author: string; authorUrl?: string; photo?: string; rating: number; text: string; when: string; source: string; place?: string }

export async function placeIds(env: Env): Promise<string[]> {
  const s = await getSettings(env.DB)
  return String(s.google_place_ids || '').split(/[\s,]+/).filter((x) => /^[\w-]{10,}$/.test(x))
}

/** Google reviews (live, cached) + reviews added in the admin. */
export async function loadReviews(env: Env, business: 'scooter' | 'safari' | 'tours' | 'all' = 'all', ids?: string[]) {
  const s = await getSettings(env.DB)
  const safariId = String(s.safari_place_id || '').trim()
  const isSafari = business === 'safari'
  const fallback = isSafari
    ? { rating: Number(s.safari_rating) || 0, count: Number(s.safari_review_count) || 0 }
    : { rating: Number(s.google_rating) || 0, count: Number(s.google_review_count) || 0 }
  if (!ids) {
    const all = await placeIds(env)
    // Safari pages show only the safari listing; scooter pages leave it out.
    ids = isSafari ? (safariId ? [safariId] : []) : business === 'scooter' ? all.filter((x) => x !== safariId) : all
  }
  const readLink = isSafari && /^https:\/\//.test(String(s.safari_review_link || '')) ? String(s.safari_review_link) : ''
  const places = (await Promise.all(ids.map((id) => getPlace(env, id)))).filter(Boolean) as GPlace[]
  const g: ShownReview[] = places.flatMap((p) => p.reviews.map((r) => ({ ...r, source: 'Google' })))
    .sort((a: any, b: any) => String(b.time).localeCompare(String(a.time)))
  const { results } = await env.DB.prepare(
    `SELECT author, rating, text, review_date, source, link FROM reviews WHERE active = 1 ${business === 'all' ? '' : "AND business IN (?1, 'all')"} ORDER BY sort, id DESC LIMIT 40`,
  ).bind(...(business === 'all' ? [] : [business])).all<any>()
  const seen = new Set(g.map((r) => r.author.toLowerCase() + r.text.slice(0, 30)))
  const own: ShownReview[] = results.filter((r) => !seen.has(String(r.author).toLowerCase() + String(r.text).slice(0, 30)))
    .map((r) => ({ author: r.author, authorUrl: r.link, rating: r.rating, text: r.text, when: r.review_date, source: r.source }))
  return { ids, places, reviews: [...g, ...own], fallback, readLink }
}

const Stars = (p: { n: number }) => <span class="stars" aria-label={`${p.n} out of 5 stars`}>{'★★★★★'.slice(0, Math.round(p.n))}<span class="off">{'★★★★★'.slice(Math.round(p.n))}</span></span>

function Card(p: { r: ShownReview }) {
  const r = p.r
  return (
    <figure class="rv">
      <div class="rv-head">
        {r.photo ? <img src={r.photo} alt="" width="40" height="40" loading="lazy" referrerpolicy="no-referrer" /> : <span class="rv-av">{r.author.slice(0, 1).toUpperCase()}</span>}
        <span class="rv-who">{r.authorUrl ? <a href={r.authorUrl} target="_blank" rel="noopener nofollow">{r.author}</a> : <b>{r.author}</b>}<span class="tiny muted">{r.when}{r.place ? ` · ${r.place}` : ''}</span></span>
        <span class={`rv-src ${r.source === 'Google' ? 'g' : ''}`}>{r.source === 'Google' ? 'G' : r.source.slice(0, 2)}</span>
      </div>
      <Stars n={r.rating} />
      <blockquote>{r.text}</blockquote>
    </figure>
  )
}

/** Auto-scrolling reviews wall. Two rows moving in opposite directions on larger screens. */
export function ReviewsStrip(p: { env: Env; data: Awaited<ReturnType<typeof loadReviews>>; title?: string }) {
  const { places, reviews, ids } = p.data
  if (!reviews.length && !ids.length) return null
  const half = Math.ceil(reviews.length / 2)
  // Few reviews: repeat them so the scrolling row always fills wide screens.
  const filled = reviews.length && reviews.length < 6 ? Array.from({ length: Math.ceil(6 / reviews.length) }, () => reviews).flat() : reviews
  const rows = reviews.length >= 8 ? [reviews.slice(0, half), reviews.slice(half)] : [filled]
  const live = places.reduce((a, x) => a + x.count, 0)
  const total = live || p.data.fallback?.count || 0
  const avg = live ? places.reduce((a, x) => a + x.rating * x.count, 0) / live : p.data.fallback?.rating || 0
  return (
    <section class="block reviews">
      <div class="wrap">
        <div class="row between" style="align-items:flex-end;gap:14px">
          <div><div class="eyebrow">Guest reviews</div><h2 style="margin:4px 0 0">{p.title || 'What our guests say'}</h2></div>
          {total > 0 && avg > 0 && <div class="rv-score"><b>{avg.toFixed(1)}</b><span><Stars n={avg} /><br /><span class="small muted">{total} reviews on Google</span></span></div>}
        </div>
        {places.length > 0 && <div class="rv-places">{places.map((x) => <a href={x.url} target="_blank" rel="noopener">{x.name} <b>★ {x.rating.toFixed(1)}</b> <span class="muted">({x.count})</span></a>)}</div>}
      </div>
      {reviews.length > 0 && (
        <div class="rv-wall" aria-label="Guest reviews">
          {rows.map((row, i) => (
            <div class={`rv-row ${i ? 'rev' : ''}`} style={`--dur:${Math.max(30, row.length * 9)}s`}>
              <div class="rv-track">{row.map((r) => <Card r={r} />)}</div>
              <div class="rv-track" aria-hidden="true">{row.map((r) => <Card r={r} />)}</div>
            </div>
          ))}
        </div>
      )}
      <div class="wrap row" style="justify-content:center;gap:10px;margin-top:18px">
        {ids[0] && <a class="btn ghost sm" href={p.data.readLink || places[0]?.url || placeLink(ids[0])} target="_blank" rel="noopener">Read all reviews on Google</a>}
        {ids[0] && <a class="btn sm" href={writeReviewLink(ids[0])} target="_blank" rel="noopener">Write a review</a>}
      </div>
      {googleOn(p.env) && places.length > 0 && <p class="tiny muted" style="text-align:center;margin:8px 0 0">Reviews from Google</p>}
    </section>
  )
}
