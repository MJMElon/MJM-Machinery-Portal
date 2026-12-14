import { isSubsidisedFill, linePrice, listPeople, personLabel, receiptUrl, receiptPdfImages, vehicleLabel } from '../../lib/diesel.js'
import { day } from '../../lib/format.js'
import { printHtml } from '../../lib/printFrame.js'

// The fuel claim form printout.
//
// Printing happens in place: the form is built as its own small document,
// loaded into an invisible same-origin frame on the current page, and that
// frame is printed. The print dialog opens straight away over the page the
// person is on (the claim list or the claim), with the form as the preview —
// no new tab or page. This works whether the module runs on its own or
// inside a module window (iframe) of CMMS 2.
//
// Every receipt goes on the form, cash and fleet card (KPDN). Ref No. is the
// vehicle no., or the fleet card no. for a reload. Fleet-card receipts are
// "Fleet card" in Payment Method (KPDN subsidy), Claimable 0.00, and are not paid back: TOTAL PAYABLE is the cash only,
// exactly what the claimant receives.
//
// The page margins are zero (that is what stops the browser printing its own
// header and footer: the date, the "CMMS 2" title, the address and "1/1").
// The form's own margins come from a table whose header and footer rows are
// empty spacers, which browsers repeat on every printed page.

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const padNo = (claim) => (claim.claim_no != null ? String(claim.claim_no).padStart(3, '0') : '')

const GREEN = '#14532d' // MJM group dark green

const CSS = `
@page { size: A4 portrait; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; color: #111827; }
body { font: 11px/1.45 "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
table { border-collapse: collapse; font-size: 11px; }
.page { width: 100%; }
.page > thead td, .page > tfoot td { height: 14mm; padding: 0; }
.page > tbody > tr > td { padding: 0 15mm; vertical-align: top; }
.head { text-align: center; padding-bottom: 10px; border-bottom: 2px solid ${GREEN}; }
.head .name { font-size: 18px; font-weight: 700; line-height: 1.25; }
.head .reg, .head .line { font-size: 11px; color: #374151; margin-top: 2px; }
.title { margin: 18px 0 12px; text-align: center; font-size: 14px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: ${GREEN}; }
.meta { width: 100%; }
.meta td { padding: 1.5px 0; vertical-align: top; }
.meta td.k { width: 118px; font-weight: 700; }
.lines { width: 100%; margin-top: 12px; }
.lines th { background: ${GREEN}; color: #fff; font-weight: 600; font-size: 11px; padding: 6px 7px; text-align: center; vertical-align: middle; }
.lines td { padding: 6px 7px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
.lines tbody tr:nth-child(even) td { background: #f6f8f7; }
.lines .c { text-align: center; }
.lines .r { text-align: right; font-variant-numeric: tabular-nums; }
.lines .wrap { display: block; word-break: break-all; }
.lines .dt { border-collapse: collapse; }
.lines .dt td { padding: 0 4px 0 0; border: 0; background: none !important; vertical-align: top; }
.lines .dt td.k { color: #6b7280; white-space: nowrap; }
.lines .veh { color: #374151; }
.lines .remark { display: block; color: #6b7280; }
.sum { width: 100%; margin-top: 8px; }
.sum .box { margin-left: auto; width: 240px; border-top: 2px solid ${GREEN}; padding-top: 6px; }
.sum .box table { width: 100%; }
.sum .box td { padding: 3px 0; font-weight: 700; }
.sum .box .r { text-align: right; font-variant-numeric: tabular-nums; }
.sum .box tr.sub td { font-weight: 400; color: #374151; }
.notes { margin-top: 10px; color: #374151; }
.sign { width: 100%; margin-top: 40px; break-inside: avoid; }
.sign td { width: 50%; padding: 0 24px 0 0; vertical-align: top; }
.sign .label { font-weight: 700; }
.sign .space { height: 46px; }
.sign .line { width: 85%; border-bottom: 1px solid #111827; padding: 0 2px 3px; min-height: 14px; }
.sign .role { padding-top: 4px; }
.sign .date { padding-top: 2px; color: #374151; }
.receipts { break-before: page; }
.receipts h2 { font-size: 11px; font-weight: 700; margin: 0 0 8px; letter-spacing: .04em; text-transform: uppercase; color: ${GREEN}; }
.receipts table { width: 100%; }
.receipts td { width: 50%; padding: 0 6px 10px 0; vertical-align: top; break-inside: avoid; }
.receipts img { display: block; max-width: 100%; max-height: 118mm; border: 1px solid #e5e7eb; border-radius: 4px; }
.receipts .cap { color: #6b7280; margin-top: 3px; }
`

/** The claim form as a complete HTML document (string). */
export function claimFormHtml({ company, claim, lines, vehicles, cards = [], claimantName, approverName = '', images = {}, companies = [] }) {
  const billTo = (id) => companies.find((c) => c.id === id)?.name || ''
  const approved = ['approved', 'paid'].includes(claim.status) && Boolean(claim.reviewed_at)
  const vById = new Map((vehicles || []).map((v) => [v.id, v]))
  const cById = new Map((cards || []).map((c) => [c.id, c]))
  const fleet = (l) => l.payment === 'fleet_card' && l.line_kind !== 'reload'
  const total = lines.filter((l) => !fleet(l)).reduce((s, l) => s + Number(l.amount || 0), 0)
  const fleetTotal = lines.filter(fleet).reduce((s, l) => s + Number(l.amount || 0), 0)
  const allTotal = total + fleetTotal
  const rm = (v) => v.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const no = padNo(claim)
  const contact = [company.phone && `Tel: ${company.phone}`, company.fax && `Fax: ${company.fax}`, company.email && `Email: ${company.email}`]
    .filter(Boolean)
    .join('    ')

  // Ref No.: the vehicle no., or the fleet card no. for a reload
  const ref = (l) =>
    l.line_kind === 'reload' ? `Reload fleet card · ${cById.get(l.card_id)?.card_no || '—'}` : l.vehicle_id ? vehicleLabel(vById.get(l.vehicle_id)) : '—'
  // "Diesel - Petronas Senai": what was bought and where
  const describe = (l) => {
    if (l.line_kind === 'reload') return `Reload fleet card${l.station ? esc(' (' + l.station + ')') : ''}`
    const what = [l.description, l.station].filter(Boolean).join(' - ')
    const card = fleet(l) && l.card_id && cById.get(l.card_id)?.card_no
    return `${esc(what || '—')}${fleet(l) && card ? ` · card ${esc(card)}` : ''}`
  }

  const rows = lines
    .map(
      (l, i) => `
      <tr>
        <td class="c">${i + 1}</td>
        <td style="white-space:nowrap">${esc(day(l.fill_date))}</td>
        <td><table class="dt"><tr><td class="k">Receipt no.</td><td class="k">:</td><td class="wrap">${esc(l.receipt_no || '—')}</td></tr><tr><td class="k">Ref no.</td><td class="k">:</td><td>${esc(ref(l))}</td></tr><tr><td class="k">Description</td><td class="k">:</td><td>${describe(l)}</td></tr></table>${l.bill_to_company_id && billTo(l.bill_to_company_id) ? `<span class="remark">Bill to: ${esc(billTo(l.bill_to_company_id))}</span>` : ''}${l.remark ? `<span class="remark">Remark: ${esc(l.remark)}</span>` : ''}</td>
        <td class="r">${l.litres != null ? Number(l.litres).toFixed(3) : '—'}</td>
        <td class="r">${Number(l.amount || 0).toFixed(2)}${linePrice(l) ? `<span class="remark">${linePrice(l)} RM/L</span>` : ''}</td>
        <td class="r">${fleet(l) ? '0.00' : Number(l.amount || 0).toFixed(2)}</td>
        <td>${fleet(l) ? 'Fleet card' : 'Cash'}${isSubsidisedFill(l) ? '<span class="remark">KPDN subsidy</span>' : ''}</td>
      </tr>`
    )
    .join('')

  // every file of every row (a row can hold several receipts, e.g. a top-up reloaded in goes)
  const receipts = lines.flatMap((l, i) => {
    const pics = images[l.id] || []
    return pics.map(
      (src, k) =>
        `<td><img src="${esc(src)}" alt="Receipt ${i + 1}" /><div class="cap">Receipt ${i + 1}${pics.length > 1 ? ` (${k + 1}/${pics.length})` : ''} · ${esc(day(l.fill_date))} · RM ${Number(l.amount || 0).toFixed(2)}</div></td>`
    )
  })
  const receiptRows = []
  for (let i = 0; i < receipts.length; i += 2) receiptRows.push(`<tr>${receipts[i]}${receipts[i + 1] || '<td></td>'}</tr>`)

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Fuel claim ${esc(no)} - ${esc(claimantName)}</title>
<style>${CSS}</style>
</head>
<body>
<table class="page">
<thead><tr><td></td></tr></thead>
<tfoot><tr><td></td></tr></tfoot>
<tbody><tr><td>
  <div class="head">
    <div class="name">${esc(company.name)}</div>
    ${company.registration_no ? `<div class="reg">${esc(company.registration_no)}</div>` : ''}
    ${company.address ? `<div class="line">${esc(company.address)}</div>` : ''}
    ${contact ? `<div class="line">${esc(contact)}</div>` : ''}
  </div>
  <div class="title">Fuel claim form</div>
  <table class="meta">
    <tr><td class="k">Name</td><td>${esc(claimantName)}</td></tr>
    ${no ? `<tr><td class="k">Claim No.</td><td>${esc(no)}</td></tr>` : ''}
    <tr><td class="k">Created Date</td><td>${esc(day(claim.submitted_on || claim.fill_date))}</td></tr>
  </table>
  <table class="lines">
    <colgroup>
      <col style="width:5%" /><col style="width:11%" /><col />
      <col style="width:9%" /><col style="width:13%" /><col style="width:12%" /><col style="width:12%" />
    </colgroup>
    <thead>
      <tr>
        <th>No.</th><th>Receipt Date</th><th>Detail</th>
        <th>Litre</th><th>Amount (RM)</th><th>Claimable (RM)</th><th>Payment Method</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="7" class="c">No receipt on this claim.</td></tr>'}
    </tbody>
  </table>
  <table class="sum"><tr><td>
    <div class="box"><table>
      ${fleetTotal ? `<tr class="sub"><td>Total fuel (RM)</td><td class="r">${rm(allTotal)}</td></tr><tr class="sub"><td>Less fleet card (RM)</td><td class="r">(${rm(fleetTotal)})</td></tr>` : ''}
      <tr><td>TOTAL PAYABLE (RM)</td><td class="r">${rm(total)}</td></tr>
    </table></div>
  </td></tr></table>
  ${claim.notes ? `<div class="notes">Notes: ${esc(claim.notes)}</div>` : ''}
  <table class="sign">
    <tr><td class="label">Prepared By:</td><td class="label">Approved By:</td></tr>
    <tr><td class="space"></td><td class="space"></td></tr>
    <tr><td><div class="line">${esc(claimantName)}</div></td><td><div class="line">${esc(approverName)}</div></td></tr>
    <tr><td class="role">Claimant</td><td class="role">Department Head</td></tr>
    <tr><td class="date">Submitted: ${esc(day(claim.submitted_on || claim.fill_date))}</td><td class="date">Date approved: ${approved ? esc(day(claim.reviewed_at.slice(0, 10))) : ''}</td></tr>
  </table>
  ${
    receiptRows.length
      ? `<div class="receipts"><h2>Receipts · Fuel claim ${esc(no)}</h2><table>${receiptRows.join('')}</table></div>`
      : ''
  }
</td></tr></tbody>
</table>
</body>
</html>`
}

/**
 * Open the print dialog for a claim, in place. Resolves once the dialog has
 * been shown (Chrome and Firefox: once it closes). Cash and fleet-card lines
 * are all printed (fleet card marked, not in the total payable).
 */
export async function printClaim({ company, claim, lines, vehicles, cards, claimantName, companies = [] }) {
  const cash = lines || []
  const images = {}
  await Promise.all(
    cash.map(async (l) => {
      // the row's first receipt and its more receipts, each as a picture (a PDF: its pages)
      const paths = [l.receipt_path, ...(l.more_receipts || [])].filter(Boolean)
      const pics = await Promise.all(
        paths.map(async (p) => (/\.pdf$/i.test(p) ? receiptPdfImages(p, 3) : receiptUrl(p).then((u) => (u ? [u] : []), () => [])))
      )
      if (pics.flat().length) images[l.id] = pics.flat()
    })
  )
  // The approver (Department Head) once the claim is approved: name from the people list
  let approverName = ''
  if (['approved', 'paid'].includes(claim.status) && claim.reviewed_by) {
    const people = await listPeople(company.id).catch(() => [])
    const p = people.find((x) => x.user_id === claim.reviewed_by)
    approverName = p ? personLabel(p) : ''
  }
  const html = claimFormHtml({ company, claim, lines: cash, vehicles, cards, claimantName, approverName, images, companies })
  return printHtml(html)
}
