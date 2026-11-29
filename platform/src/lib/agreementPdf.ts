import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type PDFImage } from 'pdf-lib'
import type { Env } from './env'
import type { AgreementData } from '../views/agreementDoc'
import { termsOnly } from '../views/agreementDoc'
import { permitLabel } from './bookings'
import { bestPrice, rentalDays } from './pricing'
import { fmtDT } from './util'
import { LOGO_PNG_B64 } from './logoPng'

/** Signed rental agreement as an A4 PDF (Courier, branded, with tables), for the confirmation email and records. */
const GREEN = rgb(0.122, 0.302, 0.208), INK = rgb(0.09, 0.14, 0.11), MUTED = rgb(0.36, 0.4, 0.38), LINE = rgb(0.85, 0.82, 0.76), SHADE = rgb(0.96, 0.945, 0.91), AMBER = rgb(0.878, 0.604, 0.169)
const W = 595.28, H = 841.89, M = 40

// Standard PDF fonts only cover Latin-1: replace anything else so the PDF never fails.
const clean = (s: unknown) => String(s ?? '').replace(/[→]/g, '->').replace(/[−–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?')
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export async function agreementPdf(env: Env, d: AgreementData, signature?: Uint8Array | null): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(`Rental agreement ${d.b.ref}`); pdf.setAuthor('Migga Scooter Rental'); pdf.setSubject('Scooter rental agreement'); pdf.setCreator('Migga')
  const font = await pdf.embedFont(StandardFonts.Courier), bold = await pdf.embedFont(StandardFonts.CourierBold)
  const logo = await pdf.embedPng(b64(LOGO_PNG_B64))
  let sig: PDFImage | null = null
  if (signature?.length) { try { sig = await pdf.embedPng(signature) } catch { sig = null } }
  const { b, extras, settings: s } = d
  let page: PDFPage = pdf.addPage([W, H]), y = H - M

  const wrap = (text: string, f: PDFFont, size: number, width: number) => {
    const out: string[] = []
    for (const para of clean(text).split('\n')) {
      let line = ''
      for (const word of para.split(/\s+/)) {
        const t = line ? line + ' ' + word : word
        if (f.widthOfTextAtSize(t, size) <= width) line = t
        else { if (line) out.push(line); line = word; while (f.widthOfTextAtSize(line, size) > width) { let i = line.length; while (i > 1 && f.widthOfTextAtSize(line.slice(0, i), size) > width) i--; out.push(line.slice(0, i)); line = line.slice(i) } }
      }
      out.push(line)
    }
    return out
  }
  const need = (h: number) => { if (y - h < M + 24) { page = pdf.addPage([W, H]); y = H - M } }
  const text = (t: string, x: number, yy: number, size = 9, f = font, color = INK) => page.drawText(clean(t), { x, y: yy, size, font: f, color })
  const h2 = (t: string) => { need(34); y -= 14; page.drawRectangle({ x: M, y: y - 4, width: 4, height: 14, color: AMBER }); text(t.toUpperCase(), M + 10, y, 10.5, bold, GREEN); y -= 12 }

  /** Table: rows of cells; label cells shaded. widths in fractions of the content width. */
  const table = (rows: { cells: string[]; label?: boolean[]; boldRow?: boolean }[], widths: number[], size = 8.5) => {
    const cw = W - 2 * M
    for (const r of rows) {
      const lines = r.cells.map((c, i) => wrap(c || '-', r.boldRow || r.label?.[i] ? bold : font, size, widths[i] * cw - 10))
      const rh = Math.max(...lines.map((l) => l.length)) * (size + 2.5) + 8
      need(rh)
      let x = M
      r.cells.forEach((_, i) => {
        const w = widths[i] * cw
        page.drawRectangle({ x, y: y - rh, width: w, height: rh, color: r.label?.[i] || r.boldRow ? SHADE : undefined, borderColor: LINE, borderWidth: 0.6 })
        lines[i].forEach((l, k) => text(l, x + 5, y - 11 - k * (size + 2.5), size, r.boldRow || r.label?.[i] ? bold : font, r.label?.[i] ? MUTED : INK))
        x += w
      })
      y -= rh
    }
  }
  const kv2 = (a: string, av: string, b2: string, bv: string) => ({ cells: [a, av, b2, bv], label: [true, false, true, false] })
  const kv = (a: string, av: string) => ({ cells: [a, av], label: [true, false] })
  const W4 = [0.2, 0.3, 0.2, 0.3], W2 = [0.2, 0.8]
  const mixed = (rows: { cells: string[]; label?: boolean[] }[]) => rows.forEach((r) => table([r], r.cells.length === 4 ? W4 : W2))

  // Header
  page.drawImage(logo, { x: M, y: y - 38, width: 46, height: 38 })
  text('MIGGA SCOOTER RENTAL', M + 56, y - 16, 15, bold, GREEN)
  text('Sigiriya, Sri Lanka', M + 56, y - 30, 9, font, MUTED)
  const right = [`Tel / WhatsApp: ${env.BUSINESS_PHONE}`, env.SITE_URL.replace(/^https?:\/\//, ''), s.shop_address || ''].filter(Boolean)
  right.forEach((t, i) => { const tw = font.widthOfTextAtSize(clean(t), 8.5); text(t, W - M - tw, y - 12 - i * 11, 8.5, font, MUTED) })
  y -= 50
  page.drawRectangle({ x: M, y, width: W - 2 * M, height: 2.5, color: GREEN })
  y -= 26
  text('SCOOTER RENTAL AGREEMENT', M, y, 16, bold, INK)
  y -= 10
  table([kv2('Booking', b.ref, 'Signed', b.signed_at ? fmtDT(b.signed_at) : 'Not signed'), kv2('Version', d.title, 'Status', b.status)], W4)

  const days = b.end_at ? rentalDays(b.start_at, b.end_at) : 1
  h2('1. Renter details')
  mixed([kv('Full name', b.guest_name), kv2('Nationality', b.nationality, 'Date of birth', b.dob), kv2('Passport no.', b.passport_no, 'Phone', b.phone),
    kv('Email', b.email), kv('Stay in Sri Lanka', b.stay_address), kv('Home address', b.home_address), kv('Emergency contact', b.emergency_contact)])
  h2('2. Driving documents')
  table([kv2('Licence no.', b.licence_no, 'Issued in', b.licence_country), kv2('Licence valid to', b.licence_expiry, 'IDP valid to', b.idp_expiry || '-'), kv2('IDP no.', b.idp_no || '-', 'SL permit', permitLabel(b))], W4)
  h2('3. Scooter and rental period')
  table([kv2('Scooter', b.vehicle_name || '', 'Registration', b.plate || ''), kv2('Pickup', fmtDT(b.start_at), 'Return', fmtDT(b.end_at)), kv2('Rental days', `${days} (1 day = 24 h)`, 'Pickup at', b.pickup_location)], W4)

  h2('4. Charges (LKR)')
  const pack = d.rates ? bestPrice(d.rates, days).breakdown : ''
  const money = [
    { cells: ['Item', 'Qty', 'Amount'], boldRow: true },
    { cells: [`Scooter rental${pack ? ` (${pack})` : ''}`, `${days} day${days > 1 ? 's' : ''}`, b.rental_price.toLocaleString('en-US')] },
    ...extras.map((e) => ({ cells: [e.name, String(e.qty), e.total ? e.total.toLocaleString('en-US') : 'Free'] })),
    ...(b.discount > 0 ? [{ cells: [b.promo_code === 'RETURNING' ? 'Welcome back discount' : `Discount${b.promo_code ? ` (${b.promo_code})` : ''}`, '', '-' + b.discount.toLocaleString('en-US')] }] : []),
    { cells: ['TOTAL', '', b.total.toLocaleString('en-US')], boldRow: true },
    { cells: ['Refundable security deposit', '', b.deposit.toLocaleString('en-US')] },
  ]
  table(money, [0.6, 0.15, 0.25])
  if (Number(s.card_fee_pct) > 0) { need(14); y -= 11; text(`Card payments: +${s.card_fee_pct}% card service fee charged by the bank. Cash has no fee.`, M, y, 7.5, font, MUTED) }

  let n = 5
  if (d.pickup) {
    h2(`${n++}. Condition at pickup`)
    mixed([kv2('Odometer', d.pickup.km != null ? `${d.pickup.km.toLocaleString('en-US')} km` : '-', 'Fuel', d.pickup.fuel), kv('Handed over', d.pickup.items), kv('Existing marks', d.pickup.notes || 'None noted')])
  }

  h2(`${n++}. Terms and conditions`)
  for (const raw of termsOnly(d.text).split('\n')) {
    const l = raw.trim(); if (!l) continue
    if (l.startsWith('## ')) { need(20); y -= 14; text(l.slice(3).toUpperCase(), M, y, 9, bold, GREEN); y -= 4; continue }
    const m = /^(\d+\.\s+.*?\.)\s(.*)$/.exec(l)
    const head = m ? m[1] : '', body = m ? m[2] : l
    const lines = wrap((head ? head + ' ' : '') + body, font, 8, W - 2 * M)
    need(lines.length * 10.5 + 4); y -= 4
    lines.forEach((ln, i) => {
      y -= 10.5
      if (i === 0 && head && clean(ln).startsWith(clean(head))) { text(head, M, y, 8, bold); text(ln.slice(clean(head).length), M + bold.widthOfTextAtSize(clean(head), 8), y, 8) }
      else text(ln, M, y, 8)
    })
  }

  if (d.damage.length) {
    h2(`${n++}. Damage price list (LKR)`)
    table([{ cells: ['Item', 'Charge'], boldRow: true }, ...d.damage.map((x) => ({ cells: [x.name, x.price.toLocaleString('en-US')] }))], [0.75, 0.25])
    need(14); y -= 11; text('Damage not listed is charged at the actual repair cost.', M, y, 7.5, font, MUTED)
  }

  // Signatures
  need(170); h2('Signatures')
  const cw = (W - 2 * M) / 2
  page.drawRectangle({ x: M, y: y - 92, width: cw, height: 92, borderColor: LINE, borderWidth: 0.6 })
  page.drawRectangle({ x: M + cw, y: y - 92, width: cw, height: 92, borderColor: LINE, borderWidth: 0.6 })
  text('RENTER', M + 6, y - 12, 8, bold, MUTED); text('OWNER / REPRESENTATIVE', M + cw + 6, y - 12, 8, bold, MUTED)
  if (sig) { const sc = Math.min((cw - 20) / sig.width, 60 / sig.height); page.drawImage(sig, { x: M + 10, y: y - 84, width: sig.width * sc, height: sig.height * sc }) }
  if (d.pickup?.staff) text(`Handed over by ${d.pickup.staff}`, M + cw + 8, y - 50, 8, font, MUTED)
  y -= 92
  table([{ cells: [`Name: ${b.guest_name}`, `Name: ${d.pickup?.staff || 'Migga Scooter Rental'}`] }, { cells: [`Date: ${b.signed_at ? fmtDT(b.signed_at) : '-'}`, `Date: ${d.pickup ? fmtDT(d.pickup.created_at) : '-'}`] }], [0.5, 0.5])
  if (b.signed_at) {
    const note = wrap(`Signed electronically by ${b.guest_name} on ${fmtDT(b.signed_at)}${b.signed_ip ? ` from IP address ${b.signed_ip}` : ''}. Valid under the Electronic Transactions Act No. 19 of 2006 (Sri Lanka).`, font, 7.5, W - 2 * M)
    need(note.length * 10 + 6); y -= 4; note.forEach((ln) => { y -= 10; text(ln, M, y, 7.5, font, MUTED) })
  }

  // Footer on every page
  const pages = pdf.getPages()
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: 30 }, end: { x: W - M, y: 30 }, thickness: 0.6, color: LINE })
    p.drawText(clean(`Migga Scooter Rental · Sigiriya · ${env.BUSINESS_PHONE} · Booking ${b.ref}`), { x: M, y: 18, size: 7.5, font, color: MUTED })
    const t = `Page ${i + 1} of ${pages.length}`
    p.drawText(t, { x: W - M - font.widthOfTextAtSize(t, 7.5), y: 18, size: 7.5, font, color: MUTED })
  })
  return pdf.save()
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
