import type { Env } from './env'

/** Cloudflare Workers support MD5 in crypto.subtle (needed by PayHere's signature format). */
async function md5(s: string) {
  const buf = await crypto.subtle.digest('MD5', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
}

export const payhereOn = (env: Env) => !!(env.PAYHERE_MERCHANT_ID && env.PAYHERE_MERCHANT_SECRET)
export const checkoutUrl = (env: Env) => (env.PAYHERE_SANDBOX === '1' ? 'https://sandbox.payhere.lk/pay/checkout' : 'https://www.payhere.lk/pay/checkout')

/** hash = UPPER(MD5(merchant_id + order_id + amount + currency + UPPER(MD5(merchant_secret)))) with amount as 0.00 */
export async function checkoutHash(env: Env, orderId: string, amount: number, currency = 'LKR') {
  return md5(env.PAYHERE_MERCHANT_ID! + orderId + amount.toFixed(2) + currency + (await md5(env.PAYHERE_MERCHANT_SECRET!)))
}

/** md5sig = UPPER(MD5(merchant_id + order_id + payhere_amount + payhere_currency + status_code + UPPER(MD5(merchant_secret)))) */
export async function validNotify(env: Env, f: Record<string, string>) {
  const sig = await md5(f.merchant_id + f.order_id + f.payhere_amount + f.payhere_currency + f.status_code + (await md5(env.PAYHERE_MERCHANT_SECRET!)))
  return f.merchant_id === env.PAYHERE_MERCHANT_ID && sig === String(f.md5sig || '').toUpperCase()
}
