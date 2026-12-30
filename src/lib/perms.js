import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase.js'
import { useAuth } from '../auth/AuthContext.jsx'

// One permission matrix per user and company (table machinery_user_perms,
// column perms = {"section": ["action", …]}). Super admins can do everything.
// This file is the single description of modules → sections → actions; the
// database checks the same keys with machinery_can(company, section, action).

export const PERMS_TABLE = 'machinery_user_perms'

export const ACTION_LABELS = {
  view: 'View',
  add: 'Add',
  edit: 'Edit',
  delete: 'Delete',
  solve: 'Solve / close case',
  send: 'Send to supplier',
  view_all: 'See all users’ claims',
  approve: 'Approve / reject',
  pay: 'Mark paid',
  for_others: 'Submit claims for another person'
}

export const MODULES = [
  {
    key: 'machinery',
    label: 'Machinery Manage',
    sections: [
      {
        key: 'work',
        label: 'Maintenance Work Manage',
        actions: ['view', 'add', 'edit', 'delete'],
        special: ['solve', 'send'],
        hint: 'Cases from the mobile app and WhatsApp: pending / solved, supplier, notes'
      },
      { key: 'machines', label: 'Machinery Profile', actions: ['view', 'add', 'edit', 'delete'], special: [] },
      { key: 'suppliers', label: 'Supplier / Workshop Profile List', actions: ['view', 'add', 'edit', 'delete'], special: [] },
      { key: 'records', label: 'Machinery Record', actions: ['view', 'add', 'edit', 'delete'], special: [], hint: 'Meter readings (SMU) and diesel tank dipping' }
    ]
  },
  {
    key: 'machtrek',
    label: 'MachTrek',
    sections: [
      { key: 'machtrek', label: 'MachTrek', actions: ['view'], special: [], hint: 'Work records from the operators, payroll, claim forms and dashboard' },
      { key: 'piece_rate', label: 'Machinery Piece Rate', actions: ['view', 'edit'], special: [], hint: 'Piece rates and hourly rate of each machine, used by MachTrek to work out pay' }
    ]
  },
  {
    key: 'worker',
    label: 'Worker CMMS',
    sections: [
      { key: 'worker', label: 'Worker CMMS', actions: ['view'], special: [], hint: 'Machinery in Mantap, Nursery and other systems. Which modules inside: that system’s own user setting' },
      { key: 'worker_setting', label: 'System setting', actions: ['view', 'edit'], special: [], hint: 'Which system may open which Worker CMMS module. One setting for every company' }
    ]
  },
  {
    key: 'fuel',
    label: 'Fuel Manage',
    sections: [
      {
        key: 'claims',
        label: 'Fuel Claims',
        actions: ['view', 'add', 'edit', 'delete'],
        special: ['view_all', 'approve', 'pay', 'for_others'],
        hint: 'View / add / edit / delete apply to the person’s own claims'
      },
      { key: 'usage', label: 'Reports', actions: ['view', 'add', 'delete'], special: [] },
      { key: 'fuel_record', label: 'Estate Fuel Record', actions: ['view', 'add', 'edit', 'delete'], special: [], hint: 'Fuel issued to machines from the company tank' },
      { key: 'cards', label: 'Fleet Card Manage', actions: ['view', 'add', 'edit', 'delete'], special: [] },
      { key: 'report', label: 'Report', actions: ['view'], special: [] }
    ]
  }
]

const VIEW = { key: 'view', label: 'View', actions: ['view'] }
// User Access screen: main module (an icon on the CMMS 2 main page) → its pages (sub modules)
// → the functions of each page, one tick each. A tick gives a set of actions in the matrix;
// "approvers" marks the option that carries the list of people whose claims this user
// approves (perms.approve_for). `adminKey`: whose module admins may set it ('machinery' / 'fuel').
// Master Setting and User Access have no ticks: they follow "Admin of this module".
export const ROLE_MODEL = [
  {
    key: 'machinery',
    label: 'Machinery Manage',
    sections: ['work', 'machines', 'records'],
    pages: [
      {
        section: 'work',
        label: 'Repair & Maintenance Work Manage',
        options: [
          VIEW,
          { key: 'edit', label: 'Edit case', actions: ['edit'] },
          { key: 'send', label: 'Approve & send to workshop', actions: ['send'] },
          { key: 'solve', label: 'Solve / close case', actions: ['solve'] },
          { key: 'delete', label: 'Delete case', actions: ['delete'] }
        ]
      },
      {
        section: 'machines',
        label: 'Machinery Profile',
        options: [
          VIEW,
          { key: 'add', label: 'Add machine', actions: ['add'] },
          { key: 'edit', label: 'Edit machine & renewals', actions: ['edit'] },
          { key: 'delete', label: 'Delete machine', actions: ['delete'] }
        ]
      },
      {
        section: 'records',
        label: 'Monthly Record',
        options: [
          VIEW,
          { key: 'add', label: 'Add record', actions: ['add'] },
          { key: 'edit', label: 'Edit record', actions: ['edit'] },
          { key: 'delete', label: 'Delete record', actions: ['delete'] }
        ]
      }
    ]
  },
  {
    key: 'supplier_list',
    label: 'Supplier List',
    adminKey: 'machinery',
    sections: ['suppliers'],
    pages: [
      {
        section: 'suppliers',
        label: 'Supplier / Workshop',
        options: [
          VIEW,
          { key: 'add', label: 'Add supplier', actions: ['add'] },
          { key: 'edit', label: 'Edit supplier', actions: ['edit'] },
          { key: 'delete', label: 'Delete supplier', actions: ['delete'] }
        ]
      }
    ]
  },
  {
    key: 'fuel',
    label: 'Fuel Manage',
    sections: ['claims', 'usage', 'cards', 'report', 'fuel_record'],
    pages: [
      {
        section: 'claims',
        label: 'Fuel Claims',
        options: [
          { key: 'own', label: 'Own claims (submit, edit, delete)', actions: ['view', 'add', 'edit', 'delete'] },
          { key: 'all', label: 'View all users’ claims', actions: ['view_all'] },
          { key: 'approve', label: 'Approve claims', actions: ['approve'], approvers: true },
          { key: 'pay', label: 'Accountant: mark paid', actions: ['pay'] },
          { key: 'for_others', label: 'Submit claims for another person (e.g. a driver who is away)', actions: ['for_others'] }
        ]
      },
      {
        section: 'cards',
        label: 'Fleet Card Manage',
        options: [
          VIEW,
          { key: 'add', label: 'Add card / reload', actions: ['add'] },
          { key: 'edit', label: 'Edit card / reload', actions: ['edit'] },
          { key: 'delete', label: 'Delete card / reload', actions: ['delete'] }
        ]
      },
      {
        section: 'usage',
        label: 'Reports',
        options: [
          VIEW,
          { key: 'add', label: 'Record card fill-ups', actions: ['add'] },
          { key: 'delete', label: 'Delete card fill-ups', actions: ['delete'] }
        ]
      },
      {
        section: 'fuel_record',
        label: 'Estate Fuel Record',
        options: [
          VIEW,
          { key: 'add', label: 'Add record', actions: ['add'] },
          { key: 'edit', label: 'Edit record', actions: ['edit'] },
          { key: 'delete', label: 'Delete record', actions: ['delete'] }
        ]
      },
      { section: 'report', label: 'Report (old)', options: [VIEW] }
    ]
  },
  // The phone screens. Which modules inside (Diesel, Service, MachTrek) is set by the system
  // the person signs in through (Mantap: MANTAP User Setting).
  {
    key: 'worker',
    label: 'CMMS Worker Portal',
    adminKey: 'machinery',
    sections: ['worker', 'worker_setting'],
    pages: [
      { section: 'worker', label: 'Worker CMMS (phone screens)', options: [{ key: 'view', label: 'Use', actions: ['view'] }] },
      {
        section: 'worker_setting',
        label: 'System setting',
        options: [VIEW, { key: 'edit', label: 'Change which system opens which module', actions: ['edit'] }]
      }
    ]
  },
  // The office side of MachTrek; operators record from the phone (Worker CMMS → MachTrek).
  {
    key: 'machtrek',
    label: 'MachTrek',
    adminKey: 'machinery',
    sections: ['machtrek'],
    pages: [{ section: 'machtrek', label: 'Records, payroll, claim forms, dashboard', options: [{ key: 'view', label: 'Use', actions: ['view'] }] }]
  },
  {
    key: 'piece_rate',
    label: 'Machinery Piece Rate',
    adminKey: 'machinery',
    sections: ['piece_rate'],
    pages: [{ section: 'piece_rate', label: 'Piece rates & hourly rate of each machine', options: [VIEW, { key: 'edit', label: 'Change rates', actions: ['edit'] }] }]
  }
]

export const approveFor = (perms) => (Array.isArray(perms?.approve_for) ? perms.approve_for : [])
// Fuel claims for another person: perms.claims 'for_others' + perms.for_others_for = [user ids] (none = anyone)
export const forOthersFor = (perms) => (Array.isArray(perms?.for_others_for) ? perms.for_others_for : [])
// Fleet card top-up requests: perms.topup = ['approve'] and perms.topup_approve_for = [user ids].
// Only the people named: an 'approve' tick with nobody named approves nobody (super admins: everyone).
export const topupApproveFor = (perms) => (Array.isArray(perms?.topup_approve_for) ? perms.topup_approve_for : [])
/** May the signed-in user approve / reject top-up requests of this person? */
export const canApproveTopup = (perms, isSuper, requesterId) => {
  if (isSuper) return true
  if (!has(perms, 'topup', 'approve')) return false
  return topupApproveFor(perms).includes(requesterId)
}

/** May the signed-in user approve / reject claims of this claimant? Only when named as their approver
 * (Fuel Manage → User setting); super admins approve everyone. */
export const canApproveClaimant = (perms, isSuper, claimantId) => {
  if (isSuper) return true
  if (!has(perms, 'claims', 'approve')) return false
  return approveFor(perms).includes(claimantId)
}

/** May the signed-in user open this claimant's claims for review? Approver of that person, or accountant. */
export const canReviewClaimant = (perms, isSuper, claimantId) =>
  canApproveClaimant(perms, isSuper, claimantId) || has(perms, 'claims', 'pay')

// User setting: a person's role in Fuel Manage (one per person).
//   Normal user   own claims
//   Accountant    sees every user's submitted claims, marks approved claims paid
//   Procurement   sees every fleet card top-up request, marks them topped up
// Anyone can be named as an approver (claims: approve_for, top-up requests:
// topup_approve_for); that is set beside the role, not by it.
// The role is kept in perms.fuel_role = [role]; people saved before that get
// it from their rights (pay → accountant, topup process → procurement).
export const FUEL_ROLES = [
  ['user', 'Normal user'],
  ['accountant', 'Accountant'],
  ['procurement', 'Procurement']
]
export function fuelRole(perms) {
  const marked = Array.isArray(perms?.fuel_role) ? perms.fuel_role[0] : null
  if (FUEL_ROLES.some(([k]) => k === marked)) return marked
  if (has(perms, 'claims', 'pay')) return 'accountant'
  if (has(perms, 'topup', 'process')) return 'procurement'
  return 'user'
}
/** perms with the role applied (approver rights are left as they are). */
export function withFuelRole(perms, role) {
  const claims = new Set(perms?.claims || [])
  const topup = new Set(perms?.topup || [])
  if (!fuelOff(perms).includes('claims')) for (const a of ['view', 'add', 'edit', 'delete']) claims.add(a)
  for (const a of ['view_all', 'pay']) claims.delete(a)
  topup.delete('process')
  const next = { ...perms, fuel_role: [role] }
  if (role === 'accountant') {
    claims.add('view_all')
    claims.add('pay')
  }
  if (role === 'procurement') {
    topup.add('process')
    next.cards = [...new Set([...(perms?.cards || []), 'view'])]
  }
  next.claims = [...claims]
  next.topup = [...topup]
  if (!next.topup.length) delete next.topup
  return next
}

// User setting → Pages: which Fuel Manage pages a person can see, and how much
// they can do there. Each level is the set of rights it gives in the section(s).
// The MJM Intranet Fuel Claims icon gives: Fuel Claims (own claims), Reports
// (View) and Fleet Card Manage (View) (migration 20270212). Setting one of
// these Off also puts it in perms.fuel_off so the icon does not give it back.
// Claims Approval (approvers) and the all-claims list (accountants) are not
// set here: they follow "Claims approved by" and the Accountant role.
export const FUEL_PAGES = [
  {
    key: 'claims',
    label: 'Fuel Claims',
    sections: ['claims'],
    levels: [
      ['off', 'Off', []],
      ['own', 'Own claims', ['view', 'add', 'edit', 'delete']]
    ],
    hint: 'Submit, edit and delete their own fuel claims'
  },
  {
    key: 'fuel_record',
    label: 'Estate Fuel Record',
    sections: ['fuel_record'],
    levels: [
      ['off', 'Off', []],
      ['view', 'View', ['view']],
      ['add', 'Add', ['view', 'add']],
      ['full', 'Full', ['view', 'add', 'edit', 'delete']]
    ],
    hint: 'Diesel issued to machines from the company tank. Add = key in records; Full = also edit and delete'
  },
  {
    key: 'cards',
    label: 'Fleet Card Manage',
    sections: ['cards'],
    levels: [
      ['off', 'Off', []],
      ['view', 'View', ['view']],
      ['manage', 'Manage', ['view', 'add', 'edit', 'delete']]
    ],
    hint: 'Fleet cards, drivers, balances and reloads. Manage = add / edit cards and reloads'
  },
  {
    key: 'usage',
    label: 'Reports',
    sections: ['usage', 'report'],
    levels: [
      ['off', 'Off', []],
      ['view', 'View', ['view']],
      ['manage', 'Manage', ['view', 'add', 'delete']]
    ],
    hint: 'Monthly fuel usage reports. Manage = also record / delete fleet card fill-ups'
  }
]
const PAGE_ACTIONS = { claims: ['view', 'add', 'edit', 'delete'], fuel_record: ['view', 'add', 'edit', 'delete'], cards: ['view', 'add', 'edit', 'delete'], usage: ['view', 'add', 'delete'], report: ['view'] }
export const fuelOff = (perms) => (Array.isArray(perms?.fuel_off) ? perms.fuel_off : [])
// What the Intranet Fuel Claims icon gives on each page (unless the page is in fuel_off)
export const ICON_FUEL_PAGES = { claims: 'own', usage: 'view', cards: 'view' }
/** A person's level on a page ('off', 'view', …). iconFuel: the person has the Intranet Fuel Claims icon. */
export function pageLevel(perms, page, iconFuel = false) {
  const off = fuelOff(perms).includes(page.key)
  if (page.key === 'claims') {
    if (off) return 'off'
    return iconFuel || has(perms, 'claims', 'add') ? 'own' : 'off'
  }
  const sec = page.sections[0]
  let best = page.key === 'usage' && has(perms, 'report', 'view') ? 'view' : 'off' // old "Report" right
  if (iconFuel && !off && ICON_FUEL_PAGES[page.key]) best = ICON_FUEL_PAGES[page.key]
  for (const [k, , acts] of page.levels) if (acts.length && acts.every((a) => has(perms, sec, a))) best = k
  return best
}
/** perms with a page set to a level (other rights in the section, e.g. approve / pay, stay). */
export function withPageLevel(perms, page, level) {
  const acts = page.levels.find(([k]) => k === level)?.[2] || []
  const next = { ...perms }
  for (const sec of page.sections) {
    const keep = (perms?.[sec] || []).filter((a) => !PAGE_ACTIONS[sec].includes(a))
    const give = sec === 'report' ? acts.filter((a) => a === 'view') : acts.filter((a) => PAGE_ACTIONS[sec].includes(a))
    const list = [...new Set([...keep, ...give])]
    if (list.length) next[sec] = list
    else delete next[sec]
  }
  if (ICON_FUEL_PAGES[page.key]) {
    const off = new Set(fuelOff(perms))
    if (level === 'off') off.add(page.key)
    else off.delete(page.key)
    if (off.size) next.fuel_off = [...off]
    else delete next.fuel_off
  }
  return next
}

export const FUEL_SECTIONS = ['claims', 'usage', 'cards', 'report', 'fuel_record', 'topup']
export const MACHINERY_SECTIONS = ['work', 'machines', 'suppliers']

export const has = (perms, section, action) => Array.isArray(perms?.[section]) && perms[section].includes(action)
export const hasAny = (perms, sections) => sections.some((s) => (perms?.[s] || []).length > 0)

/** Short summary of a perms object: "Machinery Manage: 2 sections · Fuel Manage: 1 section" */
export function summarize(perms) {
  return MODULES.map((m) => {
    const n = m.sections.filter((s) => (perms?.[s.key] || []).length > 0).length
    return n ? `${m.label}: ${n} section${n === 1 ? '' : 's'}` : null
  })
    .filter(Boolean)
    .join(' · ')
}

// ---- data --------------------------------------------------------------------

export async function listCompanyPerms(companyId) {
  const { data, error } = await supabase.from(PERMS_TABLE).select('user_id, perms, updated_at').eq('company_id', companyId)
  if (error) throw friendly(error)
  return data || []
}

export async function getUserPerms(companyId, userId) {
  const { data, error } = await supabase
    .from(PERMS_TABLE)
    .select('perms')
    .eq('company_id', companyId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw friendly(error)
  return data?.perms || {}
}

/**
 * Save a person's access. Super admins write the whole row; a module admin
 * passes { modules: ['fuel'] } and only those modules' parts change
 * (database function machinery_save_module_perms).
 */
export async function savePerms(companyId, userId, perms, { modules } = {}) {
  const clean = Object.fromEntries(Object.entries(perms).filter(([k, v]) => Array.isArray(v) && (v.length || k === 'approve_for')))
  if (!has(clean, 'claims', 'approve')) delete clean.approve_for
  if (!has(clean, 'topup', 'approve')) delete clean.topup_approve_for
  if (!has(clean, 'claims', 'for_others')) delete clean.for_others_for
  if (modules) {
    for (const m of modules) {
      const { error } = await supabase.rpc('machinery_save_module_perms', { p_company: companyId, p_user: userId, p_module: m, p_perms: clean })
      if (error) throw friendly(error)
    }
    return
  }
  const { error } = await supabase
    .from(PERMS_TABLE)
    .upsert({ company_id: companyId, user_id: userId, perms: clean }, { onConflict: 'company_id,user_id' })
  if (error) throw friendly(error)
}

// Module admins: perms.admin = ['machinery', 'fuel']
export const MODULE_ADMIN_LABEL = { machinery: 'Machinery Manage admin', fuel: 'Fuel Manage admin' }
export const adminModules = (perms) => (Array.isArray(perms?.admin) ? perms.admin.filter((m) => MODULE_ADMIN_LABEL[m]) : [])

export async function removePerms(companyId, userId) {
  const { error } = await supabase.from(PERMS_TABLE).delete().eq('company_id', companyId).eq('user_id', userId)
  if (error) throw friendly(error)
}

/** The signed-in user's matrix for a company: { loaded, perms, can(section, action), any(sections) } */
/**
 * The modules the CMMS 2 main page shows a person in a company (PortalHome), from their rights
 * (`perms` = usePerms). Also used by the top bar: a person whose only module is Fuel Manage
 * goes from the Fuel Manage main page straight back to MJM Intranet.
 */
export function portalModules(company, perms, isSuperAdmin) {
  if (!company) return {}
  return {
    cmms: Boolean(company.cmms_enabled && perms.any(['work', 'machines', 'suppliers'])),
    fuel: Boolean(company.diesel_enabled && perms.any(['claims', 'usage', 'cards', 'report', 'fuel_record', 'topup'])),
    // Worker CMMS: the phone screens (worker), and / or its System setting
    worker: Boolean(perms.can('worker', 'view') || (company.cmms_enabled && perms.can('worker_setting', 'edit'))),
    // Worker CMMS setting (one for every company): super admins, and people given it in User Access
    workerSetting: Boolean(isSuperAdmin || (company.cmms_enabled && perms.can('worker_setting', 'edit'))),
    // MachTrek (office side) and the Piece Rate setting it pays by
    machtrek: Boolean(company.cmms_enabled && perms.can('machtrek', 'view')),
    pieceRate: Boolean(company.cmms_enabled && perms.can('piece_rate', 'view')),
    // User Access: super admins, and module admins (for their module)
    userAccess: Boolean(isSuperAdmin || perms.adminModules.length > 0)
  }
}

export function usePerms(companyId) {
  const { user, isSuperAdmin } = useAuth()
  // `key`: the company / person / super admin the loaded rights belong to. While
  // they are being loaded for a new key the old ones do not count (loaded =
  // false), so a page never shows "No access" for a moment before the real rights arrive.
  const key = `${companyId || ''}|${user?.id || ''}|${isSuperAdmin ? 1 : 0}`
  const [state, setState] = useState({ loaded: false, perms: {}, error: '', key: null })
  useEffect(() => {
    if (!companyId || !user) return setState({ loaded: true, perms: {}, error: '', key })
    // super admins: their own row too (who they are named to approve; everything else is allowed anyway)
    let active = true
    // Role setup + what the MJM Intranet icons give (machinery_my_perms); before
    // that migration, just the Role setup row.
    supabase
      .rpc('machinery_my_perms', { p_company: companyId })
      .then(({ data, error }) => {
        if (error && ['PGRST202', '42883'].includes(error.code))
          return supabase.from(PERMS_TABLE).select('perms').eq('company_id', companyId).eq('user_id', user.id).maybeSingle().then((r) => ({ data: r.data?.perms, error: r.error }))
        return { data, error }
      })
      .then(({ data, error }) => active && setState({ loaded: true, perms: data || {}, error: error && !isSuperAdmin ? friendly(error).message : '', key }))
    return () => {
      active = false
    }
  }, [companyId, user, isSuperAdmin]) // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(
    () => ({
      ...state,
      loaded: state.loaded && state.key === key,
      super: isSuperAdmin,
      can: (section, action) => isSuperAdmin || has(state.perms, section, action),
      any: (sections) => isSuperAdmin || hasAny(state.perms, sections),
      reviewable: (claimantId) => canReviewClaimant(state.perms, isSuperAdmin, claimantId),
      approves: (claimantId) => canApproveClaimant(state.perms, isSuperAdmin, claimantId),
      // named as this person's approver in User setting (super admins too: only the people named)
      approvesNamed: (claimantId) => canApproveClaimant(state.perms, false, claimantId),
      // Admin of a module ('machinery' / 'fuel'): sets that module's user access
      adminOf: (module) => isSuperAdmin || adminModules(state.perms).includes(module),
      adminModules: isSuperAdmin ? Object.keys(MODULE_ADMIN_LABEL) : adminModules(state.perms),
      approveFor: approveFor(state.perms),
      approvesTopup: (requesterId) => canApproveTopup(state.perms, isSuperAdmin, requesterId),
      // Fuel Manage role (User setting): 'user' / 'accountant' / 'procurement'
      fuelRole: isSuperAdmin ? 'procurement' : fuelRole(state.perms)
    }),
    [state, isSuperAdmin, key]
  )
}

function friendly(error) {
  if (['PGRST202', '42883'].includes(error?.code) && /save_module_perms/.test(error?.message || ''))
    return new Error('Database not up to date. Run the module admins SQL (…module_admins.sql) in Supabase.')
  if (error?.code === '42501') return new Error(error.message || 'You do not have access to do this.')
  if (['42P01', 'PGRST205', '42703', 'PGRST204', 'PGRST202', '42883'].includes(error?.code)) {
    return new Error('Database not up to date. Run the permissions SQL migration (…permissions_matrix.sql) in Supabase.')
  }
  return error instanceof Error ? error : new Error(error?.message || 'Could not save.')
}
