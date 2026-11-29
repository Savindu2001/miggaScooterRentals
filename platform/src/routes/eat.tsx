import { Hono } from 'hono'
import type { AppEnv } from '../lib/env'
import { Page } from '../views/layout'
import { photoUrl } from '../lib/google'
import { PlaceFeature, placeData, type Place } from '../views/placeCard'
import { ReviewsStrip, loadReviews, placeIds } from '../views/reviews'

const app = new Hono<AppEnv>()

/** Google place photo → short-lived image URL (key stays on the server). Only for our own places. */
app.get('/gphoto', async (c) => {
  const n = c.req.query('n') || ''
  const id = n.split('/')[1] || ''
  const ok = (await placeIds(c.env)).includes(id) || !!(await c.env.DB.prepare('SELECT 1 FROM places WHERE place_id = ? AND active = 1').bind(id).first())
  if (!ok) return c.notFound()
  const u = await photoUrl(c.env, n, Math.min(1600, Number(c.req.query('w')) || 1200))
  if (!u) return c.notFound()
  return c.redirect(u, 302)
})

app.get('/eat/:slug', async (c) => {
  const env = c.env
  const place = await env.DB.prepare('SELECT * FROM places WHERE slug = ? AND active = 1').bind(c.req.param('slug')).first<Place>()
  if (!place) return c.notFound()
  const { slides, g } = await placeData(env, place)
  const reviews = place.place_id ? await loadReviews(env, 'all', [place.place_id]) : null
  const jsonld = {
    '@context': 'https://schema.org', '@type': 'Restaurant', name: place.name, description: place.description, servesCuisine: 'Sri Lankan',
    address: { '@type': 'PostalAddress', streetAddress: place.address, addressLocality: 'Sigiriya', addressCountry: 'LK' }, telephone: place.phone ? '+94' + place.phone.replace(/\D/g, '').replace(/^0/, '') : undefined,
    openingHours: 'Mo-Su 09:00-22:00', hasMap: place.maps_url, url: `${env.SITE_URL}/eat/${place.slug}`, acceptsReservations: true,
    aggregateRating: g && g.count ? { '@type': 'AggregateRating', ratingValue: g.rating, reviewCount: g.count } : undefined,
  }
  return c.html(
    <Page env={env} nav="tours" path={`/eat/${place.slug}`} title={`${place.name} · ${place.tagline || 'Where to eat in Sigiriya'}`} description={place.description.slice(0, 155)} jsonld={jsonld}>
      <section class="block" style="padding-top:18px"><div class="wrap"><PlaceFeature env={env} place={place} slides={slides} g={g} detail /></div></section>
      {place.place_id && <section class="block" style="padding-top:0"><div class="wrap">
        <iframe class="map" title={`Map to ${place.name}`} loading="lazy" referrerpolicy="no-referrer-when-downgrade" src={`https://www.google.com/maps?q=${encodeURIComponent(place.name + ', Sigiriya')}&output=embed`}></iframe>
      </div></section>}
      {reviews && reviews.reviews.length > 0 && <ReviewsStrip env={env} data={reviews} title={`What guests say about ${place.name}`} />}
    </Page>,
  )
})

export default app
