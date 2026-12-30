import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import DateRangePicker from '../../components/DateRangePicker.jsx'
import { Button, Card, Modal } from '../../components/ui.jsx'
import { IconPencil, IconPlus, IconPrint, IconSearch, IconTrash } from '../../components/icons.jsx'
import { Empty, ErrorBox, Loading, inputCls } from '../../components/diesel/shared.jsx'
import { MultiPick } from '../../components/diesel/MultiPick.jsx'
import { printUsageDetail, printUsageTable } from '../../components/diesel/UsagePrint.js'
import { FUEL_COLORS, LIMIT, MiniBars, OVER } from '../../components/diesel/FuelDashboard.jsx'
import {
  deleteDieselPrice,
  deleteReportSet,
  dieselPriceOn,
  fuelLimitOn,
  listCardData,
  listClaimLines,
  listClaims,
  listDieselPrices,
  listFuelLimits,
  listFuelRecords,
  listPeople,
  listReportSets,
  listTanks,
  listClaimVehicles,
  personLabel,
  receiptUrls, receiptPdfImages,
  saveDieselPrice,
  saveReportSet,
  useCardSisters,
  vehicleLabel
} from '../../lib/diesel.js'
import { companyLabel, listLocations } from '../../lib/companies.js'
import { printElement } from '../../lib/printFrame.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { day, money, num, today } from '../../lib/format.js'

// Fuel Usage Report. Two tabs: Fleet Card Vehicle (one row per driver) and Estate Machinery
// (one row per machine), each row with two small month charts (litres and RM). The old HQ
// Vehicle tab and the all-drivers dashboard are gone: a saved driver combination (e.g. one
// named "HQ report") takes the place of the HQ tab. Each tab
// tab has its own filters (tick as many as needed; none ticked = all), on the
// column titles of the table (click a title to filter):
//   HQ vehicle:     Type (fleet card or cash), driver, vehicle
//   Estate machine: machine type, machine, location
// The date range sits at the top left of the table with a search icon next to
// it. The report follows the filters straight away; the search icon loads the
// latest data again (for when something looks out of date). Date defaults to the 1st of
// this month – today. Print = tables (Jan – Dec litres and RM per person or
// machine, average price per litre), see UsagePrint.js.
// HQ Vehicle tab: only vehicles ticked "HQ vehicle" in Machinery Profile (and
// their receipts); with a driver or fleet card filter, the HQ vehicles with
// matching receipts.
// HQ vehicle data = receipts: cash and fleet-card receipts on fuel claims (not
// rejected) plus fill-ups typed on a card.
// Estate machine data = Estate Fuel Record: diesel
// issued to each machine from the company tank. A record has litres only; its
// RM is litres x the diesel price in force on its date (the "Diesel price"
// button keeps the price list). A location filter shows when the company has
// locations.
// Print prints the charts with the filters in the heading.
// HQ tab, Chart view = the "Light Vehicle Fuel Usage Dashboard": a Year box
// instead of From / To (always January – December of that year), and a switch
// under the title: All drivers (every driver in one chart, one in litres and
// one in RM, DriverDashboard.jsx) or Individual driver (the monthly charts,
// one row per driver, with the driver's fuel limit of each month as a line). Its own Print button prints what is shown.
// Fleet Card Vehicle tab: the same views, for every driver and vehicle that refuels on a fleet
// card, ANY vehicle (HQ or not). Once a driver or a vehicle has a fleet card fill-up, the tab
// shows all their fuel: the fleet card fill-ups and the cash claims. Clicking a bar (or a
// driver's bar in All drivers) opens a window: the driver's year by month, litres and RM from
// each company.
// It is consolidated: this company plus the other companies of its business where the
// signed-in person may see the report, so a driver who is on fleet cards of several companies
// has all of it in one row. A Company filter narrows it; other companies' cars and cards carry
// the company's name.
const ISSUED_COLOR = '#0d9488'
// every cell of the monthly-chart table has its own border (clear rows and columns, also on paper)
const CELL = 'border border-slate-300'
// a date box only as wide as dd/mm/yyyy
const dateCls = 'h-9 w-auto rounded-lg border border-slate-300 bg-white px-2 text-sm font-normal text-slate-900 focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-300'
/** 'RM 2.95 / L' (up to 3 decimals) */
const perL = (v) => `RM ${Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 3 })} / L`
// Fill-ups of one or more companies. bundle = { claims, lines, cardData } of a company;
// people = the users a typed driver name is looked up in.
//  - receipts on fuel claims (not rejected, not a draft): cash or fleet card;
//  - fleet card records no counted claim receipt covers (a record matched to a receipt IS that
//    receipt: count once — also when the claim is in another of the companies).
function buildFills(bundles, people) {
  const claims = bundles.flatMap((b) => b.claims)
  const lines = bundles.flatMap((b) => b.lines)
  const allCards = bundles.flatMap((b) => b.cardData.cards)
  const usage = bundles.flatMap((b) => b.cardData.usage)
  const claimById = new Map(claims.map((c) => [c.id, c]))
  const cardVehicle = new Map(allCards.map((c) => [c.id, c.vehicle_id]))
  const userByName = new Map(people.filter((x) => x.full_name?.trim()).map((x) => [x.full_name.trim().toUpperCase(), x.user_id]))
  const counted = lines.filter((l) => l.line_kind !== 'reload' && !['rejected', 'draft'].includes(claimById.get(l.claim_id)?.status))
  const countedIds = new Set(counted.map((l) => l.id))
  return [
    ...counted.map((l) => {
      const c = claimById.get(l.claim_id)
      return {
        ...l,
        source: l.payment === 'fleet_card' ? 'card' : 'cash',
        driver: c?.claimant_id,
        fromClaim: true,
        claimedOn: c?.submitted_on || c?.created_at?.slice(0, 10) || '',
        claimNo: c?.claim_no != null ? String(c.claim_no).padStart(3, '0') : ''
      }
    }),
    ...usage
      .filter((u) => !u.claim_line_id || !countedIds.has(u.claim_line_id))
      .map((u) => {
        // the driver: a user; else the name on the record when it is exactly a user's name;
        // else that name (a driver without an account, or as the fuel station wrote it)
        const typed = u.driver_name?.trim() || ''
        const driver = u.driver_id || (typed ? userByName.get(typed.toUpperCase()) || `name:${typed.toUpperCase()}` : null)
        return {
          ...u,
          source: 'card',
          driver,
          driverName: typed,
          // A fleet card record that no claim covers yet is temporary: it sits on the card's own
          // vehicle (typed in the card's usage table, or the plate the fuel station prints for the
          // card), which says nothing about the car that was fuelled.
          autoVehicle: !u.vehicle_id || u.vehicle_id === cardVehicle.get(u.card_id),
          remark: u.remark ?? (u.source && u.source !== 'manual' ? `Setel statement, not claimed yet${u.driver_name ? ` (${u.driver_name})` : ''}` : u.notes)
        }
      })
  ]
}

export default function DieselUsage() {
  const { company, access } = useOutletContext()
  const { companies, allCompanies } = useCompany()
  const billName = (id) => (allCompanies || companies || []).find((c) => c.id === id)?.name || 'Another company'
  // This company's data (ownX); the Fleet Card Vehicle tab swaps in every company's (see `all`).
  const [ownFills, setFills] = useState([]) // as saved; `fills` below puts each one on the right vehicle
  const [issued, setIssued] = useState([]) // fuel usage records, shaped like fills (estate tab)
  const [locations, setLocations] = useState([])
  const [tanks, setTanks] = useState([]) // diesel tanks (Fuel Manage → System setting)
  const [prices, setPrices] = useState([]) // diesel price per litre by date, newest first
  const [pricing, setPricing] = useState(false)
  const [ownVehicles, setVehicles] = useState([])
  const [ownCards, setCards] = useState([])
  const [ownPeople, setPeople] = useState([])
  const [ownLimits, setLimits] = useState([]) // fuel limit (Litre / month) changes of each person, oldest first
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('card') // card = fleet card drivers of every company; estate = the estate machines
  const [coF, setCoF] = useState([]) // Fleet Card Vehicle tab: companies ticked
  const [pick, setPick] = useState(null) // Fleet Card Vehicle tab: { driver, month 0–11 | null } of the bar clicked
  const pickTab = (k) => setTab(k)
  // Fleet Card Vehicle filters ('cash' in cardF = cash receipts; 'none' in driverF = no driver recorded)
  const [cardF, setCardF] = useState([])
  const [driverF, setDriverF] = useState([])
  const [vehicleF, setVehicleF] = useState([])
  // Estate filters
  const [typeF, setTypeF] = useState([])
  const [machineF, setMachineF] = useState([])
  const [locF, setLocF] = useState([])
  const [tankF, setTankF] = useState([]) // diesel tanks ticked ('none' = records without a tank)
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`)
  const [to, setTo] = useState(today())
  // The report follows the filters straight away; Search reloads the data.
  const draft = { cardF, driverF, vehicleF, typeF, machineF, locF, tankF, coF, from, to }
  const [printing, setPrinting] = useState(false)
  const [setMenu, setSetMenu] = useState(null) // the combination whose Edit is open (press and hold)
  // a click anywhere else closes that list
  useEffect(() => {
    if (!setMenu) return
    const away = (e) => !e.target.closest?.(`[data-setmenu="${setMenu}"]`) && setSetMenu(null)
    const esc = (e) => e.key === 'Escape' && setSetMenu(null)
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [setMenu])
  const [printOpen, setPrintOpen] = useState(false) // the Print button's list
  const [filtersOpen, setFiltersOpen] = useState(false) // the filter icon beside the driver tabs
  const [printStep, setPrintStep] = useState('') // 'Receipts 3/12…' while a printout is prepared
  // Chart view (monthly bars per vehicle) or Table view (every receipt, grouped by fleet card); remembered in this browser
  const view = 'table' // the report is the table only (the chart view was taken out)
  const report = useRef(null)
  // Fleet Card Vehicle chart view: its year (always January – December)
  const [dashYear, setDashYear] = useState(Number(today().slice(0, 4)))
  // Saved driver combinations of this person (each one a tab: "All drivers", then the
  // combinations); the tab shown is remembered in this browser.
  const [sets, setSets] = useState([])
  const [setsLocal, setSetsLocal] = useState(false) // kept in this browser: migration 20270316 not run yet
  const [setId, setSetIdState] = useState(() => {
    try {
      return localStorage.getItem('fuel.usage.set') || 'all'
    } catch {
      return 'all'
    }
  })
  const setSetId = (v) => {
    setSetIdState(v)
    try {
      localStorage.setItem('fuel.usage.set', v)
    } catch {
      /* ignore */
    }
  }
  const [editSet, setEditSet] = useState(null) // the combination being made or changed ({} = new)
  useEffect(() => {
    listReportSets()
      .then((r) => {
        setSets(r.sets)
        setSetsLocal(r.local)
      })
      .catch(() => {})
  }, [])
  const activeSet = setId === 'all' ? null : sets.find((x) => x.id === setId) || null
  const dashBox = useRef(null)
  const monthBox = useRef(null) // By month table, for its printout
  const [dashPrinting, setDashPrinting] = useState(false)

  const ownBundle = useRef(null)
  const [stamp, setStamp] = useState(0) // +1 each time this company's data is loaded
  const load = useCallback(async () => {
    try {
      const [v, claims, lines, cardData, p, records, locs, priceList, limitRows, tankList] = await Promise.all([
        listClaimVehicles(company.id),
        listClaims(company.id),
        listClaimLines(company.id).catch(() => []),
        listCardData(company.id),
        listPeople(company.id),
        listFuelRecords(company.id).catch(() => []),
        listLocations(company.id).catch(() => []),
        listDieselPrices(company.id).catch(() => []),
        listFuelLimits(company.id).catch(() => []),
        listTanks(company.id).catch(() => [])
      ])
      setTanks(tankList)
      setLimits(limitRows)
      setPrices(priceList)
      // RM of a record = litres x the diesel price on its date (0 while no price covers that date).
      setIssued(
        records.map((r) => ({ id: r.id, vehicle_id: r.machine_id, tank_id: r.tank_id || null, fill_date: r.record_date, litres: r.litres, remark: r.remark, amount: Number(r.litres) * (dieselPriceOn(priceList, r.record_date) || 0) }))
      )
      setLocations(locs)
      setVehicles(v)
      setCards(cardData.cards)
      setPeople(p)
      setFills(buildFills([{ claims, lines, cardData }], p))
      // kept for the Fleet Card Vehicle tab, which adds the other companies to it
      ownBundle.current = { company, vehicles: v, claims, lines, cardData, people: p, limits: limitRows }
      setStamp((n) => n + 1)
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [company.id])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  const [searching, setSearching] = useState(false)
  async function search() {
    setSearching(true)
    await load()
    setSearching(false)
  }

  // ---- Fleet Card Vehicle tab: every company of the business where the person may see the report.
  // Loaded when the tab is first opened (and again with the search button).
  const sisters = useCardSisters(company, companies, ['usage', 'report'])
  const sisterKey = sisters.map((c) => c.id).join(',')
  const [all, setAll] = useState(null) // { companies, vehicles, cards, people, limits, fills, failed }
  const [allLoading, setAllLoading] = useState(false)
  useEffect(() => {
    const own = ownBundle.current
    if (!own || own.company.id !== company.id || !sisters.length) {
      setAll(null)
      return undefined
    }
    if (tab !== 'card') return undefined
    let live = true
    setAllLoading(true)
    Promise.all(
      sisters.map(async (co) => {
        try {
          const [vehicles, claims, lines, cardData, people, limits] = await Promise.all([
            listClaimVehicles(co.id),
            listClaims(co.id),
            listClaimLines(co.id).catch(() => []),
            listCardData(co.id),
            listPeople(co.id),
            listFuelLimits(co.id).catch(() => [])
          ])
          return { company: co, vehicles, claims, lines, cardData, people, limits }
        } catch {
          return { company: co, failed: true } // no access to its data after all: left out
        }
      })
    ).then((got) => {
      if (!live) return
      const ok = [own, ...got.filter((b) => !b.failed)]
      // a vehicle another company borrowed on a claim is listed by both: keep the owner's row
      const vehicles = new Map()
      for (const b of ok) for (const v of b.vehicles) if (!vehicles.has(v.id) || vehicles.get(v.id).other_company) vehicles.set(v.id, v)
      const people = new Map()
      for (const b of ok) for (const x of b.people) if (!people.has(x.user_id)) people.set(x.user_id, x)
      // a person's fuel limit: this company's; else the first other company that set one
      const limitCo = new Map()
      const limits = ok.flatMap((b) =>
        b.limits.filter((r) => {
          if (!limitCo.has(r.user_id)) limitCo.set(r.user_id, b.company.id)
          return limitCo.get(r.user_id) === b.company.id
        })
      )
      setAll({
        companies: ok.map((b) => b.company),
        vehicles: [...vehicles.values()],
        cards: ok.flatMap((b) => b.cardData.cards),
        people: [...people.values()],
        limits,
        fills: buildFills(ok, [...people.values()]),
        failed: got.filter((b) => b.failed).map((b) => b.company)
      })
      setAllLoading(false)
    })
    return () => {
      live = false
    }
  }, [tab, sisterKey, stamp, company.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // The data of the tab: this company's; on the Fleet Card Vehicle tab every company's (narrowed
  // below, at `fills`, to the drivers and vehicles that refuel on a fleet card).
  const monthTab = tab === 'cardMonth' // Fleet Card Vehicle (By month): litres a month of the year
  const cardTab = tab === 'card' || monthTab
  const hq = cardTab // the driver / vehicle views (not the estate machines)
  const src = cardTab && all ? all : null
  const vehicles = src ? src.vehicles : ownVehicles
  const cards = src ? src.cards : ownCards
  const people = src ? src.people : ownPeople
  const limits = src ? src.limits : ownLimits
  const rawFills = src ? src.fills : ownFills
  const multi = Boolean(src) && src.companies.length > 1 // consolidated over several companies
  const coShort = (id) => companyLabel((allCompanies || companies || []).find((c) => c.id === id)) || ''
  // the company's name beside something of another company (consolidated tab only)
  const coTag = (id) => (multi && id && id !== company.id ? coShort(id) : '')

  const vById = new Map(vehicles.map((v) => [v.id, v]))
  const person = new Map(people.map((p) => [p.user_id, p]))
  const cardById = new Map(cards.map((c) => [c.id, c]))
  // drivers without an account (name only), keyed 'name:THE NAME'
  const named = new Map(rawFills.filter((f) => f.driverName && String(f.driver).startsWith('name:')).map((f) => [f.driver, f.driverName]))
  const who = (id) => (person.get(id) ? personLabel(person.get(id)) : named.get(id) || 'Unknown user')
  const regOf = (v) => (v ? v.reg_no || v.name : '')

  // Which fleet card a fleet-card receipt belongs to (same rule as the card
  // balance): a fill-up typed on a card is that card; a receipt on a fuel claim
  // goes to the card of its vehicle, else to a card the claimant drives on.
  // Active cards first, then the newest.
  const rank = (c) => [c.status === 'active' ? 0 : 1, ['cancelled', 'application'].includes(c.status) ? 1 : 0, -Date.parse(c.created_at || 0) || 0]
  const better = (a, b) => {
    const x = rank(a)
    const y = rank(b)
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? a : b
    return a
  }
  const cardOfVehicle = new Map()
  const cardOfDriver = new Map()
  for (const c of cards) {
    if (c.vehicle_id) cardOfVehicle.set(c.vehicle_id, cardOfVehicle.has(c.vehicle_id) ? better(cardOfVehicle.get(c.vehicle_id), c) : c)
    for (const d of c.driver_ids?.length ? c.driver_ids : c.driver_id ? [c.driver_id] : [])
      cardOfDriver.set(d, cardOfDriver.has(d) ? better(cardOfDriver.get(d), c) : c)
  }
  // The card written on the receipt when it was saved wins (so removing a
  // driver from a card later does not move their old receipts); receipts
  // saved before that existed fall back to today's vehicle / drivers.
  const cardOf = (f) => {
    if (f.source !== 'card') return null
    if (f.card_id) return cardById.get(f.card_id) || null
    return cardOfVehicle.get(f.vehicle_id) || cardOfDriver.get(f.driver) || null
  }

  // HQ vehicles = ticked "HQ vehicle" in Machinery Profile (before anyone is
  // ticked: road vehicles by Type); Estate machines = everything else.
  const isRoad = (v) => /light|lorry|pickup|pick-up|van|bus|truck/i.test(v.machine_type || '')
  const anyHq = vehicles.some((v) => v.hq_vehicle)
  const isHq = (v) => (anyHq ? Boolean(v.hq_vehicle) : isRoad(v))
  const byReg = (a, b) => regOf(a).localeCompare(regOf(b))
  // Which vehicle a fill-up counts on:
  //  - a receipt on a fuel claim: the vehicle the driver claimed for (the actual spend);
  //  - a fleet card record no claim covers yet (temporary, until it is claimed): it is saved
  //    on the card's own vehicle whoever fuelled, so the report goes by the driver — the
  //    driver's default car, the same one a new claim of that driver starts with (ClaimForm):
  //    the first vehicle in Machinery Profile, not Inactive, that has this person as driver.
  //    It stays on the card's vehicle when the driver is also the driver of that one, or is
  //    the driver of no vehicle in Machinery Profile.
  //  When the driver claims it, the claim takes the place of the card record.
  const inUse = (v) => (v.status ? v.status !== 'inactive' : v.is_active !== false)
  const defaultCars = new Map() // driver → vehicle ids, in Machinery Profile order
  for (const v of vehicles) {
    if (!inUse(v)) continue
    for (const d of v.driver_ids?.length ? v.driver_ids : v.driver_id ? [v.driver_id] : []) defaultCars.set(d, [...(defaultCars.get(d) || []), v.id])
  }
  const placed = rawFills.map((f) => {
    if (!f.autoVehicle || !f.driver) return f
    const own = defaultCars.get(f.driver)
    if (!own) return { ...f, noCar: true } // no vehicle has this driver: it stays on the card's vehicle
    if (own.includes(f.vehicle_id)) return f
    return { ...f, vehicle_id: own[0], cardVehicle: f.vehicle_id }
  })
  // Fleet Card Vehicle tab: the drivers and the vehicles with a fleet card fill-up — and then
  // everything of theirs, the cash claims too.
  const onCard = { drivers: new Set(), vehicles: new Set() }
  if (cardTab)
    for (const f of placed) {
      if (f.source !== 'card') continue
      if (f.driver) onCard.drivers.add(f.driver)
      if (f.vehicle_id) onCard.vehicles.add(f.vehicle_id)
    }
  const fills = cardTab ? placed.filter((f) => f.source === 'card' || onCard.drivers.has(f.driver) || onCard.vehicles.has(f.vehicle_id)) : placed
  const hqVehicles = vehicles.filter((v) => isHq(v) && v.is_active !== false).sort(byReg)
  const estateMachines = vehicles.filter((v) => !isHq(v) && v.is_active !== false).sort(byReg)

  // ---- Filter options
  // Fleet Card Vehicle tab, consolidated: the cards are grouped by company (this one first)
  const coRank = (id) => (id === company.id ? '0' : `1${coShort(id)}`)
  const cardOpts = [
    ...cards
      .filter((c) => c.card_no)
      .sort(
        (a, b) =>
          (multi ? coRank(a.company_id).localeCompare(coRank(b.company_id)) : 0) || (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || a.card_no.localeCompare(b.card_no)
      )
      .map((c) => ({
        value: c.id,
        label: `${c.card_no}${c.vehicle_id && vById.get(c.vehicle_id) ? ` (${regOf(vById.get(c.vehicle_id))})` : ''}${c.status !== 'active' ? ` · ${c.status === 'application' ? 'applying' : c.status}` : ''}`,
        group: multi ? coShort(c.company_id) : 'Fleet cards'
      })),
    { value: 'cash', label: 'Cash claims (no fleet card)', group: 'Cash' }
  ]
  // The company a fill-up belongs to. Fleet card: the card's company (a claim made in one
  // company for a card of another counts with the card). Cash: the company of the claim.
  const coOf = (f) => cardOf(f)?.company_id || f.company_id
  const coOpts = multi ? src.companies.map((c) => ({ value: c.id, label: c.name })) : []
  // Drivers to choose from: anyone with a receipt, fleet card drivers and the drivers of HQ vehicles.
  const driverIds = [
    ...new Set([
      ...fills.map((f) => f.driver),
      ...cards.flatMap((c) => (c.driver_ids?.length ? c.driver_ids : [c.driver_id])),
      ...(cardTab ? [] : hqVehicles.flatMap((v) => (v.driver_ids?.length ? v.driver_ids : [v.driver_id])))
    ].filter(Boolean))
  ]
  // Drivers of a ticked fleet card are listed first.
  const driversOfCard = (c) => (c?.driver_ids?.length ? c.driver_ids : c?.driver_id ? [c.driver_id] : [])
  const onChosenCards = new Set(cardF.flatMap((id) => driversOfCard(cardById.get(id))))
  const byLabel = (a, b) => a.label.localeCompare(b.label)
  const driverOpts = [
    ...driverIds.filter((id) => onChosenCards.has(id)).map((id) => ({ value: id, label: who(id), group: 'On the chosen fleet card' })).sort(byLabel),
    ...driverIds
      .filter((id) => !onChosenCards.has(id))
      .map((id) => ({ value: id, label: who(id), group: onChosenCards.size ? 'Other drivers' : '' }))
      .sort(byLabel),
    { value: 'none', label: 'No driver recorded', group: onChosenCards.size ? 'Other drivers' : '' }
  ]
  // A driver's own cars come ONLY from Machinery Profile: the vehicles that
  // have this person as a driver. A fleet card is shared by several drivers,
  // so the card's vehicle is not anybody's own car. General cars are never "own".
  const isGeneral = (v) => Boolean(v?.general_use)
  const ownCarIds = (uid) =>
    vehicles.filter((v) => !isGeneral(v) && (v.driver_ids?.length ? v.driver_ids : [v.driver_id]).includes(uid)).map((v) => v.id)
  // Vehicle list: general cars first (easy to find), then the other HQ vehicles.
  const generalCars = vehicles.filter((v) => isGeneral(v) && v.is_active !== false).sort(byReg)
  // Vehicle list: general cars, then the own cars of the ticked drivers (even
  // when not an HQ vehicle), then the other HQ vehicles, then anything else
  // that is ticked — every ticked vehicle is in the list, so it can be unticked.
  const driverCarIds = [...new Set(driverF.filter((d) => d !== 'none').flatMap(ownCarIds))]
  const shownIds = new Set()
  const opt = (v, group) => {
    shownIds.add(v.id)
    return { value: v.id, label: vehicleLabel(v), group }
  }
  // Fleet Card Vehicle tab: any vehicle (HQ or not) in the tab
  const fuelled = new Set(cardTab ? fills.map((f) => f.vehicle_id).filter(Boolean) : [])
  const inTab = (v) => (cardTab ? fuelled.has(v.id) : isHq(v))
  const vehicleOpts = [
    // HQ vehicles only (general cars and drivers' own cars that are ticked HQ)
    ...generalCars.filter(inTab).map((v) => opt(v, 'General cars')),
    ...driverCarIds
      .map((id) => vById.get(id))
      .filter((v) => v && inTab(v) && !shownIds.has(v.id))
      .sort(byReg)
      .map((v) => opt(v, "Ticked drivers' own cars")),
    ...(cardTab ? vehicles.filter((v) => fuelled.has(v.id)).sort(byReg) : hqVehicles).filter((v) => !isGeneral(v) && !shownIds.has(v.id)).map((v) => opt(v, cardTab ? 'Vehicles' : 'HQ vehicles')),
    ...vehicleF
      .map((id) => vById.get(id))
      .filter((v) => v && !shownIds.has(v.id))
      .map((v) => opt(v, 'Other vehicles'))
  ]
  // Ticking a driver ticks their own cars under Vehicle (tick a general car
  // there too to see the driver's receipts on it); unticking takes them off.
  const pickDrivers = (next) => {
    const added = next.filter((d) => !driverF.includes(d))
    const removed = driverF.filter((d) => !next.includes(d))
    setDriverF(next)
    setVehicleF((vs) => {
      const keep = new Set(next.flatMap(ownCarIds))
      const out = vs.filter((id) => keep.has(id) || !removed.some((d) => ownCarIds(d).includes(id)))
      for (const d of added) for (const id of ownCarIds(d)) if (!out.includes(id)) out.push(id)
      return out
    })
  }
  // Ticking a fleet card ticks its drivers (and so their cars); unticking takes them off.
  const pickCards = (next) => {
    const added = next.filter((c) => !cardF.includes(c))
    const removed = cardF.filter((c) => !next.includes(c))
    setCardF(next)
    const stay = new Set(next.flatMap((id) => driversOfCard(cardById.get(id))))
    let drivers = driverF.filter((d) => stay.has(d) || !removed.some((id) => driversOfCard(cardById.get(id)).includes(d)))
    for (const id of added) for (const d of driversOfCard(cardById.get(id))) if (!drivers.includes(d)) drivers.push(d)
    pickDrivers(drivers)
  }
  const typeOpts = [...new Set(estateMachines.map((v) => v.machine_type || 'No type'))].sort().map((t) => ({ value: t, label: t }))
  const locOpts = [...locations.map((l) => ({ value: l.id, label: l.name })), { value: 'none', label: 'No location' }]
  const locKey = (v) => (locations.some((l) => l.id === v.location_id) ? v.location_id : 'none')
  const tankOpts = [...tanks.map((x) => ({ value: x.id, label: x.name })), { value: 'none', label: 'No tank' }]
  const tankKey = (f) => (tanks.some((x) => x.id === f.tank_id) ? f.tank_id : 'none')
  const machineOpts = estateMachines
    .filter((v) => (!typeF.length || typeF.includes(v.machine_type || 'No type')) && (!locF.length || locF.includes(locKey(v))))
    .map((v) => ({ value: v.id, label: vehicleLabel(v) }))

  // ---- Filters sit on the column titles (click a title to filter)
  const pickType = (v) => {
    setTypeF(v)
    setMachineF((m) => m.filter((id) => !v.length || v.includes(vById.get(id)?.machine_type || 'No type')))
  }
  const pickLoc = (v) => {
    setLocF(v)
    setMachineF((m) => m.filter((id) => !v.length || (vById.get(id) && v.includes(locKey(vById.get(id))))))
  }
  const F = {
    card: (label = 'Type') => <MultiPick head label={label} allLabel="All (fleet card and cash)" options={cardOpts} value={cardF} onChange={pickCards} />,
    co: (label = 'Company') => <MultiPick head label={label} allLabel="All companies" options={coOpts} value={coF} onChange={setCoF} />,
    driver: (label = 'Driver') => <MultiPick head searchable searchPlaceholder="Search driver name…" label={label} allLabel="All drivers" options={driverOpts} value={driverF} onChange={pickDrivers} />,
    vehicle: (label = 'Vehicle') => <MultiPick head searchable searchPlaceholder="Search vehicle…" label={label} allLabel={cardTab ? 'All vehicles' : 'All HQ vehicles'} options={vehicleOpts} value={vehicleF} onChange={setVehicleF} />,
    type: (label = 'Type') => <MultiPick head label={label} allLabel="All types" options={typeOpts} value={typeF} onChange={pickType} />,
    machine: (label = 'Machine') => <MultiPick head label={label} allLabel="All machines" options={machineOpts} value={machineF} onChange={setMachineF} />,
    loc: (label = 'Location') => (locations.length ? <MultiPick head label={label} allLabel="All locations" options={locOpts} value={locF} onChange={pickLoc} /> : label),
    tank: (label = 'Diesel tank') => (tanks.length ? <MultiPick head label={label} allLabel="All tanks" options={tankOpts} value={tankF} onChange={setTankF} /> : label)
  }

  // A filter title in the dashboard table: on paper the plain word (a filter button is not
  // repeated in the table heading of the next printed page).
  const headCell = (filter, word) => (
    <>
      <span data-noprint>{filter}</span>
      <span className="dash-word hidden">{word}</span>
    </>
  )

  // ---- Receipts that pass the filters of the tab
  // The dashboard (HQ chart view) is always the whole year of its Year box, not From / To.
  const hqChart = monthTab // the whole year of the Year box, not From / To
  // a combination tab: its drivers take the place of the Driver filter
  // A combination: its drivers, across all companies. No combination ("This company"): this
  // company only, unless companies are ticked in the filter.
  const B = cardTab ? (activeSet ? { ...draft, driverF: activeSet.drivers || [] } : { ...draft, coF: draft.coF.length ? draft.coF : [company.id] }) : draft
  const A = hqChart ? { ...B, from: `${dashYear}-01-01`, to: `${dashYear}-12-31` } : B
  const dashYears = [...new Set([Number(today().slice(0, 4)), dashYear, ...fills.map((f) => Number(String(f.fill_date).slice(0, 4))).filter(Boolean)])].sort((a, b) => b - a)
  const inRange = (d) => (!A.from || d >= A.from) && (!A.to || d <= A.to)
  // Fleet Card Vehicle tab: any vehicle; the Company filter applies
  const passHq = (f) =>
    (!multi || !A.coF.length || A.coF.includes(coOf(f))) &&
    (!A.vehicleF.length || A.vehicleF.includes(f.vehicle_id)) &&
    (!A.driverF.length || A.driverF.includes(f.driver || 'none')) &&
    (!A.cardF.length || (f.source === 'cash' ? A.cardF.includes('cash') : A.cardF.includes(cardOf(f)?.id)))
  // HQ: receipts. Estate: fuel usage records.
  const rows = hq ? fills.filter((f) => inRange(f.fill_date) && passHq(f)) : issued.filter((f) => inRange(f.fill_date) && (!A.machineF.length || A.machineF.includes(f.vehicle_id)) && (!A.tankF.length || A.tankF.includes(tankKey(f))))
  const hasVehicle = new Set(rows.map((r) => r.vehicle_id))

  // Vehicles listed: HQ with a card / driver filter → the vehicles with
  // receipts in it (and the chosen cards' own vehicles); a vehicle filter →
  // those vehicles. Estate: by type and machine.
  const hqFiltered = A.cardF.length > 0 || A.driverF.length > 0
  const listed = cardTab
    ? vehicles.filter((v) => hasVehicle.has(v.id)).sort(byReg)
    : estateMachines.filter(
        (v) =>
          (!A.typeF.length || A.typeF.includes(v.machine_type || 'No type')) &&
          (!A.locF.length || A.locF.includes(locKey(v))) &&
          (!A.machineF.length || A.machineF.includes(v.id))
      )
  // Estate: litres and RM out of each diesel tank (the machines listed, the dates and filters applied)
  const listedIds = new Set(listed.map((v) => v.id))
  const byTank =
    hq || !tanks.length
      ? []
      : tankOpts
          .map((o) => {
            const list = rows.filter((f) => listedIds.has(f.vehicle_id) && tankKey(f) === o.value)
            return { ...o, count: list.length, litres: list.reduce((n, f) => n + Number(f.litres || 0), 0), amount: list.reduce((n, f) => n + Number(f.amount || 0), 0) }
          })
          .filter((x) => x.count > 0)
  // Charts show the 12 months of the year the date range ends in.
  const year = Number((A.to || today()).slice(0, 4))
  // HQ, Individual driver: one row per driver, with the cars they fuelled. Everyone with a
  // receipt in the year: bars split fleet card / cash. With drivers ticked: those drivers,
  // bars split by car (own car / general car / other car). The litre chart carries the
  // driver's fuel limit of each month (User setting; the limit that applied in that month).
  const byDriver = hq
  const byCar = byDriver && A.driverF.length > 0
  const shownDrivers = A.driverF.length ? A.driverF : [...new Set(rows.map((f) => f.driver || 'none'))]
  const limitsOf = (d) => Array.from({ length: 12 }, (_, m) => fuelLimitOn(limits, d, `${year}-${String(m + 1).padStart(2, '0')}`))
  const CAR_PARTS = [
    { key: 'own', color: '#2a78d6', label: 'Own car' },
    { key: 'general', color: '#8a5cd6', label: 'General car' },
    { key: 'other', color: '#94a3b8', label: 'Other / no car' }
  ]
  const driverRows = byDriver
    ? shownDrivers
        .map((d) => {
          const mine = rows.filter((f) => (f.driver || 'none') === d)
          const own = new Set(d === 'none' ? [] : ownCarIds(d))
          const kind = (f) => (own.has(f.vehicle_id) ? 'own' : isGeneral(vById.get(f.vehicle_id)) ? 'general' : 'other')
          // The car column: the driver's own car(s) from Machinery Profile, then the general cars
          // they fuelled — never the fleet card's own vehicle (a card is shared; its vehicle is
          // not the driver's car). All the driver's fuel is in the row whatever car it went into.
          const used = [...new Set(mine.map((f) => f.vehicle_id).filter(Boolean))]
          const cars = [...[...own].map((id) => ({ id, kind: 'own' })), ...used.filter((id) => !own.has(id) && isGeneral(vById.get(id))).map((id) => ({ id, kind: 'general' }))]
          // litres of each month of the year, against the limit of that month
          const monthL = Array(12).fill(0)
          for (const f of mine) if (String(f.fill_date).startsWith(String(year))) monthL[Number(String(f.fill_date).slice(5, 7)) - 1] += Number(f.litres || 0)
          const lims = limitsOf(d)
          const over = lims.reduce((n, lim, m) => n + (lim != null && monthL[m] > lim + 0.0005 ? 1 : 0), 0)
          return {
            id: d,
            name: d === 'none' ? 'No driver recorded' : who(d),
            cars,
            // card records left on the card's vehicle because no vehicle has this driver (see `fills`)
            noCar: mine.some((f) => f.noCar),
            nameOnly: String(d).startsWith('name:'),
            email: person.get(d)?.email || '',
            rows: byCar ? mine : mine.map((f) => ({ ...f, payment: f.source === 'card' ? 'fleet_card' : 'cash' })),
            limits: lims,
            limitNow: lims[year === Number(today().slice(0, 4)) ? Number(today().slice(5, 7)) - 1 : 11],
            over,
            maxL: Math.max(...monthL),
            monthL,
            series: byCar ? CAR_PARTS.map((p) => ({ ...p, test: (f) => kind(f) === p.key })) : undefined
          }
        })
        // by name, "No driver recorded" last
        .sort((a, b) => (a.id === 'none') - (b.id === 'none') || a.name.localeCompare(b.name))
    : []

  const linesOf = (vid) => rows.filter((f) => (f.vehicle_id || '') === vid).map((f) => ({ ...f, payment: f.source === 'card' ? 'fleet_card' : 'cash' }))
  // Driver column: the vehicle's drivers, then anyone else whose receipts are on it;
  // with a driver filter, only the people whose receipts are on it.
  const driverOf = (v) => {
    const claimants = [...new Set(rows.filter((f) => (f.vehicle_id || '') === v.id).map((f) => f.driver).filter(Boolean))]
    const own = (v.driver_ids?.length ? v.driver_ids : [v.driver_id]).filter(Boolean)
    const ids = A.driverF.length && claimants.length ? claimants : [...new Set([...own, ...claimants])]
    return ids.length ? ids.map(who).join(', ') : '—'
  }

  // Drivers to tick in a combination: everyone on a fleet card (every company of the tab), then
  // anyone else with a fleet card fill-up (e.g. taken off the card since). Each with their fleet
  // card(s) — number, company, the card's vehicle — and their own car(s) from Machinery Profile.
  const setChoices = (() => {
    if (!cardTab) return []
    const m = new Map()
    for (const c of cards) for (const d of driversOfCard(c)) m.set(d, [...(m.get(d) || []), c])
    for (const f of fills) if (f.source === 'card' && f.driver && !m.has(f.driver)) m.set(f.driver, [])
    const order = (c) => (c.status === 'active' ? 0 : ['cancelled'].includes(c.status) ? 2 : 1)
    return [...m.entries()]
      .map(([id, cs]) => ({
        id,
        name: who(id),
        nameOnly: String(id).startsWith('name:'),
        cards: cs
          .sort((a, b) => order(a) - order(b) || String(a.card_no || '').localeCompare(String(b.card_no || '')))
          .map((c) => ({ id: c.id, no: c.card_no || 'No card no.', co: coShort(c.company_id), plate: regOf(vById.get(c.vehicle_id)), status: c.status })),
        cars: ownCarIds(id)
          .map((v) => vById.get(v))
          .filter(Boolean)
          .map((v) => ({ id: v.id, reg: regOf(v), co: coShort(v.company_id) }))
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  })()
  async function storeSet(x) {
    const saved = await saveReportSet({ ...x, sort: x.id ? x.sort : sets.length }, setsLocal)
    setSets((list) => (list.some((y) => y.id === saved.id) ? list.map((y) => (y.id === saved.id ? saved : y)) : [...list, saved]))
    setSetId(saved.id)
    setEditSet(null)
  }
  async function dropSet(x) {
    await deleteReportSet(x.id, setsLocal)
    setSets((list) => list.filter((y) => y.id !== x.id))
    setSetId('all')
    setEditSet(null)
  }

  // printout title: the combination's name (e.g. HQ Vehicle; All Drivers when none) + Fuel Usage Record
  const recordTitle = `${activeSet ? activeSet.name : 'All Drivers'} Fuel Usage Record`
  const tabName = cardTab ? `Fleet Card Vehicle${activeSet ? ` · ${activeSet.name}` : ' · This company'}` : 'Estate Machinery'
  const dashTitle = activeSet ? activeSet.name : 'Fleet Card Fuel Usage'
  const names = (vals, opts, all) => (vals.length ? vals.map((v) => opts.find((o) => o.value === v)?.label).filter(Boolean).join(', ') : all)
  const filterLines =
    hq
      ? [
          ...(multi ? [`Company: ${names(A.coF, coOpts, `all (${src.companies.map((c) => companyLabel(c)).join(', ')})`)}`] : []),
          `Fleet card: ${names(A.cardF, cardOpts, 'all (fleet card and cash)')}`,
          `Driver: ${activeSet ? A.driverF.map(who).join(', ') || 'none' : names(A.driverF, driverOpts, 'all')} · Vehicle: ${names(A.vehicleF, vehicleOpts, 'all')}`
        ]
      : [
          `Machine type: ${names(A.typeF, typeOpts, 'all')} · Machine: ${names(A.machineF, machineOpts, 'all')}${locations.length ? ` · Location: ${names(A.locF, locOpts, 'all')}` : ''}${tanks.length ? ` · Diesel tank: ${names(A.tankF, tankOpts, 'all')}` : ''}`,
          `Diesel issued, from Estate Fuel Record · RM = litres x diesel price${prices[0] ? ` (now ${perL(prices[0].price)})` : ' (no price set)'}`
        ]

  // Table view. HQ: by vehicle (reg no. once as the title), each vehicle with
  // a Fleet card section, then a Cash claim section: receipt date, receipt
  // no., litre, RM/L, total amount and the remark (the receipt's own remark,
  // e.g. the other company to charge, then company · claim no. · claimant).
  // Estate: every diesel record, grouped by machine type.
  // By month: one row per vehicle and driver, the litres of each month of the year and the
  // highest month. Sorted by company, then plate, then driver.
  const monthRows = monthTab
    ? driverRows
        .map((d) => {
          // the car(s) the person drives (Machinery Profile, then general cars used), never the card's vehicle
          const cars = d.cars.map((c) => vById.get(c.id)).filter(Boolean)
          return {
            key: d.id,
            co: [...new Set(cars.map((v) => coShort(v.company_id)).filter(Boolean))].join(', '),
            plate: cars.map(regOf).join(', '),
            driver: d.name,
            months: d.monthL,
            limits: d.limits
          }
        })
        .filter((r) => r.months.some((v) => v > 0))
        .sort((a, b) => a.driver.localeCompare(b.driver))
    : []
  const detailGroups = (() => {
    const groups = new Map()
    const add = (key, title, order, row) => {
      if (!groups.has(key)) groups.set(key, { key, title, order, rows: [] })
      groups.get(key).rows.push(row)
    }
    for (const f of rows) {
      if (hq) {
        const c = f.source === 'card' ? cardOf(f) : null
        const v = vById.get(f.vehicle_id)
        const row = {
          id: `${f.source}-${f.id}`,
          date: f.fill_date,
          who: f.driver ? who(f.driver) : 'No driver recorded',
          vehicle: v ? regOf(v) : 'No vehicle',
          general: Boolean(v?.general_use),
          type: f.source === 'cash' ? 'Cash' : 'Fleet card',
          receipt: f.receipt_no || '',
          litres: Number(f.litres || 0),
          amount: Number(f.amount || 0),
          remark: f.remark || f.notes || '',
          // for the receipt pages of the printout (receipts on fuel claims only)
          claimed: Boolean(f.fromClaim),
          photo: f.fromClaim ? f.receipt_path || '' : '',
          claimedOn: f.claimedOn || '',
          claimNo: f.claimNo || '',
          card: f.source === 'cash' ? 'Cash' : c ? `Fleet card ${c.card_no}` : 'Fleet card'
        }
        row.cardNo = c?.card_no || ''
        // the company the receipt was claimed / recorded in (short name)
        row.claimCo = coShort(f.company_id || c?.company_id) || ''
        row.cardCo = c ? coTag(c.company_id) : ''
        row.cardLine = c?.card_no ? `Fleet card ${c.card_no}${row.cardCo ? ` (${row.cardCo})` : ''}` : ''
        // Bill to company chosen on the claim receipt (migration 20261229)
        row.billTo = f.bill_to_company_id ? billName(f.bill_to_company_id) : ''
        // no company name (the printout has the letterhead): claimed by the driver and the claim no.
        row.from = f.fromClaim ? [`Claimed by ${row.who}`, f.claimNo ? `Claim ${f.claimNo}` : ''].filter(Boolean).join(' · ') : f.driver ? `Driver ${row.who}` : ''
        // one group per vehicle and kind: fleet card first, then cash
        const vk = f.vehicle_id || ''
        const vOrder = v ? `a${regOf(v)}` : 'zz'
        add(`${vk}|${f.source}`, f.source === 'cash' ? 'Cash claim' : 'Fleet card', `${vOrder}|${f.source === 'card' ? 'a' : 'b'}`, row)
        groups.get(`${vk}|${f.source}`).vehicle = { key: vk, title: v ? regOf(v) : 'No vehicle recorded', name: v && v.reg_no && v.reg_no !== v.name ? v.name : '', general: Boolean(v?.general_use), co: v ? coTag(v.company_id) : '' }
        groups.get(`${vk}|${f.source}`).kind = f.source
      } else {
        const v = vById.get(f.vehicle_id)
        if (v && !listed.some((x) => x.id === v.id)) continue
        const type = v?.machine_type || 'No type'
        add(type, type, type, {
          id: f.id,
          type,
          date: f.fill_date,
          who: v ? vehicleLabel(v) : 'No machine recorded',
          vehicle: locations.find((l) => l.id === v?.location_id)?.name || '',
          litres: Number(f.litres || 0),
          amount: Number(f.amount || 0),
          remark: f.remark || ''
        })
      }
    }
    const out = [...groups.values()]
      .sort((a, b) => a.order.localeCompare(b.order))
      .map((g) => ({ ...g, rows: g.rows.sort((a, b) => a.date.localeCompare(b.date) || a.who.localeCompare(b.who)) }))
    // HQ: the vehicle title only above its first section; the fleet card section names the card(s)
    if (hq)
      out.forEach((g, i) => {
        g.first = i === 0 || out[i - 1].vehicle?.key !== g.vehicle?.key
        // (a card of another company carries that company's name)
        // the card no. is in each row's remark (Claimed by … · Claim …, Fleet card …, Bill to …)
        if (g.kind === 'card') g.title = 'Fleet card'
      })
    return out
  })()
  const detailTotal = detailGroups.reduce((t, g) => ({ litres: t.litres + g.rows.reduce((s, r) => s + r.litres, 0), amount: t.amount + g.rows.reduce((s, r) => s + r.amount, 0), n: t.n + g.rows.length }), { litres: 0, amount: 0, n: 0 })

  // Print. Chart view: a table, one row per person (HQ: who claimed / drove)
  // or per machine (estate), Jan – Dec litres and RM of the year, and the
  // average fuel price per litre. Table view: the receipts table, then (HQ)
  // every claimed receipt by date, one per page, "Claimed by … on …".
  // The dashboard as shown, A4 portrait. All drivers: the charts made for paper (10 drivers
  // a chart, DriverDashboard.jsx). Individual driver: the rows, with narrower name columns.
  async function printDash() {
    if (!dashBox.current) return
    setDashPrinting(true)
    try {
      await printElement(dashBox.current, {
        title: `${dashTitle} · ${year}`,
        lines: [`${company.name} · ${activeSet ? activeSet.name : company.name} · January – December ${year}`, ...filterLines, `Printed ${day(today())}`],
        css: [
          '.dash-screen { display: none !important; } .dash-print { display: block !important; } .dash-print > * { margin-bottom: 10px; }',
          '.dash-plot { width: auto !important; } .dash-plot svg { width: 100% !important; height: auto !important; }',
          '.dash-table-box { padding: 0 !important; } .dash-table { font-size: 11px; } .dash-table th, .dash-table td { padding: 4px 6px !important; }',
          '.dash-table th:nth-child(1) { width: 108px !important; } .dash-table th:nth-child(2) { width: 104px !important; } .dash-table th:nth-child(3) { width: 70px !important; }',
          '.dash-word { display: inline !important; } .minibars { min-width: 0 !important; }'
        ].join('\n')
      })
    } catch (e) {
      setError(e.message)
    } finally {
      setDashPrinting(false)
    }
  }
  // By month: only the table, A4 landscape, the whole table (no scrolling), under the
  // heading "HQ Vehicle Fuel Usage Record" and the year; no page tabs, filters or web address.
  async function printMonth() {
    if (!monthBox.current) return
    setPrinting(true)
    try {
      await printElement(monthBox.current, {
        title: recordTitle,
        lines: [String(dashYear)],
        landscape: true,
        css: '.month-print-pad { padding: 0 !important; } .month-print-pad table { width: 100% !important; font-size: 10px; } .month-print-pad th, .month-print-pad td { padding: 3px 4px !important; } .print-head h1 { font-size: 18px; } .print-head p:first-of-type { font-size: 14px; font-weight: 700; color: #0f172a; }'
      })
    } catch (e) {
      setError(e.message)
    } finally {
      setPrinting(false)
    }
  }
  async function print(withReceipts = true) {
    setPrinting(true)
    setPrintStep('')
    try {
      if (view === 'table') {
        // The summary table, then every claimed receipt by date, one per page.
        const claimed =
          hq && withReceipts
            ? detailGroups
                .flatMap((g) => g.rows)
                .filter((r) => r.claimed)
                .sort((a, b) => a.date.localeCompare(b.date) || (a.claimedOn || '').localeCompare(b.claimedOn || '') || a.who.localeCompare(b.who))
            : []
        const urls = await receiptUrls(claimed.map((r) => r.photo)).catch(() => ({}))
        // PDF receipts are printed too: their pages as pictures
        const pdfs = [...new Set(claimed.map((r) => r.photo).filter((p) => p && /\.pdf$/i.test(p)))]
        // several at a time (one by one was slow with many PDF receipts), with the count on the button
        const pdfImages = {}
        let done = 0
        setPrintStep(pdfs.length ? `Receipts 0/${pdfs.length}…` : '')
        const queue = [...pdfs]
        await Promise.all(
          Array.from({ length: Math.min(4, queue.length) }, async () => {
            while (queue.length) {
              const p = queue.shift()
              pdfImages[p] = await receiptPdfImages(p)
              setPrintStep(`Receipts ${++done}/${pdfs.length}…`)
            }
          })
        )
        setPrintStep('Opening…')
        await printUsageDetail({
          title: recordTitle,
          hq,
          groups: detailGroups,
          // a receipt with nothing attached gets no page (no "No receipt" sheet in the printout)
          receipts: claimed.filter((r) => r.photo).map((r) => ({ ...r, url: urls[r.photo] || '', pdf: /\.pdf$/i.test(r.photo), images: pdfImages[r.photo] || [] })).filter((r) => r.url || r.pdf),
          lines: hq ? [] : [`${company.name} · ${tabName}`, `${A.from ? day(A.from) : 'Start'} – ${A.to ? day(A.to) : 'today'}`, ...filterLines, `Printed ${day(today())}`]
        })
        return
      }
      // The whole year (Jan – Dec of the year the date range ends in), with the other filters.
      const yearRows =
        hq ? fills.filter(passHq) : issued.filter((f) => !A.machineF.length || A.machineF.includes(f.vehicle_id))
      const byKey = new Map()
      for (const f of yearRows) {
        if (!f.fill_date.startsWith(String(year))) continue
        if (tab === 'estate' && !listed.some((v) => v.id === f.vehicle_id)) continue
        const k = hq ? f.driver || 'none' : f.vehicle_id || 'none'
        const r = byKey.get(k) || {
          name: hq ? (k === 'none' ? 'No driver recorded' : who(k)) : k === 'none' ? 'No machine recorded' : vehicleLabel(vById.get(k)),
          litres: Array(12).fill(0),
          amount: Array(12).fill(0)
        }
        const m = Number(f.fill_date.slice(5, 7)) - 1
        r.litres[m] += Number(f.litres || 0)
        r.amount[m] += Number(f.amount || 0)
        byKey.set(k, r)
      }
      await printUsageTable({
        title: 'Reports',
        nameHeader: hq ? 'User' : 'Machine',
        year,
        rows: [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name)),
        lines: [
          `${company.name} · ${tabName}`,
          `Year ${year}, January – December`,
          ...filterLines,
          `Printed ${day(today())}`
        ]
      })
    } catch (e) {
      setError(e.message)
    } finally {
      setPrinting(false)
    }
  }

  // Print: one button; its list has Print table only / Print with attachment (the receipts too)
  const printBtn = (
            <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setPrintOpen(false)}>
              <Button variant="secondary" onClick={() => (monthTab ? printMonth() : hq ? setPrintOpen((o) => !o) : print(true))} disabled={loading || printing} aria-haspopup={hq ? 'menu' : undefined} aria-expanded={hq ? printOpen : undefined}>
                <IconPrint width={18} height={18} /> {printing ? printStep || 'Preparing…' : 'Print'}
                {hq && !monthTab && <span className="ml-0.5 text-xs">▾</span>}
              </Button>
              {hq && !monthTab && printOpen && (
                <div className="absolute right-0 top-full z-30 mt-1 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl" role="menu">
                  <button type="button" role="menuitem" onClick={() => (setPrintOpen(false), print(false))} className="block w-full px-4 py-2 text-left text-sm font-semibold text-slate-700 hover:bg-slate-100">
                    Print table only
                  </button>
                  <button type="button" role="menuitem" onClick={() => (setPrintOpen(false), print(true))} className="block w-full px-4 py-2 text-left text-sm font-semibold text-slate-700 hover:bg-slate-100" title="The table, then every claimed receipt (one per page)">
                    Print with attachment
                  </button>
                </div>
              )}
            </div>
  )
  const filterCount = [coF, cardF, activeSet ? [] : driverF, vehicleF].filter((x) => x.length).length

  return (
    <div className="space-y-4">
      <ErrorBox>{error}</ErrorBox>

      {loading ? (
        <Loading />
      ) : (
        <Card>
          <div ref={report}>
            {/* Tabs on top; each tab has its own filters below */}
            <div className="flex border-b border-slate-200">
              {[
                ['card', 'Fleet Card Vehicle (Details)'],
                ['cardMonth', 'Fleet Card Vehicle (By month)'],
                ['estate', 'Estate Machinery']
              ].map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => pickTab(k)}
                  data-noprint={tab === k ? undefined : ''}
                  className={`relative px-6 py-3 text-sm font-bold first:rounded-tl-2xl ${tab === k ? 'fx-tab-on bg-white text-brand' : 'bg-slate-50/60 text-slate-600 hover:bg-white/60'}`}
                >
                  {label}
                  {tab === k && <span className="fx-line absolute inset-x-0 bottom-0 h-0.5 bg-brand" />}
                </button>
              ))}
              <span className="flex-1 rounded-tr-2xl bg-slate-50/60" />
            </div>

            {/* Date range at the top left of the table, the search (reload) icon next to it; the
                other filters are on the column titles. Chart view has no column for the fleet card
                (HQ) or the location (estate), so those sit here too. */}
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2.5" data-noprint>
              {/* date boxes only as wide as the date; the button in the intranet's dark frame colour */}
              {hqChart ? (
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                  Year
                  <select value={dashYear} onChange={(e) => setDashYear(Number(e.target.value))} className={`${dateCls} !w-24 pr-8`}>
                    {dashYears.map((yy) => (
                      <option key={yy} value={yy}>
                        {yy}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                // one calendar: click the first day, then the last day (like booking a flight)
                <DateRangePicker
                  from={from}
                  to={to}
                  onChange={(f, t) => {
                    setFrom(f)
                    setTo(t)
                  }}
                />
              )}
              <button
                type="button"
                onClick={search}
                disabled={searching}
                title="Search (load the latest data again)"
                aria-label="Search"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 shadow-sm hover:bg-sky-100 disabled:opacity-60"
              >
                <IconSearch width={17} height={17} className={searching ? 'animate-pulse' : ''} />
              </button>
              {view !== 'table' && !hq && locations.length > 0 && <span className="ml-2">{F.loc()}</span>}
              {!hq && tanks.length > 0 && <span className="ml-2">{F.tank()}</span>}
              {hq && !allLoading && !cardOpts.some((o) => o.value !== 'cash') && <span className="text-[11px] text-amber-700">No fleet card with a card number in {company.name}.</span>}
              {cardTab && (
                <>
                {/* the filters (company, fleet card, driver, vehicle): a floating box under this icon */}
                <span className="relative">
                <button
                  type="button"
                  onClick={() => setFiltersOpen((o) => !o)}
                  aria-expanded={filtersOpen}
                  aria-label="Filters"
                  title="Filters: company, fleet card, driver, vehicle"
                  className={`relative flex h-9 w-9 items-center justify-center rounded-lg border shadow-sm ${filtersOpen || filterCount ? 'border-sky-300 bg-sky-100 text-sky-800' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'}`}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3 5h18l-7 8v6l-4 2v-8z" />
                  </svg>
                  {filterCount > 0 && <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">{filterCount}</span>}
                </button>
                {filtersOpen && (
                  <div className="absolute left-0 top-full z-30 mt-1.5 w-max max-w-[90vw] rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
                    <div className="flex flex-wrap items-center gap-3">
                      {multi && F.co()}
                      {F.card()}
                      {!activeSet && F.driver()}
                      {F.vehicle()}
                    </div>
                    <div className="mt-3 flex items-center justify-end gap-3 border-t border-slate-100 pt-2">
                      {filterCount > 0 && (
                        <button type="button" onClick={() => (setCoF([]), setCardF([]), setDriverF([]), setVehicleF([]))} className="text-xs font-semibold text-sky-700 hover:underline">
                          Clear filters
                        </button>
                      )}
                      <button type="button" onClick={() => setFiltersOpen(false)} className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                        Done
                      </button>
                    </div>
                  </div>
                )}
                </span>
                {/* This company is always there: ticked by itself whenever no combination is ticked.
                    Each one its own button. Press and hold a combination (or right-click it) for Edit. */}
                <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Driver combinations">
                  {[{ id: 'all', name: 'This company' }, ...sets].map((x) => {
                    const on = (activeSet?.id || 'all') === x.id
                    return (
                      <span key={x.id} className="relative inline-flex" data-setmenu={x.id}>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={on}
                          onClick={() => setSetId(x.id === 'all' || activeSet?.id === x.id ? 'all' : x.id)}
                          onContextMenu={x.id === 'all' ? undefined : (e) => (e.preventDefault(), setSetMenu(x.id))}
                          title={x.id === 'all' ? `Every driver of ${company.name}` : undefined}
                          className={`inline-flex h-9 select-none items-center gap-1 border px-3 text-xs font-semibold shadow-sm ${x.id === 'all' ? 'rounded-lg' : 'rounded-l-lg border-r-0'} ${on ? 'border-sky-300 bg-sky-100 text-sky-800' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'}`}
                        >
                          {on && <span aria-hidden="true">✓</span>}
                          {x.name}
                        </button>
                        {/* the arrow of a combination: its list (Edit: rename, change the drivers, delete) */}
                        {x.id !== 'all' && (
                          <button
                            type="button"
                            onClick={() => setSetMenu((m) => (m === x.id ? null : x.id))}
                            aria-haspopup="menu"
                            aria-expanded={setMenu === x.id}
                            aria-label={`${x.name}: options`}
                            className={`inline-flex h-9 w-7 items-center justify-center rounded-r-lg border text-[10px] shadow-sm ${on ? 'border-sky-300 bg-sky-100 text-sky-800 hover:bg-sky-200' : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100'}`}
                          >
                            ▾
                          </button>
                        )}
                        {setMenu === x.id && (
                          <span className="absolute left-0 top-full z-30 mt-1 min-w-full rounded-lg border border-slate-200 bg-white p-1 shadow-xl" role="menu">
                            <button type="button" role="menuitem" onClick={() => (setSetMenu(null), setEditSet(x))} className="flex h-8 w-full items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                              <IconPencil width={13} height={13} /> Edit
                            </button>
                          </span>
                        )}
                      </span>
                    )
                  })}
                </div>
                <Button size="sm" variant="secondary" onClick={() => setEditSet({})} title="Tick fleet card drivers and save them as a combination with a name">
                  <IconPlus width={14} height={14} /> New combination
                </Button>
                {setsLocal && sets.length > 0 && <span className="text-[11px] text-amber-700">Saved in this browser only until the SQL migration 20270316 is run.</span>}
                </>
              )}
              <span className="ml-auto">{printBtn}</span>
            </div>

            {/* Estate: litres out of each diesel tank (click one to show only that tank) */}
            {byTank.length > 0 && (
              <div className="flex flex-wrap items-stretch gap-2 border-b border-slate-200 px-4 py-2.5">
                <span className="self-center text-xs font-semibold uppercase tracking-wide text-slate-500">By diesel tank</span>
                {byTank.map((x) => {
                  const on = tankF.length === 1 && tankF[0] === x.value
                  return (
                    <button
                      key={x.value}
                      type="button"
                      onClick={() => setTankF(on ? [] : [x.value])}
                      className={`rounded-xl border px-3 py-1.5 text-left text-sm ${on ? 'border-brand bg-brand-light/50' : 'border-slate-200 hover:border-brand'}`}
                    >
                      <span className="block font-semibold text-slate-800">{x.label}</span>
                      <span className="text-xs text-slate-500">
                        {num(x.litres, 3, 3)} L{x.amount ? ` · ${money(x.amount)}` : ''} · {x.count} record{x.count === 1 ? '' : 's'}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {view === 'table' ? (
              monthTab ? <div ref={monthBox}><MonthTable rows={monthRows} year={dashYear} title={activeSet ? activeSet.name : company.name} /></div> : hq ? <VehicleTable groups={detailGroups} total={detailTotal} title={activeSet ? activeSet.name : company.name} /> : <DetailTable groups={detailGroups} total={detailTotal} hq={false} F={F} />
            ) : (
            <div ref={dashBox}>
            {hq && (
              <div className="relative px-4 pb-1 pt-4 text-center sm:pb-6" data-noprint>
                <h2 className="text-lg font-bold text-slate-800">{dashTitle}</h2>
                <div className="mt-2 sm:absolute sm:right-4 sm:top-4 sm:mt-0">
                  <Button variant="secondary" onClick={printDash} disabled={dashPrinting}>
                    <IconPrint width={18} height={18} /> {dashPrinting ? 'Preparing…' : 'Print'}
                  </Button>
                </div>
              </div>
            )}
            <>
            <div className="flex flex-wrap items-center justify-end gap-3 px-4 py-2 text-[11px] text-slate-600">
              {byDriver ? (
                <>
                  {(byCar ? CAR_PARTS : [{ key: 'card', color: FUEL_COLORS.card, label: 'Fleet card (KPDN)' }, { key: 'cash', color: FUEL_COLORS.cash, label: 'Cash' }]).map((p) => (
                    <span key={p.key} className="inline-flex items-center gap-1.5">
                      <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} /> {p.label}
                    </span>
                  ))}
                  {driverRows.some((d) => d.limits.some((v) => v != null)) && (
                    <>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block h-0.5 w-4" style={{ background: LIMIT }} /> Fuel limit (Litre / month)
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-bold" style={{ color: OVER }}>123</span> over the limit
                      </span>
                    </>
                  )}
                </>
              ) : hq ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: FUEL_COLORS.card }} /> Fleet card (KPDN)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: FUEL_COLORS.cash }} /> Cash
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: ISSUED_COLOR }} /> Diesel issued (from Estate Fuel Record)
                  </span>
                  <button
                    type="button"
                    data-noprint
                    onClick={() => setPricing(true)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold ${prices.length ? 'border-slate-200 text-slate-700 hover:border-brand hover:text-brand' : 'border-amber-300 bg-amber-50 text-amber-800'}`}
                    title="RM = litres x the diesel price on the record's date"
                  >
                    <IconPencil width={12} height={12} /> {prices.length ? `Diesel price: ${perL(prices[0].price)}` : 'Set the diesel price (RM chart is empty)'}
                  </button>
                </>
              )}
              <span className="font-semibold text-slate-700">{year}</span>
            </div>

            {byDriver ? (
              <div className="dash-table-box overflow-x-auto px-4 pb-4">
                <table className="dash-table w-full min-w-[980px] border border-slate-300 text-sm">
                  <thead>
                    <tr className="bg-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                      <th className={`w-44 px-4 py-2 ${CELL}`}>{activeSet ? 'Driver' : headCell(F.driver(), 'Driver')}</th>
                      <th className={`w-40 px-3 py-2 ${CELL}`}>{headCell(F.vehicle('Own car'), 'Own car')}</th>
                      <th className={`w-28 px-3 py-2 ${CELL}`} title="Fuel limit (User access), litres a month, for all the companies together">
                        Limit (L / month)
                      </th>
                      <th className={`px-3 py-2 ${CELL}`}>Monthly Fuel Usage (Litre)</th>
                      <th className={`px-3 py-2 ${CELL}`}>Monthly Fuel Expenses (RM)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {driverRows.length === 0 && (
                      <tr>
                        <td colSpan={5} className={CELL}>
                          <Empty>{activeSet && !(activeSet.drivers || []).length ? 'No driver in this combination: press Edit and tick the drivers.' : `No fuel receipt in ${year} for this filter.`}</Empty>
                        </td>
                      </tr>
                    )}
                    {driverRows.map((d) => (
                      <tr key={d.id} className="align-middle">
                        <td className={`px-4 py-2 ${CELL}`}>
                          <span className="font-semibold text-slate-800" title={d.nameOnly ? 'A driver without a user account' : d.email || undefined}>
                            {d.name}
                          </span>
                          {d.email && !cardTab && <span className="block break-all text-[11px] text-slate-400" data-noprint>{d.email}</span>}
                        </td>
                        <td className={`px-3 py-2 ${CELL}`}>
                          {d.cars.length === 0 ? (
                            <span className="text-[11px] text-slate-400">No own car in Machinery Profile</span>
                          ) : (
                            d.cars.map((c) => {
                              const part = CAR_PARTS.find((p) => p.key === c.kind)
                              return (
                                <span key={c.id || 'none'} className="flex flex-wrap items-center gap-x-1.5 py-0.5">
                                  {byCar && <span className="inline-block h-2 w-2 shrink-0 rounded-sm" style={{ background: part.color }} />}
                                  <span className="whitespace-nowrap font-semibold text-slate-800">{c.id ? regOf(vById.get(c.id)) : 'No vehicle'}</span>
                                  <span className="text-[11px] text-slate-400">{[c.kind === 'own' ? 'own' : c.kind === 'general' ? 'general' : '', coTag(vById.get(c.id)?.company_id)].filter(Boolean).join(' · ')}</span>
                                </span>
                              )
                            })
                          )}
                          {d.noCar && d.nameOnly && (
                            <span className="mt-1 block text-[11px] leading-4 text-amber-700" data-noprint>
                              A driver without a user account. On the fleet card, press “Link to user” beside this name.
                            </span>
                          )}
                        </td>
                        <td className={`px-3 py-2 text-right ${CELL}`}>
                          {d.limitNow != null ? (
                            <>
                              <span className="font-semibold tabular-nums text-slate-800">{num(d.limitNow, 2)}</span>
                              {d.over > 0 ? (
                                <span className="block text-[11px] font-semibold" style={{ color: OVER }}>
                                  over in {d.over} month{d.over === 1 ? '' : 's'}
                                </span>
                              ) : (
                                <span className="block text-[11px] text-slate-400">within</span>
                              )}
                            </>
                          ) : (
                            <span className="text-[11px] text-slate-400">No limit</span>
                          )}
                        </td>
                        <td className={`px-3 py-1.5 ${CELL}`}>
                          <MiniBars rows={d.rows} year={year} metric="litres" fmt={(x) => `${num(x, 1)} L`} series={d.series} limits={d.limits} onPick={cardTab ? (m) => setPick({ driver: d.id, month: m }) : undefined} />
                        </td>
                        <td className={`px-3 py-1.5 ${CELL}`}>
                          <MiniBars rows={d.rows} year={year} metric="amount" fmt={money} series={d.series} onPick={cardTab ? (m) => setPick({ driver: d.id, month: m }) : undefined} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="dash-table-box overflow-x-auto px-4 pb-4">
                <table className="dash-table w-full min-w-[980px] border border-slate-300 text-sm">
                  <thead>
                    <tr className="bg-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                      <th className={`w-44 px-4 py-2 ${CELL}`}>{hq ? headCell(F.vehicle('Vehicle reg no.'), 'Vehicle reg no.') : F.machine()}</th>
                      <th className={`w-40 px-3 py-2 ${CELL}`}>{hq ? headCell(F.driver(), 'Driver') : F.type()}</th>
                      <th className={`px-3 py-2 ${CELL}`}>Monthly Fuel Usage (Litre)</th>
                      <th className={`px-3 py-2 ${CELL}`}>Monthly Fuel Expenses (RM)</th>
                    </tr>
                  </thead>
                  {listed.length === 0 && (
                    <tbody>
                      <tr>
                        <td colSpan={4} className={CELL}>
                          <Empty>
                            {hqFiltered || A.vehicleF.length || A.typeF.length || A.machineF.length || A.locF.length
                              ? 'No vehicle for this filter.'
                              : hq
                                ? 'No HQ vehicles yet. Tick "HQ vehicle" in Machinery Profile.'
                                : 'No estate machines in Machinery Profile yet.'}
                          </Empty>
                        </td>
                      </tr>
                    </tbody>
                  )}
                  <tbody>
                    {listed.map((v) => (
                      <VehicleRow
                        key={v.id || 'none'}
                        v={v}
                        rows={linesOf(v.id)}
                        second={hq ? driverOf(v) : [v.machine_type || '—', locations.find((l) => l.id === v.location_id)?.name].filter(Boolean).join(' · ')}
                        year={year}
                        issued={!hq}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            </>
            </div>
            )}
          </div>
        </Card>
      )}
      {pick && cardTab && (
        <MonthsModal
          title={`${pick.driver === 'none' ? 'No driver recorded' : who(pick.driver)} · ${year}`}
          rows={rows.filter((f) => (f.driver || 'none') === pick.driver && String(f.fill_date).startsWith(String(year)))}
          month={pick.month}
          coOf={coOf}
          coName={(id) => coShort(id) || 'Other company'}
          first={company.id}
          onClose={() => setPick(null)}
        />
      )}
      {editSet && (
        <SetModal
          set={editSet}
          defaultName={`Combination ${sets.length + 1}`}
          start={editSet.id ? editSet.drivers || [] : driverF.filter((d) => d !== 'none')}
          choices={setChoices}
          loading={allLoading && !all}
          onSave={storeSet}
          onDelete={dropSet}
          onClose={() => setEditSet(null)}
        />
      )}
      {pricing && <PriceModal company={company} prices={prices} canEdit={access.can('fuel_record', 'edit')} onClose={() => setPricing(false)} onChanged={load} />}
    </div>
  )
}

// A driver combination: its name, and the fleet card drivers ticked. One row per driver:
// fleet card(s) (number · company · the card's vehicle) | driver | own car(s).
function SetModal({ set, defaultName, start, choices, loading, onSave, onDelete, onClose }) {
  const [name, setName] = useState(set.name || defaultName)
  const [picked, setPicked] = useState(() => new Set(start))
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const t = q.trim().toLowerCase()
  const hit = (c) => !t || [c.name, ...c.cards.flatMap((k) => [k.no, k.co, k.plate]), ...c.cars.flatMap((v) => [v.reg, v.co])].some((x) => String(x || '').toLowerCase().includes(t))
  // a driver saved in the combination but no longer on any list stays (and can be unticked)
  const gone = [...picked].filter((id) => !choices.some((c) => c.id === id)).map((id) => ({ id, name: String(id).startsWith('name:') ? id.slice(5) : 'Driver not on a fleet card now', cards: [], cars: [], gone: true }))
  const list = [...choices, ...gone].filter(hit)
  const toggle = (id) =>
    setPicked((p) => {
      const n = new Set(p)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const allOn = list.length > 0 && list.every((c) => picked.has(c.id))
  const tickAll = () =>
    setPicked((p) => {
      const n = new Set(p)
      for (const c of list) allOn ? n.delete(c.id) : n.add(c.id)
      return n
    })
  async function run(fn) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e.message || 'Could not save.')
      setBusy(false)
    }
  }
  function save() {
    if (!name.trim()) return setError('Give the combination a name.')
    if (!picked.size) return setError('Tick at least one driver.')
    run(() => onSave({ ...set, name: name.trim(), drivers: [...picked] }))
  }
  return (
    <Modal open onClose={onClose} title={set.id ? 'Edit combination · all drivers (across all companies)' : 'New combination · all drivers (across all companies)'} wide>
      <div className="space-y-3">
        <ErrorBox>{error}</ErrorBox>
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-xs font-medium text-slate-600">
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. HQ report" className={`${inputCls} mt-1 w-64`} />
          </label>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search driver, card or car…" className={`${inputCls} w-64`} />
          <span className="text-xs text-slate-500">{picked.size} ticked</span>
        </div>
        {loading ? (
          <Loading />
        ) : (
          <div className="max-h-[55vh] overflow-auto rounded-xl border border-slate-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50">
                <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="w-10 px-3 py-2">
                    <input type="checkbox" checked={allOn} onChange={tickAll} aria-label="Tick all shown" />
                  </th>
                  <th className="px-3 py-2">Fleet card</th>
                  <th className="px-3 py-2">Driver</th>
                  <th className="px-3 py-2">Own car</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.length === 0 && (
                  <tr>
                    <td colSpan={4}>
                      <Empty>{t ? 'Nobody matches the search.' : 'No fleet card driver.'}</Empty>
                    </td>
                  </tr>
                )}
                {list.map((c) => (
                  <tr key={c.id} onClick={() => toggle(c.id)} className={`cursor-pointer align-top ${picked.has(c.id) ? 'bg-brand/5' : 'hover:bg-slate-50'}`}>
                    <td className="px-3 py-2">
                      <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} onClick={(e) => e.stopPropagation()} aria-label={`Tick ${c.name}`} />
                    </td>
                    <td className="px-3 py-2">
                      {c.cards.length === 0 ? (
                        <span className="text-xs text-slate-400">{c.gone ? '—' : 'Not on a fleet card now'}</span>
                      ) : (
                        c.cards.map((k) => (
                          <span key={k.id} className="block whitespace-nowrap">
                            <span className="font-semibold tabular-nums text-slate-800">{k.no}</span>
                            <span className="text-xs text-slate-500">
                              {[k.co, k.plate].filter(Boolean).map((x) => ` · ${x}`).join('')}
                              {k.status && k.status !== 'active' ? ` · ${k.status === 'application' ? 'applying' : k.status}` : ''}
                            </span>
                          </span>
                        ))
                      )}
                    </td>
                    <td className="px-3 py-2 font-semibold text-slate-800">
                      {c.name}
                      {c.nameOnly && <span className="block text-[11px] font-normal text-slate-400">no user account</span>}
                    </td>
                    <td className="px-3 py-2">
                      {c.cars.length === 0 ? (
                        <span className="text-xs text-slate-400">—</span>
                      ) : (
                        c.cars.map((v) => (
                          <span key={v.id} className="block whitespace-nowrap">
                            <span className="font-semibold text-slate-800">{v.reg}</span>
                            {v.co && <span className="text-xs text-slate-500"> · {v.co}</span>}
                          </span>
                        ))
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {set.id && (
              <Button variant="secondary" disabled={busy} onClick={() => window.confirm(`Delete the combination "${set.name}"?`) && run(() => onDelete(set))}>
                <IconTrash width={16} height={16} /> Delete
              </Button>
            )}
          </span>
          <span className="flex gap-2">
            <Button variant="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={save}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </span>
        </div>
      </div>
    </Modal>
  )
}

// Fleet Card Vehicle tab, a bar clicked: the driver's year, a row per month, the litres and RM
// from each company (fleet card: the card's company; cash: the company of the claim), with the
// month that was clicked marked.
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
function MonthsModal({ title, rows, month, coOf, coName, first, onClose }) {
  const n2 = (v) => (v ? Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—')
  const n3 = (v) => (v ? Number(v).toLocaleString('en-MY', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) : '—') // litres
  // companies with fuel in the year: this company first, then by name
  const cos = [...new Set(rows.map(coOf))].sort((a, b) => (a === first ? 0 : 1) - (b === first ? 0 : 1) || coName(a).localeCompare(coName(b)))
  const cell = () => ({ litres: 0, amount: 0 })
  const grid = MONTH_NAMES.map(() => new Map(cos.map((c) => [c, cell()])))
  for (const f of rows) {
    const c = grid[Number(String(f.fill_date).slice(5, 7)) - 1]?.get(coOf(f))
    if (!c) continue
    c.litres += Number(f.litres) || 0
    c.amount += Number(f.amount) || 0
  }
  const sum = (cells) => cells.reduce((t, c) => ({ litres: t.litres + c.litres, amount: t.amount + c.amount }), cell())
  const colTotal = (co) => sum(grid.map((m) => m.get(co)))
  const all = sum(grid.flatMap((m) => [...m.values()]))
  const num2 = 'px-3 py-1.5 text-right tabular-nums'
  return (
    <Modal open onClose={onClose} title={title} wide>
      {rows.length === 0 ? (
        <Empty>No fuel in this year.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-xs font-semibold text-slate-600">
                <th rowSpan={2} className="border-b border-slate-200 px-3 py-2 text-left align-bottom">
                  Month
                </th>
                {cos.map((c) => (
                  <th key={c} colSpan={2} className="border-b border-l border-slate-200 px-3 py-1.5 text-center">
                    {coName(c)}
                  </th>
                ))}
                {cos.length > 1 && (
                  <th colSpan={2} className="border-b border-l border-slate-200 px-3 py-1.5 text-center">
                    Total
                  </th>
                )}
              </tr>
              <tr className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {[...cos, ...(cos.length > 1 ? ['total'] : [])].map((c) => (
                  <Fragment key={c}>
                    <th className="border-b border-l border-slate-200 px-3 py-1 text-right">Litre</th>
                    <th className="border-b border-slate-200 px-3 py-1 text-right">RM</th>
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {grid.map((m, i) => {
                const t = sum([...m.values()])
                return (
                  <tr key={i} className={i === month ? 'bg-brand/10 font-semibold' : t.litres || t.amount ? '' : 'text-slate-400'}>
                    <td className="px-3 py-1.5 text-slate-800">{MONTH_NAMES[i]}</td>
                    {cos.map((c) => (
                      <Fragment key={c}>
                        <td className={`border-l border-slate-100 ${num2}`}>{n3(m.get(c).litres)}</td>
                        <td className={num2}>{n2(m.get(c).amount)}</td>
                      </Fragment>
                    ))}
                    {cos.length > 1 && (
                      <>
                        <td className={`border-l border-slate-200 ${num2}`}>{n3(t.litres)}</td>
                        <td className={num2}>{n2(t.amount)}</td>
                      </>
                    )}
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 font-bold">
                <td className="px-3 py-2 text-xs uppercase tracking-wide text-slate-600">Total</td>
                {cos.map((c) => (
                  <Fragment key={c}>
                    <td className={`border-l border-slate-200 ${num2}`}>{n3(colTotal(c).litres)}</td>
                    <td className={num2}>{n2(colTotal(c).amount)}</td>
                  </Fragment>
                ))}
                {cos.length > 1 && (
                  <>
                    <td className={`border-l border-slate-200 ${num2}`}>{n3(all.litres)}</td>
                    <td className={num2}>{n2(all.amount)}</td>
                  </>
                )}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Modal>
  )
}

// Table view: groups (fleet card / cash, or machine type) with their receipts,
// a subtotal per group and the total.
function DetailTable({ groups, total, hq, F }) {
  // Type (fleet card / cash, or machine type) first and narrow; every other column the same width.
  const cols = hq ? 8 : 7
  const n2 = (v) => Number(v || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const n3 = (v) => Number(v || 0).toLocaleString('en-MY', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) // litres
  const even = `${(90 / (cols - 1)).toFixed(3)}%`
  const span = hq ? 5 : 4
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[960px] table-fixed text-sm">
        <colgroup>
          <col style={{ width: '10%' }} />
          {Array.from({ length: cols - 1 }, (_, i) => (
            <col key={i} style={{ width: even }} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-y border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="px-4 py-2">{hq ? F.card() : F.type()}</th>
            <th className="px-3 py-2">Date</th>
            <th className="px-3 py-2">{hq ? F.driver() : F.machine()}</th>
            <th className="px-3 py-2">{hq ? F.vehicle() : F.loc()}</th>
            {hq && <th className="px-3 py-2">Claim no.</th>}
            <th className="px-3 py-2 text-right">Litres</th>
            <th className="px-3 py-2 text-right">Amount (RM)</th>
            <th className="px-3 py-2">Remark</th>
          </tr>
        </thead>
        {groups.length === 0 && (
          <tbody>
            <tr>
              <td colSpan={cols}>
                <Empty>No fuel usage for this filter.</Empty>
              </td>
            </tr>
          </tbody>
        )}
        {groups.map((g) => {
          const l = g.rows.reduce((s, r) => s + r.litres, 0)
          const a = g.rows.reduce((s, r) => s + r.amount, 0)
          return (
            <tbody key={g.key} className="border-b border-slate-200">
              <tr className="bg-emerald-50/70">
                <td colSpan={cols} className="px-4 py-2 text-sm font-bold text-emerald-900">
                  {g.title}
                  <span className="ml-2 text-xs font-medium text-emerald-700">
                    {g.rows.length} {g.rows.length === 1 ? 'receipt' : 'receipts'}
                  </span>
                </td>
              </tr>
              {g.rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100 align-top">
                  <td className="px-4 py-2">
                    {hq ? (
                      <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${r.type === 'Cash' ? 'bg-amber-50 text-amber-800' : 'bg-sky-50 text-sky-800'}`}>{r.type}</span>
                    ) : (
                      <span className="text-slate-600">{r.type}</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">{day(r.date)}</td>
                  <td className="break-words px-3 py-2 text-slate-800">{r.who}</td>
                  <td className="break-words px-3 py-2 text-slate-700">
                    {r.vehicle}
                    {r.general && <span className="ml-1.5 rounded-full bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">general</span>}
                  </td>
                  {hq && <td className="px-3 py-2 text-slate-500">{r.claimNo || '—'}</td>}
                  <td className="px-3 py-2 text-right tabular-nums">{n3(r.litres)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{n2(r.amount)}</td>
                  <td className="break-words px-3 py-2 text-slate-600">{r.remark || ''}</td>
                </tr>
              ))}
              <tr className="border-t border-slate-200 font-semibold">
                <td colSpan={span} className="px-4 py-2 text-right text-xs uppercase tracking-wide text-slate-500">
                  Subtotal
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{n3(l)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{n2(a)}</td>
                <td />
              </tr>
            </tbody>
          )
        })}
        {groups.length > 0 && (
          <tfoot>
            <tr className="bg-slate-100 font-bold">
              <td colSpan={span} className="px-4 py-2.5 text-right text-xs uppercase tracking-wide text-slate-600">
                Total · {total.n} {total.n === 1 ? 'receipt' : 'receipts'}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">{n3(total.litres)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{n2(total.amount)}</td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}

// HQ table view: per vehicle (title once), a Fleet card section then a Cash
// claim section, each with its receipts and a subtotal; the total at the end.
// Columns: Receipt date, Receipt no., Litre, RM/L, Total amount, Remark.
// Fleet Card Vehicle (By month): company · plate · driver · litres of January … December · the highest month.
function MonthTable({ rows, year, title }) {
  const n = (v) => (v > 0 ? Number(v).toLocaleString('en-MY', { minimumFractionDigits: 0, maximumFractionDigits: 1 }) : '—')
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  if (!rows.length) return <Empty>No fuel usage in {year} for this filter.</Empty>
  const totals = MONTHS.map((_, i) => rows.reduce((t, r) => t + r.months[i], 0))
  const c = 'border border-slate-200 px-2 py-2 text-center'
  // the limit in force now (the latest month that has one)
  const limitNow = (r) => [...(r.limits || [])].reverse().find((x) => x != null)
  return (
    <div className="month-print-pad space-y-3 p-4">
      <h2 data-noprint className="text-center font-display text-xl font-extrabold tracking-tight text-slate-900">
        {title} · {year} <span className="text-sm font-semibold text-slate-500">(litres)</span>
      </h2>
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[1180px] border-collapse text-sm">
          <thead>
            <tr className="bg-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              <th rowSpan={2} className={c}>Company</th>
              <th rowSpan={2} className={c}>Vehicle</th>
              <th rowSpan={2} className={c}>Driver</th>
              {MONTHS.map((m) => (
                <th key={m} className={c}>
                  {m}
                </th>
              ))}
              <th rowSpan={2} className={`${c} bg-amber-50 text-amber-900`} title="Fuel limit set in User access, litres a month (all companies together)">Maximum usage (L / month)</th>
            </tr>
            {/* one cell under January – December: what the figures are */}
            <tr className="bg-slate-100 text-[11px] font-semibold tracking-wide text-slate-600">
              <th colSpan={12} className={c}>
                (Litre)
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              return (
                <tr key={r.key} className="hover:bg-slate-50/60">
                  <td className={`${c} font-semibold text-slate-700`}>{r.co || '—'}</td>
                  <td className={`${c} font-bold text-slate-900`}>{r.plate || '—'}</td>
                  <td className={`${c} text-slate-700`}>{r.driver}</td>
                  {r.months.map((v, i) => {
                    const over = r.limits?.[i] != null && v > r.limits[i] + 0.0005
                    return (
                      <td key={i} className={`${c} tabular-nums ${over ? 'bg-red-50 font-bold text-red-700' : 'text-slate-700'}`} title={over ? `Over the limit of ${n(r.limits[i])} L` : undefined}>
                        {n(v)}
                      </td>
                    )
                  })}
                  <td className={`${c} bg-amber-50 font-bold tabular-nums text-amber-900`}>{limitNow(r) != null ? n(limitNow(r)) : '—'}</td>
                </tr>
              )
            })}
            <tr className="bg-slate-100 font-bold">
              <td colSpan={3} className={`${c} text-xs uppercase tracking-wide text-slate-600`}>
                Total
              </td>
              {totals.map((v, i) => (
                <td key={i} className={`${c} tabular-nums`}>
                  {n(v)}
                </td>
              ))}
              <td className={`${c} bg-amber-50`} />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}

function VehicleTable({ groups, total, title }) {
  const n2 = (v) => Number(v || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const n3 = (v) => Number(v || 0).toLocaleString('en-MY', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) // litres
  const perL = (r) => (r.litres > 0 ? (r.amount / r.litres).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 3 }) : '—')
  const sum = (rows, k) => rows.reduce((s, r) => s + r[k], 0)
  const head = (
    <tr className="text-center text-[11px] font-semibold uppercase tracking-wide text-slate-500">
      <th className="px-4 py-1.5">Claim company</th>
      <th className="px-3 py-1.5">Receipt date</th>
      <th className="px-3 py-1.5">Receipt no.</th>
      <th className="px-3 py-1.5 text-center">Litre</th>
      <th className="px-3 py-1.5 text-center">RM/L</th>
      <th className="px-3 py-1.5 text-center">Total amount (RM)</th>
      <th className="px-3 py-1.5">Remark</th>
    </tr>
  )
  const cols = (
    <colgroup>
      {[11, 12, 12, 10, 9, 13].map((w, i) => (
        <col key={i} style={{ width: `${w}%` }} />
      ))}
      <col />
    </colgroup>
  )
  if (!groups.length) return <Empty>No fuel usage for this filter.</Empty>
  return (
    <div className="space-y-4 p-4">
      {title && <h2 className="text-center font-display text-xl font-extrabold tracking-tight text-slate-900">{title}</h2>}
      {groups.map((g, gi) => (
        <div key={g.key}>
          {g.first && (
            <h3 className="mb-2 mt-2 flex items-baseline gap-2 border-b-2 border-slate-800 pb-1 first:mt-0">
              <span className="font-display text-lg font-bold tracking-wide text-slate-900">{g.vehicle.title}</span>
              {g.vehicle.name && <span className="text-sm text-slate-500">{g.vehicle.name}</span>}
              {g.vehicle.co && <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">{g.vehicle.co}</span>}
              {g.vehicle.general && <span className="rounded-full bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">general</span>}
            </h3>
          )}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[820px] table-fixed text-sm">
              {cols}
              <thead>
                <tr className={g.kind === 'cash' ? 'bg-amber-50' : 'bg-sky-50'}>
                  <th colSpan={7} className={`px-4 py-2 text-left text-sm font-bold ${g.kind === 'cash' ? 'text-amber-900' : 'text-sky-900'}`}>
                    {g.title}
                  </th>
                </tr>
                {head}
              </thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.id} className="border-t border-slate-100 text-center align-middle">
                    <td className="break-words px-4 py-2 font-semibold text-slate-700">{r.claimCo || '—'}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-700">{day(r.date)}</td>
                    <td className="break-words px-3 py-2 text-slate-600">{r.receipt || '—'}</td>
                    <td className="px-3 py-2 text-center tabular-nums">{n3(r.litres)}</td>
                    <td className="px-3 py-2 text-center tabular-nums text-slate-600">{perL(r)}</td>
                    <td className="px-3 py-2 text-center font-semibold tabular-nums">{n2(r.amount)}</td>
                    <td className="break-words px-3 py-2">
                      {/* claimed by · claim no., then the Bill to company and the note, as plain text */}
                      {r.from && <span className="block text-xs text-slate-500">{r.from}</span>}
                      {r.cardLine && <span className="block text-xs text-slate-500">{r.cardLine}</span>}
                      {r.billTo && <span className="block font-semibold text-slate-800">Bill to {r.billTo}</span>}
                      {r.remark && <span className="block text-slate-700">{r.remark}</span>}
                    </td>
                  </tr>
                ))}
                <tr className="border-t border-slate-200 bg-slate-50/70 font-semibold">
                  <td colSpan={3} className="px-4 py-2 text-right text-xs uppercase tracking-wide text-slate-500">
                    Subtotal
                  </td>
                  <td className="px-3 py-2 text-center tabular-nums">{n3(sum(g.rows, 'litres'))}</td>
                  <td className="px-3 py-2 text-center tabular-nums text-slate-500">{sum(g.rows, 'litres') > 0 ? perL({ litres: sum(g.rows, 'litres'), amount: sum(g.rows, 'amount') }) : '—'}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{n2(sum(g.rows, 'amount'))}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
          {/* after the vehicle's last section: its totals per Bill to company */}
          {groups[gi + 1]?.vehicle?.key !== g.vehicle?.key && <VehicleBillTo rows={groups.filter((x) => x.vehicle?.key === g.vehicle?.key).flatMap((x) => x.rows)} title={g.vehicle?.title} />}
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-1 rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-bold">
        <span className="text-xs uppercase tracking-wide text-slate-600">
          Total · {total.n} {total.n === 1 ? 'receipt' : 'receipts'}
        </span>
        <span className="tabular-nums">{n3(total.litres)} L</span>
        <span className="tabular-nums">RM {n2(total.amount)}</span>
      </div>
      <BillToSummary rows={groups.flatMap((g) => g.rows)} />
    </div>
  )
}

// One vehicle: total per Bill to company (receipts without one = this company),
// and the vehicle total. Only when some receipt of the vehicle has a Bill to.
function VehicleBillTo({ rows, title }) {
  if (!rows.some((r) => r.billTo)) return null
  const n2 = (v) => Number(v || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const n3 = (v) => Number(v || 0).toLocaleString('en-MY', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) // litres
  const m = new Map()
  for (const r of rows) {
    const k = r.billTo || ''
    const t = m.get(k) || { name: r.billTo || 'Not billed to another company', n: 0, litres: 0, amount: 0 }
    t.n += 1
    t.litres += r.litres
    t.amount += r.amount
    m.set(k, t)
  }
  const list = [...m.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b))).map(([, t]) => t)
  const all = list.reduce((t, x) => ({ n: t.n + x.n, litres: t.litres + x.litres, amount: t.amount + x.amount }), { n: 0, litres: 0, amount: 0 })
  return (
    <div className="mt-2 ml-auto max-w-xl overflow-hidden rounded-xl border border-slate-300 text-sm">
      <p className="bg-slate-100 px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-slate-600">{title} · total by company</p>
      <table className="w-full">
        <tbody>
          {list.map((t) => (
            <tr key={t.name} className="border-t border-slate-100">
              <td className={`px-3 py-1.5 ${t.name.startsWith('Not billed') ? 'text-slate-500' : 'font-semibold text-slate-800'}`}>{t.name}</td>
              <td className="px-3 py-1.5 text-right tabular-nums text-slate-500">
                {t.n} {t.n === 1 ? 'receipt' : 'receipts'}
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums">{n3(t.litres)} L</td>
              <td className="px-3 py-1.5 text-right font-semibold tabular-nums">RM {n2(t.amount)}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold">
            <td className="px-3 py-1.5">Vehicle total</td>
            <td className="px-3 py-1.5 text-right tabular-nums">{all.n}</td>
            <td className="px-3 py-1.5 text-right tabular-nums">{n3(all.litres)} L</td>
            <td className="px-3 py-1.5 text-right tabular-nums">RM {n2(all.amount)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

/** Totals per Bill to company and month (the receipts charged to another
 * company), for the month-end billing: [{ name, months: [{ month, n, litres, amount }], n, litres, amount }] */
function billToTotals(rows) {
  const m = new Map()
  for (const r of rows) {
    if (!r.billTo) continue
    const co = m.get(r.billTo) || { name: r.billTo, byMonth: new Map(), n: 0, litres: 0, amount: 0 }
    const ym = r.date.slice(0, 7)
    const mo = co.byMonth.get(ym) || { month: ym, n: 0, litres: 0, amount: 0 }
    for (const t of [co, mo]) {
      t.n += 1
      t.litres += r.litres
      t.amount += r.amount
    }
    co.byMonth.set(ym, mo)
    m.set(r.billTo, co)
  }
  return [...m.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => ({ ...c, months: [...c.byMonth.values()].sort((a, b) => a.month.localeCompare(b.month)) }))
}
const monthName = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-MY', { month: 'long', year: 'numeric' })
function BillToSummary({ rows }) {
  const list = billToTotals(rows)
  if (!list.length) return null
  const n2 = (v) => Number(v || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const n3 = (v) => Number(v || 0).toLocaleString('en-MY', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) // litres
  const grand = list.reduce((t, c) => ({ n: t.n + c.n, litres: t.litres + c.litres, amount: t.amount + c.amount }), { n: 0, litres: 0, amount: 0 })
  return (
    <div className="overflow-hidden rounded-xl border border-slate-300">
      <p className="bg-slate-800 px-4 py-2 text-sm font-bold text-white">Bill to other companies · by month</p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <th className="px-4 py-1.5">Company</th>
            <th className="px-3 py-1.5">Month</th>
            <th className="px-3 py-1.5 text-right">Receipts</th>
            <th className="px-3 py-1.5 text-right">Litre</th>
            <th className="px-4 py-1.5 text-right">Total amount (RM)</th>
          </tr>
        </thead>
        {list.map((c) => (
          <tbody key={c.name} className="border-t border-slate-200">
            {c.months.map((mo, i) => (
              <tr key={mo.month} className={i ? 'border-t border-slate-100' : ''}>
                <td className="px-4 py-2 font-semibold text-slate-800">{i === 0 ? c.name : ''}</td>
                <td className="px-3 py-2 text-slate-700">{monthName(mo.month)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{mo.n}</td>
                <td className="px-3 py-2 text-right tabular-nums">{n3(mo.litres)}</td>
                <td className="px-4 py-2 text-right font-semibold tabular-nums">{n2(mo.amount)}</td>
              </tr>
            ))}
            {c.months.length > 1 && (
              <tr className="border-t border-slate-200 bg-slate-50 font-bold">
                <td className="px-4 py-2 text-right text-xs uppercase tracking-wide text-slate-500" colSpan={2}>
                  {c.name} total
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{c.n}</td>
                <td className="px-3 py-2 text-right tabular-nums">{n3(c.litres)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{n2(c.amount)}</td>
              </tr>
            )}
          </tbody>
        ))}
        <tfoot>
          <tr className="border-t-2 border-slate-800 bg-slate-100 font-bold">
            <td className="px-4 py-2 text-right text-xs uppercase tracking-wide text-slate-600" colSpan={2}>
              All companies
            </td>
            <td className="px-3 py-2 text-right tabular-nums">{grand.n}</td>
            <td className="px-3 py-2 text-right tabular-nums">{n3(grand.litres)}</td>
            <td className="px-4 py-2 text-right tabular-nums">{n2(grand.amount)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

// One vehicle: reg no. (and name), driver (or type), and the two small month
// charts. An estate machine (`issued`) has one colour: diesel issued.
function VehicleRow({ v, rows, second, year, issued }) {
  const plain = issued ? ISSUED_COLOR : undefined
  return (
    <tr className="align-middle">
      <td className={`px-4 py-2 font-semibold text-slate-800 ${CELL}`}>
        {v.reg_no || v.name}
        {v.reg_no && v.reg_no !== v.name && <span className="block text-xs font-normal text-slate-400">{v.name}</span>}
      </td>
      <td className={`px-3 py-2 text-slate-700 ${CELL}`}>{second}</td>
      <td className={`px-3 py-1.5 ${CELL}`}>
        <MiniBars rows={rows} year={year} metric="litres" fmt={(x) => `${num(x, 1)} L`} plain={plain} />
      </td>
      <td className={`px-3 py-1.5 ${CELL}`}>
        <MiniBars rows={rows} year={year} metric="amount" fmt={money} plain={plain} />
      </td>
    </tr>
  )
}

// Diesel price per litre, by date. A record's RM uses the newest price dated
// on or before the record, so an old price keeps applying to old months.
function PriceModal({ company, prices, canEdit, onClose, onChanged }) {
  const [date, setDate] = useState(today())
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(fn) {
    setBusy(true)
    setError('')
    try {
      await fn()
      await onChanged()
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }
  function add(e) {
    e.preventDefault()
    if (!(Number(price) > 0)) return setError('Enter the price per litre.')
    run(async () => {
      await saveDieselPrice(company.id, { effective_from: date, price: Number(price) })
      setPrice('')
    })
  }
  return (
    <Modal open onClose={onClose} title="Diesel price (RM per litre)">
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          The RM chart of estate machines is litres × this price. A price applies from its date until the next one, so add a new line when the
          price changes; earlier months keep the earlier price.
        </p>
        <ErrorBox>{error}</ErrorBox>
        {canEdit && (
          <form onSubmit={add} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
            <label className="block text-xs font-medium text-slate-600">
              From date
              <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={`${inputCls} mt-1`} />
            </label>
            <label className="block text-xs font-medium text-slate-600">
              RM per litre
              <input type="number" inputMode="decimal" min="0.001" step="0.001" required value={price} onChange={(e) => setPrice(e.target.value)} className={`${inputCls} mt-1`} placeholder="e.g. 2.95" />
            </label>
            <Button type="submit" disabled={busy}>
              Add
            </Button>
          </form>
        )}
        {prices.length === 0 ? (
          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">No price yet, so the RM chart is empty.{canEdit ? ' Add the first one above.' : ' Ask someone who may edit fuel usage records to add it.'}</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {prices.map((p, i) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="text-slate-700">
                  From {day(p.effective_from)}
                  {i === 0 && p.effective_from <= today() && <span className="ml-2 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700">current</span>}
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-semibold tabular-nums text-slate-900">{perL(p.price)}</span>
                  {canEdit && (
                    <button disabled={busy} onClick={() => window.confirm(`Remove the price from ${day(p.effective_from)}?`) && run(() => deleteDieselPrice(p.id))} className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove price">
                      <IconTrash width={16} height={16} />
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  )
}
