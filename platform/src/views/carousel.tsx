export type Slide = { src: string; credit?: string; link?: string }

/** Parse gallery lines: "image url | credit | credit link". */
export function parseGallery(text: string): Slide[] {
  return (text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [src, credit, link] = l.split('|').map((x) => x.trim())
    return { src, credit, link }
  }).filter((s) => s.src)
}

/** Auto-scrolling image carousel (swipe, arrows, dots; pauses on hover/touch and for reduced motion). */
export function Carousel(p: { slides: Slide[]; alt: string; interval?: number; eager?: boolean; small?: boolean }) {
  if (!p.slides.length) return null
  return (
    <div class={`carousel${p.small ? ' small' : ''}`} data-carousel data-interval={String(p.interval || 4500)} aria-roledescription="carousel" aria-label={`${p.alt} photos`}>
      <div class="car-track" tabindex={0}>
        {p.slides.map((s, i) => (
          <figure class="car-slide" aria-roledescription="slide" aria-label={`${i + 1} of ${p.slides.length}`}>
            <img src={s.src} alt={`${p.alt}, photo ${i + 1}`} loading={i === 0 && p.eager ? 'eager' : 'lazy'} decoding="async" {...(i === 0 && p.eager ? { fetchpriority: 'high' } : {})} />
            {s.credit && (
              <figcaption>{s.link ? <a href={s.link} target="_blank" rel="noopener nofollow">{s.credit}</a> : s.credit}</figcaption>
            )}
          </figure>
        ))}
      </div>
      {p.slides.length > 1 && (
        <>
          <button type="button" class="car-btn prev" data-car="prev" aria-label="Previous photo">‹</button>
          <button type="button" class="car-btn next" data-car="next" aria-label="Next photo">›</button>
          <div class="car-dots" aria-hidden="true">{p.slides.map(() => <span></span>)}</div>
        </>
      )}
    </div>
  )
}
