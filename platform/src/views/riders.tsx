/** Happy riders: two rows of photos drifting in opposite directions, tilted "polaroid" cards. */
const PHOTOS: [string, string][] = [
  ['/img/riders-1.webp', 'Guests on a Migga scooter in Sigiriya'],
  ['/img/sigiriya-road.webp', 'Scooter on a jungle road near Sigiriya'],
  ['/img/riders-2.webp', 'Guests with helmets ready to ride'],
  ['/img/scooter-sigiriya.webp', 'Scooter with Sigiriya rock in the background'],
  ['/img/riders-3.webp', 'Happy riders with their Migga scooter'],
  ['/img/scooter-field.webp', 'Scooter parked in the fields near Sigiriya'],
  ['/img/scooter-red.webp', 'Red scooter ready for a ride'],
]

export function HappyRiders() {
  const a = PHOTOS, b = [...PHOTOS.slice(3), ...PHOTOS.slice(0, 3)]
  const row = (list: typeof PHOTOS, rev: boolean) => (
    <div class={`hr-row${rev ? ' rev' : ''}`}>
      {[0, 1].map((dup) => (
        <div class="hr-track" aria-hidden={dup ? 'true' : undefined}>
          {list.map(([src, alt], i) => <figure class="hr-card" style={`--tilt:${((i % 3) - 1) * 2.2}deg`}><img src={src} alt={dup ? '' : alt} loading="lazy" decoding="async" /></figure>)}
        </div>
      ))}
    </div>
  )
  return (
    <section class="block happy">
      <div class="wrap"><div class="eyebrow">Happy riders</div><h2 style="margin:4px 0 6px">Real guests, real Sigiriya roads</h2><p class="muted" style="margin:0">Riders who explored Sigiriya with Migga. Tag us on Instagram to be next.</p></div>
      <div class="hr-wall">{row(a, false)}{row(b, true)}</div>
    </section>
  )
}
