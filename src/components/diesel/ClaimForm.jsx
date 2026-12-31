import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Card } from '../ui.jsx'
import { IconBuilding, IconNotebook, IconPaperclip, IconPlus, IconTrash } from '../icons.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { F, inputCls, opt } from './shared.jsx'
import {
  fleetRecordsBetween,
  PAYMENTS,
  PAYMENT_NOTE,
  cardLabel,
  compressReceipt,
  createClaimWithLines,
  handOverClaim,
  deleteClaim,
  getTopup,
  regKey,
  topupNo,
  notifyClaim,
  openReceipt,
  isReload,
  MAX_ROW_FILES,
  receiptDupes,
  receiptKey,
  removeReceipt,
  updateClaimWithLines,
  uploadReceipt,
  vehicleLabel
} from '../../lib/diesel.js'
import { scanReceipt } from '../../lib/ocr.js'
import { money, num, today } from '../../lib/format.js'
import { viewFile, viewerOpen } from '../../lib/fileViewer.js'

// New / edit fuel claim: a header (created date, company, claimant, totals,
// drag & drop for receipts), then one row per receipt. A dropped file becomes
// a row, is read for a draft of the figures, and is attached to that row; rows
// can also be typed by hand. Payable = cash rows only; fleet-card rows are
// recorded for litres / cost but are not paid back.
// Dropped files first fill the rows that have no receipt yet (e.g. the reload
// row of a top-up claim), then make new rows; each row's Attachment box takes a
// dropped file too. A TOP-UP CLAIM (made from an approved top-up request) can
// only be submitted when its reload row is exactly the approved amount.
// A row can also be a FLEET CARD RELOAD (chosen in the vehicle box): the
// person topped up a fleet card with cash and claims that amount back. It has
// a card instead of a vehicle, no litres, and is always payable.
// No wrong-company warnings: a receipt (e.g. a fleet card of another company) may be claimed in any company.
// COMPANY of a claim: always the company chosen in the top bar; the claim shows only there.
const fuelWord = (v) => (v?.fuel_type === 'petrol' ? 'Petrol' : 'Diesel')
const CLAIM_WORD = { draft: 'Draft', pending: 'Pending approval', recorded: 'Recorded', approved: 'Approved', paid: 'Paid' }
const blankLine = (mine) => ({
  key: Math.random().toString(36).slice(2),
  fill_date: today(),
  line_kind: 'fill',
  card_id: '',
  vehicle_id: mine?.id || '',
  litres: '',
  unit_price: '',
  pump_price: '', // fleet card (KPDN subsidised): the printed pump price, reference only
  amount: '',
  payment: 'cash',
  subsidised: false,
  receipt_no: '',
  station: '',
  description: fuelWord(mine), // the fuel product
  remark: '',
  receipt_path: '',
  file: null,
  more: [], // more receipt files on the row: { key, path } (saved) or { key, file } (new)
  scan: null
})
const fileKey = () => Math.random().toString(36).slice(2)

// An input with its unit printed inside the box (right, or left for RM).
// A fleet card fill-up = KPDN subsidised diesel: its RM/L is the amount ÷ litres, not the pump price.
const subsidisedLine = (l) => !isReload(l) && l.payment === 'fleet_card'
function subsidisedPrice(litres, amount) {
  const L = Number(litres)
  const A = Number(amount)
  return L > 0 && A > 0 ? (Math.round((A / L) * 1000) / 1000).toFixed(3) : ''
}

function Unit({ unit, left, children }) {
  return (
    <div className="relative">
      {children}
      <span className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400 ${left ? 'left-3' : 'right-3'}`}>{unit}</span>
    </div>
  )
}

export function ClaimForm({ company, user, vehicles, cards = [], claim, lines: initialLines, people = null, onSaved, onCancel }) {
  // Name: the user's own; an admin (people given) may choose another person, e.g. a driver who is away
  const owner = claim?.claimant_id || user.id // whose claim it is now
  const [forId, setForId] = useState(owner)
  const forOther = forId !== owner // new claim for another person, or a claim moved to another person on edit
  // Vehicle list: the vehicles this person drives (Machinery Profile →
  // drivers), whichever company they belong to, plus the general-use vehicles
  // of this company and those of other companies shared with it (Machinery
  // Profile → "Also for fuel claims of"); a vehicle already on the claim stays
  // listed. Own vehicle of this company first, so a new row starts with it.
  const drives = (v) => Boolean(v.driver_ids?.includes(forId) || v.driver_id === forId)
  // Active and Insurance-only vehicles (HQ cars are often Insurance only); not Inactive ones.
  const inUse = (v) => (v.status ? v.status !== 'inactive' : v.is_active)
  // a general car of this company, or one of another company shared with this company
  const sharedHere = (v) => !v.other_company || Boolean(v.general_company_ids?.includes(company.id))
  const rank = (v) => (drives(v) ? (v.other_company ? 1 : 0) : 2)
  const usable = useMemo(
    () =>
      vehicles
        .filter((v) => (inUse(v) && (drives(v) || (v.general_use && sharedHere(v)))) || initialLines?.some((l) => l.vehicle_id === v.id))
        .sort((a, b) => rank(a) - rank(b)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vehicles, initialLines, user.id, company.id]
  )
  const mine = usable.find(drives)
  const [submittedOn, setSubmittedOn] = useState(claim?.submitted_on || claim?.fill_date || today())
  const [lines, setLines] = useState(() =>
    initialLines?.length
      ? initialLines.map((l) => ({
          ...blankLine(mine),
          ...l,
          line_kind: l.line_kind || 'fill',
          card_id: l.card_id || '',
          vehicle_id: l.vehicle_id || '',
          litres: l.litres ?? '',
          unit_price: l.unit_price ?? '',
          pump_price: l.pump_price ?? '',
          amount: l.amount ?? '',
          receipt_no: l.receipt_no || '',
          station: l.station || '',
          description: l.description || (l.remark && /^(diesel|petrol)/i.test(l.remark) ? l.remark : '') || '',
          remark: l.remark && !/^(diesel|petrol)/i.test(l.remark) ? l.remark : '',
          receipt_path: l.receipt_path || '',
          more: (l.more_receipts || []).map((path) => ({ key: fileKey(), path })),
          key: l.id
        }))
      : [blankLine(mine)]
  )
  // Bill to: the companies this person may open in Fuel Manage (one per receipt), not the claim's own
  // company (empty = charged to it); a row saved before with its own company keeps it listed
  const { companies, allCompanies } = useCompany()
  const billCos = useMemo(
    () => (companies || []).filter((c) => c.is_active !== false && c.diesel_enabled).sort((a, b) => (a.short_name || a.name).localeCompare(b.short_name || b.name)),
    [companies]
  )
  const coName = (id) => {
    const c = (allCompanies || companies || []).find((x) => x.id === id)
    return c ? c.short_name || c.name : 'Company'
  }
  const [textOpen, setTextOpen] = useState({}) // row key → remark box opened by the note button
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [rowDrag, setRowDrag] = useState(null) // key of the row a file is dragged over
  // Top-up claim: the approved request (its card and amount)
  const [topup, setTopup] = useState(null)
  useEffect(() => {
    let live = true
    if (claim?.topup_request_id) getTopup(claim.topup_request_id).then((t) => live && setTopup(t))
    return () => {
      live = false
    }
  }, [claim?.topup_request_id])
  const topupRow = topup ? lines.find((l) => isReload(l) && l.card_id === topup.card_id) : null
  const sameAmount = (a, b) => Math.round(Number(a || 0) * 100) === Math.round(Number(b || 0) * 100)
  const topupOk = !topup || Boolean(topupRow && sameAmount(topupRow.amount, topup.amount))
  const fileInput = useRef(null)
  // every vehicle of the company (a receipt can be for someone else's car, found with the search)
  // + vehicles of other companies picked with the search (only those where I have Fuel Manage access)
  const [found, setFound] = useState({})
  const vById = useMemo(() => Object.fromEntries([...vehicles, ...Object.values(found)].map((v) => [v.id, v])), [vehicles, found])
  // anyone else's vehicle (also one already on this claim): found with the search
  const others = useMemo(
    () =>
      vehicles.filter((v) => {
        const onClaim = initialLines?.some((l) => l.vehicle_id === v.id)
        return !drives(v) && !v.general_use && (v.other_company ? onClaim : inUse(v) || onClaim)
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vehicles, initialLines, user.id]
  )

  const update = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const remove = (key) => setLines((ls) => ls.filter((l) => l.key !== key))
  const addRow = () => setLines((ls) => [...ls, blankLine(mine)])

  // Keep litres × unit price = amount in step when two of them are typed.
  // RM amounts are kept to 2 decimals, litres and the unit price to 3 (a receipt prints
  // 56.582 L; the database keeps 3). Rounding happens on autofill, on leaving the box and on
  // save. Litres are never worked out from the other boxes and are not padded with zeros:
  // what was typed or read stays (56.582 stays 56.582, 56.5 stays 56.5).
  const DP = { litres: 3, unit_price: 3, pump_price: 3, amount: 2 }
  const fixDp = (field, value) => {
    if (value === '' || value == null) return ''
    const n = Number(value)
    if (!Number.isFinite(n)) return ''
    const f = 10 ** DP[field]
    const r = Math.round(n * f) / f
    return field === 'litres' ? String(r) : r.toFixed(DP[field])
  }
  const blurNumber = (l, field) => {
    const v = fixDp(field, l[field])
    if (v !== l[field]) setNumber(l, field, v)
  }
  const setNumber = (l, field, value) => {
    const patch = { [field]: value }
    if (subsidisedLine(l)) {
      // Fleet card (KPDN subsidy): litres and amount come from the receipt; the
      // subsidised RM/L = amount ÷ litres. The pump price is only kept for reference.
      if (field === 'litres' || field === 'amount') patch.unit_price = subsidisedPrice(field === 'litres' ? value : l.litres, field === 'amount' ? value : l.amount)
      return update(l.key, patch)
    }
    const L = field === 'litres' ? Number(value) : Number(l.litres)
    const P = field === 'unit_price' ? Number(value) : Number(l.unit_price)
    const A = field === 'amount' ? Number(value) : Number(l.amount)
    if (field !== 'amount' && L > 0 && P > 0) patch.amount = (Math.round(L * P * 100) / 100).toFixed(2)
    else if (field === 'amount' && L > 0 && A > 0 && !l.unit_price) patch.unit_price = (Math.round((A / L) * 1000) / 1000).toFixed(3)
    update(l.key, patch)
  }
  // The vehicle box also lists the fleet cards: picking one makes the row a reload.
  const RELOAD_DESC = 'Fleet card reload'
  const setVehicle = (l, value, picked) => {
    if (value.startsWith('card:'))
      return update(l.key, { line_kind: 'reload', card_id: value.slice(5), vehicle_id: '', litres: '', unit_price: '', payment: 'cash', subsidised: false, description: RELOAD_DESC })
    if (picked?.other_company) setFound((f) => ({ ...f, [picked.id]: picked }))
    const v = vById[value] || picked
    const generic = l.description === 'Diesel' || l.description === 'Petrol' || l.description === RELOAD_DESC || !l.description
    update(l.key, { line_kind: 'fill', card_id: '', vehicle_id: value, ...(generic ? { description: fuelWord(v) } : {}) })
  }
  const vehicleValue = (l) => (isReload(l) ? `card:${l.card_id}` : l.vehicle_id)
  // Fleet card = KPDN subsidised diesel; cash at the pump = non-subsidised.
  // To fleet card: the unit price becomes amount ÷ litres (a typed price is kept as the pump price);
  // back to cash: the pump price, if any, becomes the unit price again (litres × unit price = amount).
  const setPayment = (l, payment) => {
    if (payment === 'fleet_card' && !isReload(l))
      return update(l.key, { payment, subsidised: true, pump_price: l.pump_price || l.unit_price || '', unit_price: subsidisedPrice(l.litres, l.amount) })
    return update(l.key, { payment, subsidised: payment === 'fleet_card', ...(l.payment === 'fleet_card' && l.pump_price ? { unit_price: l.pump_price } : {}), pump_price: '' })
  }

  // Receipt files: one row per file, read for a draft, attached to the row.
  const readable = (f) => f.type.startsWith('image/') || f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
  async function addFiles(fileList) {
    const files = [...fileList].filter(Boolean)
    if (!files.length) return
    // a top-up claim has one row, the reload: every receipt dropped goes on it (reloaded in two goes = two files)
    if (topupRow) return attach(topupRow, files)
    // rows still without a receipt get the files first (the top-up reload row first), then new rows
    const empty = lines.filter((l) => !l.file && !l.receipt_path).sort((a, b) => Number(b === topupRow) - Number(a === topupRow))
    const filled = files.slice(0, empty.length).map((file, i) => ({ ...empty[i], file, scan: readable(file) ? 'scanning' : null }))
    const fresh = files.slice(empty.length).map((file) => ({ ...blankLine(mine), file, scan: readable(file) ? 'scanning' : null }))
    const byKey = new Map(filled.map((r) => [r.key, r]))
    setLines((ls) => [...ls.map((l) => byKey.get(l.key) || l), ...fresh])
    for (const row of [...filled, ...fresh]) if (row.scan === 'scanning') await readRow(row)
  }
  // Files chosen or dropped on one row's Attachment box: the first file of an empty row is its
  // receipt (read for the figures); a row that has a receipt already takes them as MORE files
  // (e.g. a top-up reloaded in two or three goes: each receipt's RM is added to the row).
  async function attach(l, list) {
    const files = [...(list || [])].filter(Boolean)
    if (!files.length) return
    let row = lines.find((x) => x.key === l.key) || l
    if (!row.file && !row.receipt_path) {
      const file = files.shift()
      row = { ...row, file, scan: readable(file) ? 'scanning' : null }
      update(l.key, { file, scan: row.scan })
      if (row.scan === 'scanning') await readRow(row)
    }
    const room = MAX_ROW_FILES - 1 - (row.more || []).length
    if (files.length > room) setError(`A row takes up to ${MAX_ROW_FILES} files.`)
    for (const file of files.slice(0, Math.max(room, 0))) {
      setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, more: [...(x.more || []), { key: fileKey(), file }] } : x)))
      if (readable(file)) await readMore(l.key, file)
    }
  }
  // take a file off a row: the first one is replaced by the next (if any)
  const dropFile = (l, key) => {
    if (key !== 'first') return update(l.key, { more: (l.more || []).filter((m) => m.key !== key) })
    const [next, ...rest] = l.more || []
    update(l.key, { file: next?.file || null, receipt_path: next?.path || '', more: rest })
  }

  // One more receipt of a row: a reload row adds its RM and receipt no. to the row's; any other
  // row only fills what is still empty.
  async function readMore(key, file) {
    update(key, { scan: 'scanning' })
    const small = file.type.startsWith('image/') ? await compressReceipt(file) : file
    const draft = await scanReceipt(small).catch(() => ({}))
    setLines((ls) =>
      ls.map((l) => {
        if (l.key !== key) return l
        if (!isReload(l)) return { ...l, ...keepTyped(l, { scan: 'done', ...(draft.station ? { station: draft.station } : {}) }) }
        const nos = [l.receipt_no, draft.receipt_no].filter(Boolean)
        return {
          ...l,
          scan: 'done',
          ...(draft.amount ? { amount: fixDp('amount', (Number(l.amount) || 0) + Number(draft.amount)) } : {}),
          ...(draft.receipt_no && !String(l.receipt_no || '').includes(draft.receipt_no) ? { receipt_no: nos.join(' / ').slice(0, 60) } : {})
        }
      })
    )
  }

  // What the person typed on a row is never replaced by what is read from a receipt (top Drag & Drop
  // or the row's Attachment box): only empty boxes are filled. A box filled by an earlier reading
  // (row.auto, unchanged since) can be filled again by the next file. The date counts as typed once it
  // is not today any more, the description once it is not just Diesel / Petrol, the payment once it is
  // not the default Cash or the row already has typed litres / RM.
  const GENERIC_DESC = ['Diesel', 'Petrol', 'Fleet card reload', '']
  function typedOn(row, k) {
    const v = row[k]
    if (row.auto && k in row.auto && row.auto[k] === v) return false
    if (k === 'fill_date') return Boolean(v) && v !== today()
    if (k === 'description') return !GENERIC_DESC.includes(v || '')
    if (k === 'payment' || k === 'subsidised') return row.payment !== 'cash' || typedOn(row, 'amount') || typedOn(row, 'litres')
    if (k === 'unit_price' || k === 'pump_price') return v !== '' && v != null && !(row.auto && k in row.auto)
    return v !== '' && v != null && v !== false
  }
  function keepTyped(row, patch) {
    const out = {}
    for (const [k, v] of Object.entries(patch)) if (k === 'scan' || !typedOn(row, k)) out[k] = v
    const next = { ...row, ...out }
    // a fleet card row: its RM/L always follows the litres and RM that stay on the row
    if (!isReload(next) && next.payment === 'fleet_card' && ('litres' in out || 'amount' in out || 'payment' in out))
      out.unit_price = subsidisedPrice(next.litres, next.amount)
    const auto = { ...(row.auto || {}) }
    for (const [k, v] of Object.entries(out)) if (k !== 'scan') auto[k] = v
    return { ...out, auto }
  }

  // the reading is applied to the row as it is NOW (the person may have typed while it was read)
  const fillRead = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...keepTyped(l, patch) } : l)))

  // Read one row's file and fill the draft figures (never replaces what the person typed).
  async function readRow(row) {
    update(row.key, { scan: 'scanning' })
    const small = row.file.type.startsWith('image/') ? await compressReceipt(row.file) : row.file
    const draft = await scanReceipt(small)
    // A reload row keeps its card: only the date, amount, receipt no. and station are read
    if (isReload(row))
      return fillRead(
        row.key,
        ({
          scan: 'done',
          ...(draft.fill_date ? { fill_date: draft.fill_date } : {}),
          ...(draft.amount ? { amount: fixDp('amount', draft.amount) } : {}),
          ...(draft.receipt_no ? { receipt_no: draft.receipt_no } : {}),
          ...(draft.station ? { station: draft.station } : {})
        })
      )
    const card = (draft.payment || row.payment) === 'fleet_card'
    const litres = draft.litres ? fixDp('litres', draft.litres) : row.litres
    // a fleet card row: no amount guessed from litres × pump price (the card is charged less)
    const amount = draft.amount && !(card && draft.amount_from_price) ? fixDp('amount', draft.amount) : row.amount
    fillRead(row.key, ({
      scan: 'done',
      ...(draft.fill_date ? { fill_date: draft.fill_date } : {}),
      ...(draft.litres ? { litres } : {}),
      ...(card
        ? { unit_price: subsidisedPrice(litres, amount), ...(draft.pump_price ? { pump_price: fixDp('pump_price', draft.pump_price) } : {}) } // pump price = the price printed, never amount ÷ litres
        : draft.unit_price ? { unit_price: fixDp('unit_price', draft.unit_price) } : {}),
      ...(amount !== row.amount ? { amount } : {}),
      ...(draft.receipt_no ? { receipt_no: draft.receipt_no } : {}),
      // The person's own vehicle (driver in Machinery Profile) when the row has none yet
      ...(!row.vehicle_id && !row.card_id && mine ? { vehicle_id: mine.id, ...(draft.product ? {} : { description: fuelWord(mine) }) } : {}),
      ...(draft.station ? { station: draft.station } : {}),
      ...(draft.product ? { description: draft.product } : {}),
      ...(draft.payment ? { payment: draft.payment, subsidised: draft.payment === 'fleet_card' } : {})
    }))
    // how sure the reading is (kept apart from the boxes): a receipt no. read off a picture is
    // always to be checked; a top-up receipt on a fill-up row is pointed out
    update(row.key, { read: { image: Boolean(draft.from_image), noBad: Boolean(draft.receipt_no_bad), setel: draft.receipt_kind === 'setel', reload: Boolean(draft.reload) }, checked: false })
  }

  // A box filled from the receipt stays highlighted until the person changes it or presses
  // "Checked" on the row.
  const isAuto = (l, k) => !l.checked && l.auto && k in l.auto && l.auto[k] !== '' && l.auto[k] != null && String(l.auto[k]) === String(l[k])
  const hi = (l, k) => (isAuto(l, k) ? ' !border-amber-400 !bg-amber-50 ring-2 ring-amber-200' : '')
  const AUTO_KEYS = ['fill_date', 'receipt_no', 'litres', 'unit_price', 'pump_price', 'amount', 'payment']
  const anyAuto = (l) => AUTO_KEYS.some((k) => isAuto(l, k))
  // the receipt no. was read off a picture and is still as read
  const noFromImage = (l) => Boolean(l.read?.image) && isAuto(l, 'receipt_no')

  // Fleet card rows against the station records (Fuel Records) of the same company and day:
  // a difference is pointed out before submitting; nothing is changed by itself.
  const cardDays = lines.filter((l) => subsidisedLine(l) && l.fill_date).map((l) => l.fill_date).sort()
  const daysKey = cardDays.length ? `${cardDays[0]}|${cardDays[cardDays.length - 1]}` : ''
  const [stationRecs, setStationRecs] = useState([])
  useEffect(() => {
    if (!daysKey) return setStationRecs([])
    let live = true
    const [a, b] = daysKey.split('|')
    fleetRecordsBetween(company.id, a, b).then((d) => live && setStationRecs(d))
    return () => {
      live = false
    }
  }, [daysKey, company.id])
  const recordCheck = (l) => {
    if (!subsidisedLine(l) || !l.fill_date || !(Number(l.litres) > 0)) return null
    const day = stationRecs.filter((u) => u.fill_date === l.fill_date && u.claim_line_id !== l.id)
    if (!day.length) return null
    const L = Number(l.litres)
    const A = Number(l.amount)
    const key = receiptKey(l.receipt_no)
    const same = day.find((u) => Math.abs(Number(u.litres) - L) < 0.0005)
    const said = (u) => `the fleet card record of that day says ${num(u.litres, 3, 3)} L, RM ${Number(u.amount || 0).toFixed(2)}${u.receipt_no ? `, receipt no. ${u.receipt_no}` : ''}`
    if (same) {
      const out = []
      if (A > 0 && Number(same.amount) > 0 && Math.abs(Number(same.amount) - A) > 0.01) out.push(`RM ${A.toFixed(2)} differs: ${said(same)}.`)
      if (same.receipt_no && key.length >= 4 && receiptKey(same.receipt_no) !== key) out.push(`Receipt no. differs: ${said(same)}. Check every character.`)
      const who = same.driver_id || same.named_driver_id
      if (who && who !== (claim?.claimant_id || user.id)) out.push('The fleet card record of that day with these litres is under another driver.')
      return out.length ? { text: out.join(' ') } : null
    }
    // no record with these litres: one with the same receipt no., or nearly the same litres, is the likely one
    const near = day.find((u) => key.length >= 4 && u.receipt_no && receiptKey(u.receipt_no) === key) || day.find((u) => Math.abs(Number(u.litres) - L) < 1)
    return near ? { text: `${num(L, 3, 3)} L differs: ${said(near)}. Check the litres on the receipt.` } : null
  }

  const total = lines.reduce((s, l) => s + (Number(l.amount) || 0), 0)
  const payable = lines.filter((l) => l.payment === 'cash').reduce((s, l) => s + (Number(l.amount) || 0), 0)
  const litres = lines.reduce((s, l) => s + (Number(l.litres) || 0), 0)
  const reading = lines.some((l) => l.scan === 'scanning')
  // Duplicate receipts: the same receipt no. twice on this claim, or already on
  // another claim of the company (migration 20270130). Submitting is blocked.
  const [dupes, setDupes] = useState([]) // rows from other claims
  const numsKey = lines.map((l) => receiptKey(l.receipt_no)).join('|')
  useEffect(() => {
    let live = true
    const t = setTimeout(() => {
      receiptDupes(company.id, lines.map((l) => l.receipt_no), claim?.id || null).then((d) => live && setDupes(d))
    }, 500)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [numsKey, company.id, claim?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const dupeOf = (l) => {
    const k = receiptKey(l.receipt_no)
    if (k.length < 4) return null
    const other = dupes.find((d) => receiptKey(d.receipt_no) === k)
    if (other)
      return `Already claimed: claim ${String(other.claim_no).padStart(3, '0')}${other.mine ? ' (yours)' : ` by ${other.claimant}`} · ${CLAIM_WORD[other.status] || other.status}`
    if (lines.filter((x) => receiptKey(x.receipt_no) === k).length > 1) return 'Same receipt no. twice on this claim'
    return null
  }
  const dupeRows = lines.filter(dupeOf)

  // The claim's company changed (the top bar, while the form is open): vehicles and fleet cards of the old company
  // come off the rows (a fill-up row goes back to my own car of the new company); the dates,
  // figures and attached files stay.
  const lastCo = useRef(company.id)
  useEffect(() => {
    if (lastCo.current === company.id) return
    lastCo.current = company.id
    // the new company's own vehicles, my own car and the general cars shared with it stay on the rows
    const own = new Set([...vehicles.filter((v) => !v.other_company), ...usable].map((v) => v.id))
    const cardIds = new Set(cards.map((c) => c.id))
    setLines((ls) =>
      ls.map((l) => {
        if (isReload(l)) return cardIds.has(l.card_id) ? l : { ...l, card_id: '' }
        if (own.has(l.vehicle_id)) return l
        return { ...l, vehicle_id: mine?.id || '', bill_to_company_id: l.bill_to_company_id === company.id ? '' : l.bill_to_company_id }
      })
    )
  }, [company.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // a fleet card (subsidised) fill-up costs LESS per litre than the pump price: a higher RM/L means
  // the RM is wrong (e.g. the pump amount and the subsidised amount added together)
  const priceCheck = (l) => {
    if (!subsidisedLine(l)) return null
    const pump = Number(l.pump_price)
    const per = Number(l.litres) > 0 && Number(l.amount) > 0 ? Number(l.amount) / Number(l.litres) : 0
    if (!(pump > 0 && per > pump + 0.005)) return null
    return { text: `RM ${Number(l.amount).toFixed(2)} is RM${per.toFixed(3)}/L, more than the pump price RM${pump.toFixed(3)}/L. A fleet card is charged the subsidised price: check the RM on the receipt.` }
  }
  const readCheck = (l) => {
    const out = []
    if (l.read?.reload && !isReload(l)) out.push('This looks like a top-up / reload receipt: choose the fleet card in the Vehicle box so it is claimed as a fleet card reload.')
    if (l.read?.noBad && isAuto(l, 'receipt_no')) out.push('The receipt no. does not fit the Setel format (8-4-4-4-12, only 0-9 and a-f): type it from the receipt.')
    else if (noFromImage(l)) out.push('The receipt no. was read off a picture: check every character against the receipt.')
    return out.map((text) => ({ text }))
  }
  const warnings = lines.flatMap((l, i) => [priceCheck(l), recordCheck(l), ...readCheck(l)].filter(Boolean).map((w) => ({ row: i + 1, ...w })))

  const valid =
    dupeRows.length === 0 &&
    topupOk &&
    lines.length > 0 &&
    lines.every((l) => l.fill_date && Number(l.amount) >= 0 && (isReload(l) ? l.card_id && Number(l.amount) > 0 : Number(l.amount) > 0 || Number(l.litres) > 0))
  // A draft may be half filled: any row with something in it (a photo, a date,
  // a figure); a reload row still needs its card. Blank dates save as today.
  const filled = (l) => Boolean(l.file || l.receipt_path || l.more?.length || Number(l.amount) > 0 || Number(l.litres) > 0 || l.receipt_no || l.station || l.vehicle_id)
  const draftValid = lines.some(filled) && lines.every((l) => !isReload(l) || l.card_id)

  // status: 'draft' (Save as draft) or 'pending' (Submit). A pending claim being edited stays pending.
  async function save(e, status = 'pending') {
    e?.preventDefault?.()
    const asDraft = status === 'draft' && draftable
    if (!(asDraft ? draftValid : valid) || busy) return
    // a receipt that looks like it is for another company: ask before it is submitted
    if (!asDraft && warnings.length && !window.confirm(`${warnings.map((w) => `Row ${w.row}: ${w.text}`).join('\n')}\n\nSubmit this claim anyway?`)) return
    setBusy(true)
    setError('')
    const uploaded = []
    try {
      const prepared = []
      for (const l of lines) {
        let receipt_path = l.receipt_path || ''
        if (l.file) {
          receipt_path = await uploadReceipt(company.id, user.id, l.file)
          uploaded.push(receipt_path)
          if (l.receipt_path) removeReceipt(l.receipt_path)
        }
        const more_receipts = []
        for (const m of l.more || []) {
          if (m.path) more_receipts.push(m.path)
          else if (m.file) {
            const path = await uploadReceipt(company.id, user.id, m.file)
            uploaded.push(path)
            more_receipts.push(path)
          }
        }
        // a row's first file taken off while more files stay: the next one becomes the first
        if (!receipt_path && more_receipts.length) receipt_path = more_receipts.shift()
        prepared.push({ ...l, company_id: company.id, receipt_path: receipt_path || null, more_receipts, id: l.id || undefined })
      }
      // A draft keeps its empty rows out, and blank figures as blanks.
      if (asDraft) {
        const kept = prepared.filter(filled)
        prepared.length = 0
        for (const l of kept)
          prepared.push({
            ...l,
            fill_date: l.fill_date || today(),
            amount: Number(l.amount) > 0 ? l.amount : 0,
            litres: Number(l.litres) > 0 ? l.litres : '',
            unit_price: Number(l.unit_price) >= 0 ? l.unit_price : '',
            pump_price: Number(l.pump_price) > 0 ? l.pump_price : ''
          })
      }
      const wasDraft = draftable // new, draft or recorded
      const next = claim && !wasDraft ? undefined : status // only a new claim, a draft or a recorded claim changes status here
      const header = { submitted_on: submittedOn, notes: claim?.notes || '', status: next, from: claim?.status }
      // for another person: saved as my draft with its receipts, then handed over (and submitted)
      const id = claim
        ? (await updateClaimWithLines(claim.id, header, prepared), claim.id)
        : await createClaimWithLines(company.id, user.id, forOther ? { ...header, status: 'draft' } : header, prepared)
      if (forOther && claim) await handOverClaim(id, forId, false) // edit: the claim moves, its status stays
      else if (forOther) {
        try {
          await handOverClaim(id, forId, status === 'pending')
        } catch (e) {
          await deleteClaim(id).catch(() => {}) // not handed over: no half-made claim left behind
          throw e
        }
      }
      // more files taken off a row: their files go too
      const kept = new Set(prepared.flatMap((l) => [l.receipt_path, ...(l.more_receipts || [])]))
      ;(initialLines || []).flatMap((l) => [l.receipt_path, ...(l.more_receipts || [])]).filter((p) => p && !kept.has(p)).forEach(removeReceipt)
      if ((!claim || wasDraft) && status === 'pending') notifyClaim(id) // email the approvers about the submitted claim
      onSaved(id, { handedOver: forOther })
    } catch (err) {
      uploaded.forEach(removeReceipt)
      setError(err.message || 'Could not save. Please try again.')
      setBusy(false)
    }
  }

  // New claim, a draft or a recorded claim: Save as draft / Submit claim. A pending claim: Save changes.
  // A recorded claim (fleet card only) or one edited after it: submitting sends it for approval.
  const draftable = !claim || ['draft', 'recorded'].includes(claim.status)
  // fleet card fill-ups only (nothing to pay back): a record, never an approval
  const payBack = lines.some((l) => l.payment === 'cash' || l.line_kind === 'reload')
  const reapprove = claim && (claim.status === 'recorded' || claim.resubmitted) && payBack
  const buttons = (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
      {draftable && (
        <Button type="button" variant="secondary" disabled={busy || !draftValid || reading} onClick={(e) => save(e, 'draft')}>
          {busy ? 'Saving…' : 'Save as draft'}
        </Button>
      )}
      <Button type="submit" disabled={busy || !valid || reading}>
        {busy ? 'Saving…' : reading ? 'Reading receipts…' : draftable ? (reapprove ? 'Resubmit for approval' : 'Submit claim') : 'Save changes'}
      </Button>
    </div>
  )

  const cell = `${inputCls} h-9 px-2 text-sm`
  const tall = `${inputCls} h-[78px] px-2 text-sm` // two lines tall, same as date + receipt no.

  return (
    <form onSubmit={save} className="space-y-4">
      {error && <p className="rounded-lg bg-red-100 p-2.5 text-sm text-red-700">{error}</p>}
      {reapprove && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          This claim was already recorded. After you change it, <b>Resubmit for approval</b> sends it to your approver again. You can also save it as a draft first.
        </p>
      )}
      {dupeRows.length > 0 && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          <b>Duplicate receipt:</b> {dupeRows.map((l) => `${l.receipt_no} (${dupeOf(l)})`).join('; ')}. A receipt can be claimed only once: remove it or correct the receipt no. You can still save as a draft.
        </p>
      )}
      {warnings.length > 0 && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <b>Please check:</b>
          <ul className="mt-0.5 list-disc pl-5">
            {warnings.map((w, i) => (
              <li key={i}>
                Row {w.row}: {w.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      {buttons}
      {topup && !topupOk && (
        <p className="rounded-xl bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          Top-up claim for request <b>{topupNo(topup)}</b>: approved <b>{money(topup.amount)}</b>.{' '}
          {topupOk
            ? 'The reload matches the approved amount.'
            : topupRow
              ? `The reload receipt must be ${money(topup.amount)} (now ${money(Number(topupRow.amount) || 0)}). Attach the matching receipt or correct the amount.`
              : 'Keep the fleet card reload row for this card.'}
        </p>
      )}

      {/* Header */}
      <Card className="p-4 sm:p-5">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
          <div className="grid gap-3 sm:grid-cols-3">
            <F label="Created date">
              <input type="date" required max={today()} value={submittedOn} onChange={(e) => setSubmittedOn(e.target.value)} className={inputCls} />
            </F>
            <F label="Company">
              <input value={company.name} disabled className={inputCls} />
            </F>
            <F label="Name" hint={forOther ? 'Submitted for this person: the claim goes to their claims' : null}>
              {people ? (
                <select value={forId} onChange={(e) => setForId(e.target.value)} className={inputCls}>
                  <option value={user.id}>{user.fullName || user.email} (me)</option>
                  {owner !== user.id && !people.some((p) => p.user_id === owner) && <option value={owner}>Current claimant</option>}
                  {[...people]
                    .filter((p) => p.user_id !== user.id)
                    .sort((a, b) => (a.full_name || a.email || '').localeCompare(b.full_name || b.email || ''))
                    .map((p) => (
                      <option key={p.user_id} value={p.user_id}>
                        {p.full_name || p.email}
                      </option>
                    ))}
                </select>
              ) : (
                <input value={user.fullName || user.email} disabled className={inputCls} />
              )}
            </F>
            <F label="Total amount">
              <input value={money(total)} disabled className={`${inputCls} font-semibold`} />
            </F>
            <F label="Payable amount" hint="Cash receipts and fleet card reloads">
              <input value={money(payable)} disabled className={`${inputCls} font-bold text-brand-dark`} />
            </F>
            <F label="Total litres">
              <input value={`${num(litres, 3, 3)} L`} disabled className={inputCls} />
            </F>
          </div>
          {/* Drag & drop */}
          <div
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(false)
              addFiles(e.dataTransfer.files)
            }}
            className={`flex min-h-[120px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 text-center transition ${
              dragOver ? 'border-brand bg-brand-light' : 'border-brand/40 bg-brand-light/40 hover:border-brand'
            }`}
          >
            <input ref={fileInput} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => addFiles(e.target.files)} />
            <p className="font-display text-lg font-extrabold tracking-tight text-brand-dark">Drag &amp; Drop</p>
            <p className="mt-1 text-xs text-slate-500">Files for autofill</p>
            <p className="mt-0.5 text-xs font-semibold text-brand-dark">Drag &gt;2 file sekali, jangan takut!</p>
          </div>
        </div>
      </Card>

      {/* Rows: every cell is two lines tall so the columns line up */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1320px] text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="w-10 px-3 py-2.5">#</th>
                <th className="w-60 px-2 py-2.5" title="Vehicle no., or the fleet card no. for a reload">Ref No.</th>
                <th className="w-44 px-2 py-2.5">Receipt</th>
                <th className="w-40 px-2 py-2.5">Description</th>
                <th className="w-40 px-2 py-2.5">Fuel</th>
                <th className="w-36 px-2 py-2.5 text-right">Total fuel expenses</th>
                <th className="w-36 px-2 py-2.5 text-right">Claim payable amount</th>
                <th className="w-40 px-2 py-2.5">Payment method</th>
                <th className="w-44 px-2 py-2.5">Remark</th>
                <th className="w-16 px-2 py-2.5 text-center" title="Attached receipts">Files</th>
                <th className="w-12 px-2 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map((l, i) => {
                const payableLine = l.payment === 'cash' ? Number(l.amount) || 0 : 0
                return (
                  <tr key={l.key} className={l.scan === 'scanning' ? 'bg-amber-50/40' : ''}>
                    <td className="px-3 py-3 align-top pt-4 font-semibold text-slate-500">{i + 1}</td>
                    <td className="px-2 py-3">
                      <VehiclePick
                        value={vehicleValue(l)}
                        onChange={(v, picked) => setVehicle(l, v, picked)}
                        mine={usable.filter(drives)}
                        general={usable.filter((v) => !drives(v) && v.general_use)}
                        others={others}
                        cards={cards}
                        vById={vById}
                        className={`${tall} tracking-wide ${isReload(l) ? 'font-semibold text-emerald-700' : ''}`}
                      />
                    </td>
                    <td className="px-2 py-3">
                      <div className="space-y-1.5">
                        <input type="date" required max={today()} value={l.fill_date} onChange={(e) => update(l.key, { fill_date: e.target.value })} className={`${cell}${hi(l, 'fill_date')}`} title="Receipt date" />
                        <input
                          value={l.receipt_no}
                          maxLength={60}
                          placeholder="Receipt no."
                          onChange={(e) => update(l.key, { receipt_no: e.target.value })}
                          className={`${cell} ${dupeOf(l) ? '!border-red-500 !bg-red-50' : ''}${dupeOf(l) ? '' : hi(l, 'receipt_no')}`}
                          title={dupeOf(l) || (noFromImage(l) ? 'Read off a picture: check every character' : 'Receipt no.')}
                        />
                        {dupeOf(l) && <p className="max-w-[11rem] text-[10px] font-semibold leading-tight text-red-600">{dupeOf(l)}</p>}
                        {!dupeOf(l) && noFromImage(l) && <p className="max-w-[11rem] text-[10px] font-semibold leading-tight text-amber-700">{l.read?.noBad ? 'Not a valid Setel no.: type it from the receipt' : 'Read from a picture: check every character'}</p>}
                        {anyAuto(l) && (
                          <button type="button" onClick={() => update(l.key, { checked: true })} className="inline-flex h-6 items-center rounded-md border border-amber-300 bg-amber-50 px-2 text-[10px] font-bold text-amber-800 hover:bg-amber-100" title="I checked the highlighted boxes against the receipt">
                            ✓ Checked
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-3">
                      <textarea value={l.description} maxLength={120} placeholder="Diesel / Petrol" onChange={(e) => update(l.key, { description: e.target.value })} className={`${tall} resize-none py-2`} title="Description" />
                    </td>
                    <td className="px-2 py-3">
                      <div className="space-y-1.5">
                        <Unit unit="L">
                          <input type="number" inputMode="decimal" min="0" step="any" placeholder={isReload(l) ? '—' : 'Litre'} disabled={isReload(l)} value={l.litres} onChange={(e) => setNumber(l, 'litres', e.target.value)} onBlur={() => blurNumber(l, 'litres')} className={`${cell} pr-8 text-right${hi(l, 'litres')}`} title="Litres (up to 3 decimals, as on the receipt)" />
                        </Unit>
                        {subsidisedLine(l) ? (
                          <>
                            <Unit unit="RM/L">
                              <input value={l.unit_price} readOnly tabIndex={-1} placeholder="Amount ÷ litres" className={`${cell} cursor-default bg-emerald-50/60 pr-12 text-right`} title="Subsidised RM/L = Amount ÷ Litres (worked out, not typed)" />
                            </Unit>
                            <p className="-mt-1 text-right text-[10px] font-medium text-emerald-700">Subsidised RM/L</p>
                            <Unit unit="RM/L">
                              <input type="number" inputMode="decimal" min="0" step="any" placeholder="Pump price" value={l.pump_price} onChange={(e) => setNumber(l, 'pump_price', e.target.value)} onBlur={() => blurNumber(l, 'pump_price')} className={`${cell} pr-12 text-right text-slate-500${hi(l, 'pump_price')}`} title="Pump price printed on the receipt (reference only, not used in any sum)" />
                            </Unit>
                            {priceCheck(l) && <p className="max-w-[9rem] text-right text-[10px] font-semibold leading-tight text-amber-700">RM/L above the pump price: check the RM</p>}
                          </>
                        ) : (
                          <Unit unit="RM/L">
                            <input type="number" inputMode="decimal" min="0" step="any" placeholder={isReload(l) ? '—' : 'Unit price'} disabled={isReload(l)} value={l.unit_price} onChange={(e) => setNumber(l, 'unit_price', e.target.value)} onBlur={() => blurNumber(l, 'unit_price')} className={`${cell} pr-12 text-right${hi(l, 'unit_price')}`} title="Unit price" />
                          </Unit>
                        )}
                      </div>
                    </td>
                    <td className="relative px-2 py-3">
                      <Unit unit="RM" left>
                        <input type="number" inputMode="decimal" min="0" step="any" value={l.amount} onChange={(e) => setNumber(l, 'amount', e.target.value)} onBlur={() => blurNumber(l, 'amount')} className={`${tall} pl-10 text-right font-semibold ${l === topupRow && !topupOk ? 'border-red-400 ring-2 ring-red-200' : ''}${hi(l, 'amount')}`} title="Total fuel expenses" />
                      </Unit>
                      {l === topupRow && (
                        <p className={`absolute inset-x-2 top-[calc(50%+42px)] text-right text-[11px] font-medium leading-tight ${topupOk ? 'text-emerald-700' : 'text-red-600'}`}>Approved {money(topup.amount)}</p>
                      )}
                    </td>
                    <td className="px-2 py-3">
                      <Unit unit="RM" left>
                        <input value={payableLine.toFixed(2)} disabled className={`${tall} pl-10 text-right font-bold text-brand-dark`} title="Claim payable amount (cash receipts and fleet card reloads)" />
                      </Unit>
                    </td>
                    <td className="px-2 py-3">
                      <div className="space-y-1.5">
                        <select value={l.payment} disabled={isReload(l)} onChange={(e) => setPayment(l, e.target.value)} className={`${cell}${hi(l, 'payment')}`} title={isReload(l) ? 'A reload is paid in cash and claimed back' : 'Payment method'}>
                          {opt(PAYMENTS)}
                        </select>
                        <p className={`flex h-9 items-center rounded-lg px-2 text-xs font-medium ${isReload(l) ? 'bg-sky-50 text-sky-700' : l.payment === 'fleet_card' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                          {isReload(l) ? 'Card top-up · paid back' : PAYMENT_NOTE[l.payment]}
                        </p>
                      </div>
                    </td>
                    <td className="px-2 py-3">
                      {/* Remark: two buttons — Bill to company (one per receipt) and a text note */}
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <label
                            className={`relative inline-flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-semibold ${
                              l.bill_to_company_id ? 'border-brand bg-brand text-white' : 'border-dashed border-slate-300 text-slate-500 hover:border-slate-500 hover:text-slate-800'
                            }`}
                            title={l.bill_to_company_id ? `Bill to ${coName(l.bill_to_company_id)} (click to change)` : 'Bill to company: which company this fuel is charged to later'}
                          >
                            <IconBuilding width={15} height={15} className="shrink-0" />
                            <span className="truncate">{l.bill_to_company_id ? coName(l.bill_to_company_id) : 'Bill to'}</span>
                            {/* the real drop-down sits invisibly on top, so it opens the phone / browser list */}
                            <select
                              value={l.bill_to_company_id || ''}
                              onChange={(e) => update(l.key, { bill_to_company_id: e.target.value })}
                              className="absolute inset-0 cursor-pointer opacity-0"
                              aria-label="Bill to company"
                            >
                              <option value="">— Not charged to another company —</option>
                              {billCos.filter((c) => c.id !== company.id || c.id === l.bill_to_company_id).map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                  {c.short_name ? ` (${c.short_name})` : ''}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button
                            type="button"
                            onClick={() => setTextOpen((o) => ({ ...o, [l.key]: !(o[l.key] ?? Boolean(l.remark)) }))}
                            className={`inline-flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-semibold ${
                              l.remark ? 'border-slate-400 bg-slate-100 text-slate-800' : 'border-dashed border-slate-300 text-slate-500 hover:border-slate-500 hover:text-slate-800'
                            }`}
                            title={l.remark ? 'Remark text' : 'Add remark text'}
                            aria-label="Remark text"
                          >
                            <IconNotebook width={15} height={15} className="shrink-0" />
                            <span className="truncate">Note</span>
                          </button>
                        </div>
                        {(textOpen[l.key] ?? Boolean(l.remark)) && (
                          <textarea autoFocus={textOpen[l.key] === true && !l.remark} value={l.remark} maxLength={300} rows={2} placeholder="More details…" onChange={(e) => update(l.key, { remark: e.target.value })} className={`${cell} h-auto resize-none py-1.5`} title="Remark" />
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-3 text-center">
                      <RowFiles l={l} drag={rowDrag === l.key} setDrag={(on) => setRowDrag((k) => (on ? l.key : k === l.key ? null : k))} attach={attach} dropFile={dropFile} />
                    </td>
                    <td className="px-2 py-3 align-top pt-4">
                      <button type="button" onClick={() => remove(l.key)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-900 hover:bg-red-50 hover:text-red-600" aria-label="Remove row" title="Remove row">
                        <IconTrash width={18} height={18} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50/60 text-sm font-semibold text-slate-800">
                <td className="px-3 py-2.5" colSpan={4}>
                  <button type="button" onClick={addRow} className="inline-flex items-center gap-1.5 text-brand hover:underline">
                    <IconPlus width={16} height={16} /> Add row
                  </button>
                </td>
                <td className="px-2 py-2.5 text-right">{num(litres, 3, 3)} L</td>
                <td className="px-2 py-2.5 text-right">{money(total)}</td>
                <td className="px-2 py-2.5 text-right text-brand-dark">{money(payable)}</td>
                <td colSpan={4} />
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {buttons}
    </form>
  )
}

// Ref No. of a receipt, two tabs:
//   Vehicle     my own vehicles (of any company: my car can belong to another company
//               than my fleet card), the general-use cars of this company (and those
//               of other companies shared with it) and this company's light vehicles
//               (Type "Light vehicle" in Machinery Profile); any other vehicle OF THIS
//               COMPANY is found by typing its vehicle no. (e.g. fuel bought for a
//               colleague driving another person's car). The search matches the
//               vehicle no. only (spaces / dashes ignored).
//   Fleet card  the fleet cards, to reload one
function VehiclePick({ value, onChange, mine, general, others, cards, vById, className }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState('vehicle')
  const [q, setQ] = useState('')
  const [pos, setPos] = useState(null)
  const btn = useRef(null)
  const box = useRef(null)
  useEffect(() => {
    if (!open) return
    const away = (e) => box.current && !box.current.contains(e.target) && btn.current && !btn.current.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    const moved = (e) => box.current && !box.current.contains(e.target) && setOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    window.addEventListener('scroll', moved, true)
    window.addEventListener('resize', moved)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
      window.removeEventListener('scroll', moved, true)
      window.removeEventListener('resize', moved)
    }
  }, [open])
  const isCard = value.startsWith('card:')
  const toggle = () => {
    if (open) return setOpen(false)
    const r = btn.current.getBoundingClientRect()
    const below = window.innerHeight - r.bottom
    setPos({ left: r.left, width: Math.max(r.width, 280), ...(below < 340 ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
    setQ('')
    setTab(isCard ? 'card' : 'vehicle')
    setOpen(true)
  }
  const pick = (v, picked) => {
    onChange(v, picked)
    setOpen(false)
  }
  const term = q.trim().toLowerCase()
  const key = regKey(q)
  const hit = (v) => !key || regKey(v.reg_no).includes(key)
  const isLight = (v) => /light/i.test(v.machine_type || '')
  const card = isCard ? cards.find((c) => `card:${c.id}` === value) : null
  const label = card ? `Reload · ${cardLabel(card)}` : value && vById[value] ? vehicleLabel(vById[value]) : '— None —'
  const groups =
    tab === 'vehicle'
      ? [
          ['My car', mine.filter(hit)],
          ['General car', general.filter(hit)],
          // other people's vehicles only when a vehicle no. is typed; then other companies
          // this company's light vehicles (Type in Machinery Profile), always listed
          ['Light vehicle', others.filter((v) => isLight(v) && hit(v))],
          // any other vehicle / machine of this company when a vehicle no. is typed
          ...(key ? [['Other vehicles', others.filter((v) => !isLight(v) && hit(v))]] : [])
        ]
      : [['Fleet card', cards.filter((c) => !term || cardLabel(c).toLowerCase().includes(term))]]
  const item = (val, text, on, v) => (
    <button
      key={val || 'none'}
      type="button"
      onClick={() => pick(val, v)}
      className={`block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-sm ${on ? 'bg-brand/10 font-semibold text-brand-dark' : 'text-slate-700 hover:bg-slate-100'}`}
    >
      {text}
    </button>
  )
  const tabBtn = (k, text) => (
    <button
      type="button"
      onClick={() => {
        setTab(k)
        setQ('')
      }}
      className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold ${tab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
    >
      {text}
    </button>
  )
  const nothing = groups.every(([, vs]) => !vs.length)
  return (
    <>
      <button ref={btn} type="button" onClick={toggle} className={`${className} flex w-full items-center text-left`} title="Vehicle no., or a fleet card to reload">
        <span className="line-clamp-3 flex-1 [overflow-wrap:anywhere]">{label}</span>
        <span className="ml-1 text-slate-400">▾</span>
      </button>
      {open && pos && (
        <div ref={box} style={{ position: 'fixed', left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, zIndex: 60 }} className="rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
          <div className="mb-1.5 flex gap-1 rounded-lg bg-slate-100 p-0.5">
            {tabBtn('vehicle', 'Vehicle')}
            {cards.length > 0 && tabBtn('card', 'Fleet card')}
          </div>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === 'vehicle' ? 'Key in vehicle no. to find others' : 'Search card no.'} className={`${inputCls} mb-1.5 h-9 w-full px-2.5 text-sm`} />
          {/* same height on both tabs (the window does not shrink on Fleet card) */}
          <div className="h-64 overflow-y-auto">
            {groups.map(([title, vs]) =>
              vs.length ? (
                <div key={title} className="mt-1">
                  <p className="px-2.5 pt-1 pb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{title}</p>
                  {tab === 'vehicle' ? vs.map((v) => item(v.id, vehicleLabel(v), v.id === value, v)) : vs.map((c) => item(`card:${c.id}`, `Reload · ${cardLabel(c)}`, `card:${c.id}` === value))}
                </div>
              ) : null
            )}
            {nothing && <p className="px-2.5 py-3 text-sm text-slate-400">{tab === 'vehicle' ? 'No vehicle found.' : 'No fleet card found.'}</p>}
          </div>
        </div>
      )}
    </>
  )
}

// Attachment of a row: a paperclip with the number of files. A click opens a small panel under it
// (not a window): add / drop files on top, then every file of the row, numbered; click one to view it.
function RowFiles({ l, drag, setDrag, attach, dropFile }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)
  const btn = useRef(null)
  const box = useRef(null)
  const files = [
    ...(l.file || l.receipt_path ? [{ key: 'first', file: l.file, path: l.file ? '' : l.receipt_path }] : []),
    ...(l.more || [])
  ]
  useEffect(() => {
    if (!open) return
    const away = (e) => !viewerOpen(e) && box.current && !box.current.contains(e.target) && btn.current && !btn.current.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && !document.querySelector('[data-file-viewer]') && setOpen(false)
    const moved = (e) => !viewerOpen(e) && box.current && !box.current.contains(e.target) && setOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    window.addEventListener('scroll', moved, true)
    window.addEventListener('resize', moved)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
      window.removeEventListener('scroll', moved, true)
      window.removeEventListener('resize', moved)
    }
  }, [open])
  const toggle = () => {
    if (open) return setOpen(false)
    const r = btn.current.getBoundingClientRect()
    const below = window.innerHeight - r.bottom
    const right = Math.max(window.innerWidth - r.right, 8)
    setPos({ right, ...(below < 320 ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
    setOpen(true)
  }
  const show = async (f, i) => {
    try {
      if (f.file) viewFile({ url: URL.createObjectURL(f.file), name: f.file.name, pdf: f.file.type === 'application/pdf' })
      else if (f.path) await openReceipt(f.path)
    } catch (e) {
      window.alert(e.message || `Could not open file ${i + 1}.`)
    }
  }
  const dragProps = {
    onDragOver: (e) => {
      e.preventDefault()
      e.stopPropagation()
      setDrag(true)
    },
    onDragLeave: () => setDrag(false),
    onDrop: (e) => {
      e.preventDefault()
      e.stopPropagation()
      setDrag(false)
      attach(l, e.dataTransfer.files)
    }
  }
  const name = (f, i) => (f.file ? f.file.name : `Receipt ${i + 1}`)
  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={toggle}
        {...dragProps}
        className={`relative mx-auto flex h-10 w-10 items-center justify-center rounded-lg border ${
          drag ? 'border-brand bg-brand-light' : files.length ? 'border-slate-300 bg-white text-slate-800 hover:border-brand' : 'border-dashed border-slate-300 text-slate-400 hover:border-brand hover:text-slate-700'
        } ${l.scan === 'scanning' ? 'animate-pulse' : ''}`}
        title={l.scan === 'scanning' ? 'Reading the receipt…' : files.length ? `${files.length} file${files.length === 1 ? '' : 's'} attached (click to see, or drop more here)` : 'Attach receipt (click, or drop a file here)'}
        aria-label="Attachments"
      >
        <IconPaperclip width={18} height={18} />
        {files.length > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-bold text-white">{files.length}</span>
        )}
      </button>
      {open && (
        <div ref={box} style={{ position: 'fixed', right: pos.right, top: pos.top, bottom: pos.bottom, zIndex: 60 }} className="w-80 rounded-xl border border-slate-200 bg-white p-2 text-left shadow-xl">
          <label
            {...dragProps}
            className={`flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed px-2 py-3 text-xs ${drag ? 'border-brand bg-brand-light' : 'border-slate-300 hover:border-brand'}`}
            title="Choose files, or drop them here"
          >
            <input type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => (attach(l, [...e.target.files]), (e.target.value = ''))} />
            <span className="rounded-md border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-700">{drag ? 'Drop here' : files.length ? '+ Add more files' : 'Choose files'}</span>
            <span className="text-slate-500">or drag & drop here</span>
          </label>
          {l.scan === 'scanning' && <p className="px-1 pt-1.5 text-xs font-medium text-amber-700">Reading the receipt…</p>}
          {files.length > 0 ? (
            <ul className="mt-1.5 max-h-64 space-y-0.5 overflow-y-auto">
              {files.map((f, i) => (
                <li key={f.key} className="flex items-center gap-1 rounded-md bg-slate-50 px-1.5 py-1 text-xs text-slate-700">
                  <button type="button" onClick={() => show(f, i)} className="min-w-0 flex-1 text-left [overflow-wrap:anywhere] hover:text-brand hover:underline" title={`View ${name(f, i)}`}>
                    {i + 1}. {name(f, i)}
                  </button>
                  <button type="button" onClick={() => dropFile(l, f.key)} className="shrink-0 rounded px-1 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remove file ${i + 1}`} title="Remove this file">
                    ×
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-1 pt-1.5 text-xs text-slate-400">No file yet.</p>
          )}
        </div>
      )}
    </>
  )
}
