import type { Env } from '../lib/env'
import { getPlace, placeLink, type GPlace } from '../lib/google'
import { Carousel, parseGallery, type Slide } from './carousel'
import { waLink } from '../lib/util'

export type Place = { id: number; slug: string; name: string; category: string; tagline: string; description: string; highlights: string; address: string; phone: string; hours: string; maps_url: string; place_id: string; gallery: string; active: number; sort: number }

// Shown only until you add your own photos or a Google API key (clearly captioned as typical dishes).
const FALLBACK: Slide[] = [
  { src: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/79/Sri_Lankan_rice_and_curry.jpg/1280px-Sri_Lankan_rice_and_curry.jpg', credit: 'Typical Sri Lankan rice and curry · Photo: Kent Wang, CC BY 4.0', link: 'https://commons.wikimedia.org/wiki/File:Sri_Lankan_rice_and_curry.jpg' },
  { src: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/15/Kottu_Roti.jpg/1280px-Kottu_Roti.jpg', credit: 'Typical kottu roti · Photo: Chamal N, CC BY-SA 3.0', link: 'https://commons.wikimedia.org/wiki/File:Kottu_Roti.jpg' },
  { src: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/55/Sri_lankan_chicken_curry.jpg/1280px-Sri_lankan_chicken_curry.jpg', credit: 'Typical chicken curry · Photo: Swarnamala Priyadarshani, CC BY-SA 4.0', link: 'https://commons.wikimedia.org/wiki/File:Sri_lankan_chicken_curry.jpg' },
]

export async function placeData(env: Env, p: Place): Promise<{ slides: Slide[]; g: GPlace | null }> {
  const g = p.place_id ? await getPlace(env, p.place_id, true) : null
  const own = parseGallery(p.gallery)
  const gp: Slide[] = (g?.photos || []).map((x) => ({ src: `/gphoto?n=${encodeURIComponent(x.name)}&w=1200`, credit: x.credit ? `Photo: ${x.credit} · Google` : 'Photo: Google', link: x.creditUrl || undefined }))
  const slides = [...own, ...gp]
  return { slides: slides.length ? slides : FALLBACK, g }
}

export function PlaceFeature(p: { env: Env; place: Place; slides: Slide[]; g: GPlace | null; detail?: boolean }) {
  const x = p.place, g = p.g
  const maps = x.maps_url || (x.place_id ? placeLink(x.place_id) : '')
  return (
    <div class="eat">
      <div class="eat-media"><Carousel slides={p.slides} alt={x.name} interval={4200} /></div>
      <div class="eat-copy stack">
        {x.tagline && <span class="eat-tag">{x.tagline}</span>}
        <h2 style="margin:0">{x.name}</h2>
        {g && g.count > 0 && <a class="eat-rating" href={g.url} target="_blank" rel="noopener"><b>★ {g.rating.toFixed(1)}</b> · {g.count} Google reviews</a>}
        <p style="margin:0">{x.description}</p>
        {x.highlights && <ul class="chips">{x.highlights.split('\n').filter(Boolean).map((h) => <li>{h}</li>)}</ul>}
        <dl class="eat-info small">
          {x.hours && <><dt>Open</dt><dd>{x.hours}</dd></>}
          {x.address && <><dt>Where</dt><dd>{x.address}</dd></>}
        </dl>
        <div class="row">
          {maps && <a class="btn dark" href={maps} target="_blank" rel="noopener">Directions</a>}
          {x.phone && <a class="btn ghost" href={waLink(x.phone.replace(/\D/g, '').replace(/^0/, '94'), `Hi ${x.name}, I'd like to reserve a table`)}>WhatsApp to reserve</a>}
          {!p.detail && <a class="btn ghost" href={`/eat/${x.slug}`}>Photos & menu</a>}
        </div>
      </div>
    </div>
  )
}
