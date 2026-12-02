import type { Child } from 'hono/jsx'
import { raw } from 'hono/html'
import type { Env, User } from '../lib/env'
import { taxiOn, waLink } from '../lib/util'

type PageProps = {
  env: Env
  title: string
  description?: string
  path?: string
  nav?: 'scooter' | 'safari' | 'tours' | 'taxi' | 'home' | ''
  jsonld?: object | object[]
  noindex?: boolean
  image?: string
  children: Child
}

const FONTS = 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@600;700&family=Inter:wght@400;600&display=swap'

function Head(p: { env: Env; title: string; description?: string; path?: string; noindex?: boolean; image?: string; jsonld?: object | object[] }) {
  const url = p.env.SITE_URL + (p.path || '/')
  const img = p.env.SITE_URL + (p.image || '/img/scooter-field.webp')
  return (
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{p.title}</title>
      {p.description && <meta name="description" content={p.description} />}
      {p.noindex ? <meta name="robots" content="noindex, nofollow" /> : <link rel="canonical" href={url} />}
      <meta property="og:type" content="website" />
      <meta property="og:title" content={p.title} />
      {p.description && <meta property="og:description" content={p.description} />}
      <meta property="og:url" content={url} />
      <meta property="og:image" content={img} />
      <meta name="theme-color" content="#17241C" />
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
      <link rel="stylesheet" href={FONTS} />
      <link rel="stylesheet" href="/css/app.css?v=27" />
      {p.jsonld && <script type="application/ld+json">{raw(JSON.stringify(p.jsonld).replace(/</g, '\\u003c'))}</script>}
    </head>
  )
}

export function Page(p: PageProps) {
  const env = p.env
  const on = (k: string) => (p.nav === k ? 'on' : '')
  return (
    <html lang="en">
      <Head {...p} />
      <body>
        <header class="top">
          <div class="wrap">
            <a class="brand" href="/" aria-label="Migga home">
              <img src="/img/logo.svg" alt="" width="40" height="34" />
              migga
            </a>
            <nav class="nav" aria-label="Main">
              <a class={on('scooter')} href="/scooter-rental-sigiriya">Scooter Rental</a>
              <a class={on('safari')} href="/jeep-safari">Jeep Safari</a>
              <a class={on('tours')} href="/tours">Village Tours</a>
              {taxiOn(env) && <a class={on('taxi')} href="/taxi">Taxi</a>}
            </nav>
            <a class="btn sm" href="/book/scooter">Book a scooter</a>
          </div>
        </header>
        <main>{p.children}</main>
        <script src="/js/site.js?v=1" defer></script>
        <script src="/js/dp.js?v=2" defer></script>
        <footer class="site">
          <svg class="ft-rock" viewBox="0 0 1440 90" preserveAspectRatio="none" aria-hidden="true"><path d="M0 90V62c120-6 230-4 330 2 60 4 90-2 120-14l40-30c18-12 40-16 70-16h90c26 0 44 6 56 20l34 38c22 10 70 12 150 6 190-14 360-14 550 4v18z" /></svg>
          <div class="wrap"><div class="ft-cta">
            <div>
              <b class="ft-cta-t">Ready to explore Sigiriya?</b>
              <span>Book online in 3 minutes, or message us on WhatsApp.</span>
            </div>
            <div class="row">
              <a class="btn" href="/book/scooter">Book a scooter</a>
              <a class="btn ft-ghost" href="/availability">See free dates</a>
            </div>
          </div></div>
          <div class="wrap ft-main">
            <div class="ft-brand">
              <a class="brand" href="/" aria-label="Migga home">
                <svg viewBox="0 0 48 40" width="40" height="34" aria-hidden="true"><circle cx="24" cy="9" r="6" fill="#E09A2B"/><path d="M5 36 L13 12 L24 28 L35 12 L43 36" fill="none" stroke="#F5F1E8" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 36 L13 12 L24 28 L35 12 L43 36" fill="none" stroke="#17241C" stroke-width="1.2" stroke-dasharray="2.5 2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                migga
              </a>
              <p>Scooter rental, jeep safaris, village tours and good food in Sigiriya, Sri Lanka.</p>
              <div class="ft-social">
                <a href={waLink(env.WHATSAPP)} aria-label="WhatsApp"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1.3-3.9A8 8 0 1 1 8 19z"/><path d="M9 9.5c.3 2 2.5 4.2 4.5 4.5l1.3-1.2 2 .9-.4 1.6c-3.5.6-8.2-4-7.6-7.6l1.6-.4.9 2z"/></svg></a>
                {env.INSTAGRAM_URL && <a href={env.INSTAGRAM_URL} rel="me" aria-label="Instagram"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg></a>}
                {env.FACEBOOK_URL && <a href={env.FACEBOOK_URL} rel="me" aria-label="Facebook"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor"><path d="M14 8h3V4h-3c-2.8 0-4.5 1.8-4.5 4.6V11H7v4h2.5v6h4v-6H16l.6-4h-3.1V9c0-.6.4-1 1-1z"/></svg></a>}
              </div>
            </div>
            <nav class="ft-col" aria-label="Explore">
              <b>Explore</b>
              <a href="/scooter-rental-sigiriya">Scooter rental</a>
              <a href="/jeep-safari">Jeep safari</a>
              <a href="/tours">Village tours & activities</a>
              <a href="/eat/fresco-flavours-sigiriya">Where to eat</a>
              {taxiOn(env) && <a href="/taxi">Taxi from Sigiriya</a>}
            </nav>
            <nav class="ft-col" aria-label="Plan your trip">
              <b>Plan</b>
              <a href="/book/scooter">Book a scooter</a>
              <a href="/availability">Free dates</a>
              <a href="/scooter-rental-sigiriya#faq">Licence & questions</a>
              {taxiOn(env) && <a href="/drivers/join">Drive with Migga</a>}
            </nav>
            <div class="ft-col">
              <b>Visit us</b>
              <a href="https://www.google.com/maps/place/?q=place_id:ChIJc--oCQCh_DoREMRU7ZEQpvk" target="_blank" rel="noopener">Hotel Junction, Sigiriya<br />Sri Lanka</a>
              <a href={waLink(env.WHATSAPP)}>WhatsApp {env.BUSINESS_PHONE}</a>
              <a href={`tel:+94${env.BUSINESS_PHONE.replace(/\D/g, '').replace(/^0/, '')}`}>Call us</a>
              <span class="ft-open"><i aria-hidden="true"></i>Open every day</span>
            </div>
          </div>
          <div class="wrap ft-bottom">
            <span>© {new Date().getFullYear()} Migga · Sigiriya, Sri Lanka</span>
            <span>Made with care in Sigiriya</span>
          </div>
        </footer>
      </body>
    </html>
  )
}

/** Plain page for booking steps / guest pages (no marketing chrome, not indexed). */
export function GuestPage(p: { env: Env; title: string; children: Child; wide?: boolean }) {
  return (
    <html lang="en">
      <Head env={p.env} title={p.title + ' · Migga'} noindex />
      <body>
        <header class="top">
          <div class="wrap">
            <a class="brand" href="/"><img src="/img/logo.svg" alt="" width="40" height="34" />migga</a>
            <span style="flex:1"></span>
            <a class="btn sm ghost" href={waLink(p.env.WHATSAPP)}>WhatsApp</a>
          </div>
        </header>
        <main class="wrap" style={`max-width:${p.wide ? 1000 : 720}px;padding-top:24px;padding-bottom:40px`}>{p.children}</main>
        <script src="/js/dp.js?v=2" defer></script>
      </body>
    </html>
  )
}

type Role = 'admin' | 'staff' | 'safari'
const ADMIN_NAV: [string, string, Role[]][] = [
  ['/staff', 'Shop today', ['admin', 'staff']],
  ['/staff', 'Safari today', ['safari']],
  ['/admin', 'Dashboard', ['admin']],
  ['/admin/bookings', 'Bookings', ['admin']],
  ['/admin/bookings', 'Safari bookings', ['safari']],
  ['/admin/vehicles', 'Scooters & partners', ['admin']],
  ['/staff/calendar', 'Scooter calendar', ['admin', 'staff']],
  ['/staff/tours-calendar', 'Safari & tours calendar', ['admin', 'staff']],
  ['/staff/tours-calendar', 'Safari calendar', ['safari']],
  ['/admin/experiences', 'Safari & tours', ['admin', 'safari']],
  ['/admin/taxi', 'Taxi & drivers', ['admin']],
  ['/admin/finance', 'Finance', ['admin']],
  ['/admin/finance', 'Safari finance', ['safari']],
  ['/admin/agreement', 'Agreement', ['admin']],
  ['/admin/promos', 'Seasons & promos', ['admin']],
  ['/admin/reviews', 'Reviews', ['admin']],
  ['/admin/places', 'Places to eat', ['admin']],
  ['/admin/settings', 'Prices & settings', ['admin']],
  ['/admin/users', 'Staff logins', ['admin']],
]

export function AdminPage(p: { env: Env; title: string; user: User; path: string; children: Child }) {
  return (
    <html lang="en">
      <Head env={p.env} title={p.title + ' · Migga admin'} noindex />
      <body>
        <div class="app">
          <nav class="side" aria-label="Admin">
            <div class="side-top">
              <a class="brand" href="/staff"><img src="/img/logo.svg" alt="" width="36" height="30" />migga</a>
              <label for="navt" class="btn ghost sm navbtn">Menu</label>
            </div>
            <input type="checkbox" id="navt" class="navt" aria-label="Show menu" />
            <div class="side-links">
            {ADMIN_NAV.filter(([, , roles]) => roles.includes(p.user.role)).map(([href, label]) => (
              <a href={href} class={p.path === href || (href !== '/admin' && href !== '/staff' && p.path.startsWith(href)) ? 'on' : ''}>
                {label}
              </a>
            ))}
            <span style="flex:1"></span>
            <form method="post" action="/logout">
              <button class="btn ghost sm" style="width:100%">Log out ({p.user.name})</button>
            </form>
            </div>
          </nav>
          <div class="main">{p.children}</div>
        </div>
        <div class="lightbox" id="lightbox" hidden role="dialog" aria-modal="true" aria-label="Preview">
          <div class="lb-bar">
            <span class="lb-title" id="lb-title"></span>
            <button type="button" class="btn ghost sm" data-lb="prev" aria-label="Previous">‹</button>
            <button type="button" class="btn ghost sm" data-lb="next" aria-label="Next">›</button>
            <button type="button" class="btn ghost sm" data-lb="rotate">Rotate</button>
            <button type="button" class="btn ghost sm" data-lb="zoom">Zoom</button>
            <a class="btn ghost sm" id="lb-open" target="_blank" rel="noopener">Open</a>
            <button type="button" class="btn sm" data-lb="close">Close</button>
          </div>
          <div class="lb-stage" id="lb-stage"></div>
        </div>
        <div class="lightbox" id="camera" hidden role="dialog" aria-modal="true" aria-label="Camera">
          <div class="lb-bar"><span class="lb-title" id="cam-title">Camera</span><button type="button" class="btn ghost sm" data-camx="switch">Switch camera</button><button type="button" class="btn sm" data-camx="close">Close</button></div>
          <div class="lb-stage"><video id="cam-video" playsinline autoplay muted></video><img id="cam-shot" alt="" hidden /></div>
          <div class="cam-actions">
            <button type="button" class="btn big" data-camx="shoot">Take photo · ඡායාරූපය ගන්න</button>
            <button type="button" class="btn ghost" data-camx="retake" hidden>Retake</button>
            <button type="button" class="btn green big" data-camx="use" hidden>Use photo</button>
          </div>
        </div>
        <div class="lightbox" id="qrscan" hidden role="dialog" aria-modal="true" aria-label="Scan QR code">
          <div class="lb-bar"><span class="lb-title">Scan booking QR · QR ස්කෑන් කරන්න</span><button type="button" class="btn ghost sm" data-qrx="switch">Switch camera</button><button type="button" class="btn sm" data-qrx="close">Close</button></div>
          <div class="lb-stage qr-stage"><video id="qr-video" playsinline autoplay muted></video><div class="qr-frame" aria-hidden="true"></div></div>
          <p class="qr-msg" id="qr-msg" role="status">Point the camera at the QR code</p>
        </div>
        <script src="/js/staff.js?v=3" defer></script>
        <script src="/js/dp.js?v=2" defer></script>
      </body>
    </html>
  )
}

export function Flash(p: { msg?: string | null; kind?: 'ok' | 'warn' | 'bad' }) {
  if (!p.msg) return null
  return <div class={`notice ${p.kind && p.kind !== 'ok' ? p.kind : ''}`} role="status">{p.msg}</div>
}
