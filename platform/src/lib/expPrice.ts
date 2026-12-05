import { lkr } from './util'

/** Pricing for safaris, tours and activities.
 *  - extra_price > 0: `price` covers the first guest, each extra guest adds `extra_price`
 *    (safaris: USD 75 + USD 10 per extra guest).
 *  - price_per 'person': price × guests. 'group': one price (per jeep for safaris).
 *  Safaris take up to max_pax guests per jeep; bigger groups get more jeeps automatically.
 *  Prices can be set in USD; bookings are stored in LKR at the admin's USD rate. */
export type ExpPricing = { price: number; price_per: string; extra_price?: number; currency?: string; max_pax: number; category: string }

export const isUsd = (e: { currency?: string }) => e.currency === 'USD'
export const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
export const money = (n: number, e: { currency?: string }) => (isUsd(e) ? usd(n) : lkr(n))

/** Safaris have no group limit; other experiences keep their max. */
export const maxGuests = (e: ExpPricing) => (e.category === 'safari' ? 60 : Math.max(1, e.max_pax))

export const jeepsFor = (e: ExpPricing, pax: number) => (e.category === 'safari' ? Math.max(1, Math.ceil(pax / Math.max(1, e.max_pax))) : 0)

/** Price in the experience's own currency. */
export function expTotal(e: ExpPricing, pax: number): number {
  if (!e.price) return 0
  if ((e.extra_price || 0) > 0) return e.price + (e.extra_price || 0) * Math.max(0, pax - 1)
  if (e.price_per === 'person') return e.price * pax
  return e.category === 'safari' ? e.price * jeepsFor(e, pax) : e.price
}

export const usdRate = (s: Record<string, string>) => Math.max(1, Number(s.usd_rate) || 300)
export const toLkr = (n: number, e: { currency?: string }, rate: number) => (isUsd(e) ? Math.round(n * rate) : n)

/** "$75 · +$10 per extra guest", "LKR 6,000 per person" … */
export function priceLabel(e: ExpPricing): string {
  if (!e.price) return 'Price on request'
  if ((e.extra_price || 0) > 0) return `${money(e.price, e)} · +${money(e.extra_price || 0, e)} per extra guest`
  return money(e.price, e) + (e.price_per === 'person' ? ' per person' : e.category === 'safari' ? ' per jeep' : ' per group')
}
