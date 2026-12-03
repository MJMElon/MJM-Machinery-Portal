import { TOPUP_STATUS, topupNo, topupPrintInfo } from '../../lib/diesel.js'
import { day, money, today } from '../../lib/format.js'
import { printHtml } from '../../lib/printFrame.js'

// Printout of an approved fleet card top-up request, for the Account Department
// to make the payment: the request, who approved it and when (date and time),
// and a place for the payment details and the signatures.
//   printTopup({ company, r, card, vById, who, balance })  from the top-up list
//   printTopupRequest(company, requestId)                  from a top-up claim (My Claims / To pay):
//                                                         the database gives the names, card and vehicle
const GREEN = '#14532d'
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** '30 Nov 2026, 3:45 PM' (Malaysia time) */
const dayTime = (iso) =>
  iso
    ? `${day(new Date(new Date(iso).getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10))}, ${new Date(iso).toLocaleTimeString('en-MY', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kuala_Lumpur' })}`
    : ''

/** d: { r (the request), cardNo, provider, vehicle, requestedBy, decidedBy, balance?, claimNo? } */
function topupHtml(company, d) {
  const r = d.r
  const contact = [company.phone && `Tel: ${company.phone}`, company.fax && `Fax: ${company.fax}`, company.email && `Email: ${company.email}`].filter(Boolean).join('    ')
  const row = (k, val) => `<tr><td class="k">${esc(k)}</td><td>${val}</td></tr>`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" />
<title>${esc(topupNo(r))} - Fleet card top-up request${d.claimNo != null ? ` (claim ${esc(String(d.claimNo).padStart(3, '0'))})` : ''}</title>
<style>
@page { size: A4 portrait; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; color: #111827; }
body { font: 11.5px/1.5 "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.wrap { padding: 16mm 18mm; }
.head { text-align: center; padding-bottom: 10px; border-bottom: 2px solid ${GREEN}; }
.head .name { font-size: 18px; font-weight: 700; }
.head .line { color: #374151; margin-top: 2px; }
.title { margin: 18px 0 14px; text-align: center; font-size: 15px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: ${GREEN}; }
h3 { margin: 18px 0 6px; font-size: 11.5px; text-transform: uppercase; letter-spacing: .06em; color: ${GREEN}; }
table.d { width: 100%; border-collapse: collapse; }
table.d td { padding: 7px 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
table.d td.k { width: 34%; font-weight: 700; background: #f6f8f7; }
.amt { font-size: 16px; font-weight: 700; color: ${GREEN}; }
.status { display: inline-block; padding: 2px 10px; border-radius: 999px; background: #dcfce7; color: #166534; font-weight: 700; }
.fill { display: inline-block; min-width: 220px; border-bottom: 1px solid #9ca3af; height: 15px; }
.sign { width: 100%; margin-top: 40px; border-collapse: collapse; }
.sign td { width: 33.33%; padding-right: 16px; vertical-align: top; }
.sign .label { font-weight: 700; }
.sign .space { height: 48px; }
.sign .ln { border-bottom: 1px solid #111827; width: 88%; padding-bottom: 3px; min-height: 15px; }
.sign .role { padding-top: 4px; color: #374151; }
.foot { margin-top: 24px; color: #6b7280; font-size: 10px; }
</style></head><body><div class="wrap">
  <div class="head">
    <div class="name">${esc(company.name)}</div>
    ${company.registration_no ? `<div class="line">${esc(company.registration_no)}</div>` : ''}
    ${company.address ? `<div class="line">${esc(company.address)}</div>` : ''}
    ${contact ? `<div class="line">${esc(contact)}</div>` : ''}
  </div>
  <div class="title">Fleet card top-up request</div>
  <table class="d">
    ${row('Request no.', `<b>${esc(topupNo(r))}</b>${d.claimNo != null ? ` &nbsp;·&nbsp; Top-up claim ${esc(String(d.claimNo).padStart(3, '0'))}` : ''}`)}
    ${row('Requested by', `${esc(d.requestedBy || '—')}${r.requested_at ? ` on ${esc(dayTime(r.requested_at))}` : ''}`)}
    ${row('Fleet card no.', `<b>${esc(d.cardNo || '—')}</b>${d.provider ? ` · ${esc(d.provider)}` : ''}`)}
    ${d.balance != null ? row('Card balance (system, when printed)', esc(money(d.balance))) : ''}
    ${row('Top-up amount', `<span class="amt">${esc(money(r.amount))}</span>`)}
    ${r.needed_by ? row('Needed by', esc(day(r.needed_by))) : ''}
    ${row('Status', `<span class="status">${esc(r.status === 'approved' ? 'Approved' : TOPUP_STATUS[r.status]?.label || r.status)}</span>`)}
    ${row('Approved by', `<b>${esc(d.decidedBy || '—')}</b>`)}
    ${row('Approved on', r.decided_at ? `<b>${esc(dayTime(r.decided_at))}</b>` : '—')}
    ${r.decision_note ? row('Approver note', esc(r.decision_note)) : ''}
    ${r.topped_up_on ? row('Topped up on', esc(day(r.topped_up_on))) : ''}
  </table>
  <h3>Payment (Account Department)</h3>
  <table class="d">
    ${row('Payment voucher no.', '<span class="fill"></span>')}
    ${row('Payment date', '<span class="fill"></span>')}
    ${row('Paid by / cheque or transfer ref.', '<span class="fill"></span>')}
  </table>
  <table class="sign">
    <tr><td class="label">Requested By:</td><td class="label">Approved By:</td><td class="label">Payment By:</td></tr>
    <tr><td class="space"></td><td class="space"></td><td class="space"></td></tr>
    <tr><td><div class="ln">${esc(d.requestedBy || '')}</div></td><td><div class="ln">${esc(d.decidedBy || '')}</div></td><td><div class="ln"></div></td></tr>
    <tr><td class="role">Requester</td><td class="role">Approver${r.decided_at ? `<br>${esc(dayTime(r.decided_at))}` : ''}</td><td class="role">Account Department</td></tr>
  </table>
  <p class="foot">After the payment: top up the card, attach the reload receipt to the top-up claim in Fuel Claims and submit it. Accounts then check the receipt and mark it paid. Printed ${esc(day(today()))}.</p>
</div></body></html>`
}

/** From the top-up list (the page already has the card, the vehicles and the names). */
export function printTopup({ company, r, card, vById, who, balance }) {
  const v = card?.vehicle_id ? vById.get(card.vehicle_id) : null
  return printHtml(
    topupHtml(company, {
      r,
      cardNo: card?.card_no,
      provider: card?.provider,
      vehicle: v ? v.reg_no || v.name : '',
      requestedBy: who(r.requested_by),
      decidedBy: who(r.decided_by),
      balance: balance ? balance[r.card_id] || 0 : null
    })
  )
}

/** From a top-up claim: everything comes from the database (migration 20270113). */
export async function printTopupRequest(company, requestId) {
  const info = await topupPrintInfo(requestId)
  if (!info) throw new Error('This top-up request cannot be opened (or you have no access to it).')
  return printHtml(
    topupHtml(company, { r: info, cardNo: info.card_no, provider: info.provider, vehicle: info.vehicle, requestedBy: info.requested_by_name, decidedBy: info.decided_by_name, claimNo: info.claim_no })
  )
}
