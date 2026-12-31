import { useCallback, useEffect, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { Badge, Button, Card, Modal } from '../../components/ui.jsx'
import { IconPencil, IconX } from '../../components/icons.jsx'
import { Empty, ErrorBox, Loading, inputCls } from '../../components/diesel/shared.jsx'
import { EMBEDDED } from '../../components/Shell.jsx'
import { listPortalPeople, userLabel } from '../../lib/cmms.js'
import { fuelCompanyPeople } from '../../lib/diesel.js'
import { FUEL_PAGES, FUEL_ROLES, approveFor, fuelOff, fuelRole, has, listCompanyPerms, pageLevel, savePerms, topupApproveFor, withFuelRole, withPageLevel } from '../../lib/perms.js'
import { useAuth } from '../../auth/AuthContext.jsx'

// Fuel Manage → User setting. For every person MJM Intranet opens Fuel for in this company
// (Intranet sync → machinery_user_companies; migration 20270214):
//   Role                 Normal user / Accountant / Procurement
//   Access               pencil → pop-up: which pages the person sees (Fuel Claims,
//                        Estate Fuel Record, Fleet Card Manage, Reports: Off / View / …).
//                        Claims Approval and All claims follow the approver lists
//                        and the Accountant role.
//   Claims approved by   who approves this person's claims
//   Top-up requests      who approves this person's fleet card top-up requests
//   approved by          (shown for Procurement, who request the top-ups)
//   Fuel limit           litres PER MONTH, a number per person (perms.fuel_limit =
//   (Litre / month)      [litres]). A change counts from the month it is made: the
//                        reports keep the earlier limit for the earlier months
//                        (history in machinery_fuel_limits, migration 20270110).
// "+ Add approver" opens a list of names to add from.
// Changes stay on the page until Update (Cancel throws them away); Cancel and
// Update only show while there are changes. The bar with the search, Cancel
// and Update stays on top while scrolling. Module
// admins are set in CMMS 2 user access, not here.
// Fuel Manage parts of a person's rights in a company
const FUEL_KEYS = ['claims', 'usage', 'cards', 'report', 'fuel_record', 'topup', 'fuel_role', 'fuel_off', 'fuel_limit', 'approve_for', 'topup_approve_for', 'for_others_for']
// Fuel Manage admin of this company (CMMS 2 → User Access → module admin)
const isFuelAdmin = (perms) => Array.isArray(perms?.admin) && perms.admin.includes('fuel')
const stripFuel = (perms) => Object.fromEntries(Object.entries(perms || {}).filter(([k]) => !FUEL_KEYS.includes(k)))
// Given Fuel Manage access here: any Fuel right, role or limit (only "everything Off" does not count)
const inFuel = (perms) => FUEL_KEYS.filter((k) => k !== 'fuel_off').some((k) => Array.isArray(perms?.[k]) && perms[k].length > 0)

export default function DieselUsers() {
  const { company, access } = useOutletContext()
  const { isSuperAdmin, user } = useAuth()
  // A module admin cannot change their own access (another admin or a super admin does)
  const isMe = (uid) => !isSuperAdmin && uid === user?.id
  const [pool, setPool] = useState([]) // everyone MJM Intranet allows in this company's Fuel Manage
  const [scoped, setScoped] = useState(false) // MJM Intranet sends who has Fuel in THIS company
  const [added, setAdded] = useState(new Set()) // added with "+ Add user" (shown before Update)
  const [adding, setAdding] = useState(false)
  const [saved, setSaved] = useState({}) // user_id → perms in the database
  const [perms, setPerms] = useState({}) // user_id → perms on the page (with unsaved changes)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [done, setDone] = useState(false) // "Updated" for a moment after saving

  const load = useCallback(async () => {
    try {
      const [pp, rows, fuelCo] = await Promise.all([listPortalPeople(), listCompanyPerms(company.id), fuelCompanyPeople(company.id)])
      const byUser = Object.fromEntries(rows.map((r) => [r.user_id, r.perms || {}]))
      setSaved(byUser)
      setPerms(byUser)
      setScoped(Boolean(fuelCo?.scoped))
      if (fuelCo?.scoped) {
        // Only the people MJM Intranet opens Fuel for in THIS company (not everyone of the Intranet)
        const here = new Set(fuelCo.users || [])
        setPool(pp.filter((p) => here.has(p.user_id)))
      } else {
        // Before the Intranet sends company lists: Fuel icon in the Intranet, or any role here, or named as an approver
        const named = new Set(rows.flatMap((r) => [...approveFor(r.perms), ...topupApproveFor(r.perms)]))
        setPool(pp.filter((p) => p.is_super_admin || p.intranet_fuel || Object.keys(byUser[p.user_id] || {}).length || named.has(p.user_id)))
      }
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [company.id])

  useEffect(() => {
    load()
  }, [load])

  // The list: only the people given Fuel Manage access IN THIS COMPANY (set up here, named as an
  // approver here, or added with "+ Add user"), not everyone the Intranet allows. "+ Add user"
  // picks from the rest of the Intranet's list for this company.
  const named = new Set(Object.values(perms).flatMap((pm) => [...approveFor(pm), ...topupApproveFor(pm)]))
  // Someone MJM Intranet opens Fuel for in this company is in the list at once (the Intranet icon
  // already lets them in), unless removed here ("Remove from this company": every page Off).
  const removedHere = (pm) => ['claims', 'usage', 'cards'].every((k) => (pm?.fuel_off || []).includes(k))
  const people = pool.filter((p) => added.has(p.user_id) || inFuel(perms[p.user_id]) || named.has(p.user_id) || isFuelAdmin(perms[p.user_id]) || (scoped && !removedHere(perms[p.user_id])))
  const others = pool.filter((p) => !people.includes(p))
  const addUser = (p) => {
    setAdded((a) => new Set([...a, p.user_id]))
    // a Normal user with the usual pages (own claims; Reports and Fleet Card Manage View)
    if (!inFuel(perms[p.user_id])) edit(p.user_id, withFuelRole(stripFuel(perms[p.user_id]), 'user'))
  }
  // Remove from this company's Fuel Manage: every page Off (also what the Intranet icon gives)
  const removeUser = (p) => {
    setAdded((a) => new Set([...a].filter((x) => x !== p.user_id)))
    edit(p.user_id, { ...stripFuel(perms[p.user_id]), fuel_off: ['claims', 'usage', 'cards'] })
    // and nobody approves their claims / top-ups here any more
    for (const [uid, cur] of Object.entries(perms)) {
      if (uid === p.user_id) continue
      const ca = approveFor(cur).filter((x) => x !== p.user_id)
      const ta = topupApproveFor(cur).filter((x) => x !== p.user_id)
      if (ca.length === approveFor(cur).length && ta.length === topupApproveFor(cur).length) continue
      const next = { ...cur, approve_for: ca, topup_approve_for: ta }
      // with nobody left, the approve right goes too (an empty list would mean "approves everyone")
      if (!ca.length) {
        delete next.approve_for
        next.claims = (cur.claims || []).filter((x) => x !== 'approve')
      }
      if (!ta.length) {
        delete next.topup_approve_for
        next.topup = (cur.topup || []).filter((x) => x !== 'approve')
        if (!next.topup.length) delete next.topup
      }
      edit(uid, next)
    }
  }
  const approves = (uid) => (has(perms[uid], 'claims', 'approve') ? approveFor(perms[uid]) : [])
  const approvesTopup = (uid) => (has(perms[uid], 'topup', 'approve') ? topupApproveFor(perms[uid]) : [])
  const approversOf = (uid) => people.filter((a) => a.user_id !== uid && approves(a.user_id).includes(uid))
  const topupApproversOf = (uid) => people.filter((a) => a.user_id !== uid && approvesTopup(a.user_id).includes(uid))
  // Super admins and Fuel Manage admins change this; a module admin's update only touches Fuel Manage rights.
  const canEdit = isSuperAdmin || access.fuelAdmin

  const changed = (uid) => JSON.stringify(perms[uid] || {}) !== JSON.stringify(saved[uid] || {})
  const changedIds = [...new Set([...Object.keys(perms), ...Object.keys(saved)])].filter(changed)
  const dirty = changedIds.length > 0

  const edit = (uid, next) => {
    setPerms((p) => ({ ...p, [uid]: next }))
  }

  // Claims: approver's perms.claims 'approve' + approve_for = [people]
  function changeApprover(approverId, claimantId, add) {
    const cur = perms[approverId] || {}
    const claims = new Set(cur.claims || [])
    const list = new Set(approves(approverId))
    if (add) list.add(claimantId)
    else list.delete(claimantId)
    // Approves only the people named; with nobody left the approve right goes too
    // (an empty list would mean "approves everyone").
    if (list.size) {
      if (!fuelOff(cur).includes('claims')) claims.add('view')
      claims.add('approve')
    } else claims.delete('approve')
    const next = { ...cur, claims: [...claims], approve_for: [...list] }
    if (!list.size) delete next.approve_for
    edit(approverId, next)
  }
  // Top-up requests: perms.topup 'approve' + topup_approve_for; also Fleet Card Manage (view)
  function changeTopupApprover(approverId, requesterId, add) {
    const cur = perms[approverId] || {}
    const topup = new Set(cur.topup || [])
    const list = new Set(approvesTopup(approverId))
    if (add) list.add(requesterId)
    else list.delete(requesterId)
    const next = { ...cur }
    if (list.size) {
      topup.add('approve')
      next.cards = [...new Set([...(cur.cards || []), 'view'])]
      next.topup_approve_for = [...list]
    } else {
      topup.delete('approve')
      delete next.topup_approve_for
    }
    next.topup = [...topup]
    if (!next.topup.length) delete next.topup
    edit(approverId, next)
  }
  // Fuel limit (litres per month): perms.fuel_limit = [n]; empty = no limit
  const fuelLimit = (uid) => (Array.isArray(perms[uid]?.fuel_limit) ? perms[uid].fuel_limit[0] : '')
  function changeLimit(uid, value) {
    const next = { ...(perms[uid] || {}) }
    const n = value === '' ? null : Number(value)
    if (n == null || !(n >= 0)) delete next.fuel_limit
    else next.fuel_limit = [Math.round(n * 100) / 100]
    edit(uid, next)
  }
  const changeRole = (p, role) => edit(p.user_id, withFuelRole(perms[p.user_id] || {}, role))
  // Module admin of Fuel Manage (perms.admin has 'fuel'). Taking it away also takes away what only
  // an admin may have: submitting claims under another person's name.
  const setAdmin = (p, on) => {
    const cur = perms[p.user_id] || {}
    const admin = [...new Set([...(Array.isArray(cur.admin) ? cur.admin : []).filter((m) => m !== 'fuel'), ...(on ? ['fuel'] : [])])]
    const next = { ...cur, admin }
    if (!admin.length) delete next.admin
    if (!on && Array.isArray(next.claims)) next.claims = next.claims.filter((a) => a !== 'for_others')
    edit(p.user_id, next)
  }
  const setForOthers = (p, on) => {
    const cur = perms[p.user_id] || {}
    const claims = [...new Set([...(cur.claims || []).filter((a) => a !== 'for_others'), ...(on ? ['for_others'] : [])])]
    edit(p.user_id, { ...cur, claims })
  }
  const [picking, setPicking] = useState(null) // { person, kind: 'claims' | 'topup' }
  const [paging, setPaging] = useState(null) // person whose pages are being set
  const setPage = (uid, page, level) => edit(uid, withPageLevel(perms[uid] || {}, page, level))

  async function update() {
    setSaving(true)
    setError('')
    try {
      for (const uid of changedIds) {
        await savePerms(company.id, uid, perms[uid] || {}, isSuperAdmin ? {} : { modules: ['fuel'] })
        setSaved((s) => ({ ...s, [uid]: perms[uid] || {} }))
      }
      setDone(true)
      setTimeout(() => setDone(false), 2500)
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }
  const cancel = () => {
    setPerms(saved)
    setAdded(new Set())
  }

  const t = q.trim().toLowerCase()
  const shown = people.filter((p) => !t || [p.full_name, p.email].some((v) => String(v || '').toLowerCase().includes(t)))

  return (
    <div className="space-y-4">
      {/* Bar on top: stays while scrolling */}
      <div
        className={`sticky z-20 -mx-1 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-sm backdrop-blur ${
          EMBEDDED ? 'top-2' : 'top-[68px] sm:top-[80px]'
        }`}
      >
        <span className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name…" className={`${inputCls} h-10 w-full sm:w-72`} />
          {canEdit && (
            <Button size="sm" variant="secondary" disabled={saving || loading} onClick={() => setAdding(true)} title="Give Fuel Manage access in this company to someone the MJM Intranet allows here">
              + Add user
            </Button>
          )}
        </span>
        {/* Cancel / Update only while there are changes; after Update they go away */}
        {canEdit && (dirty || saving) ? (
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" disabled={saving} onClick={cancel}>
              Cancel
            </Button>
            <Button size="sm" disabled={saving} onClick={update}>
              {saving ? 'Updating…' : 'Update'}
            </Button>
          </div>
        ) : (
          done && <span className="text-sm font-semibold text-emerald-700">Updated ✓</span>
        )}
      </div>
      <ErrorBox>{error}</ErrorBox>

      <Card>
        {loading ? (
          <Loading />
        ) : shown.length === 0 ? (
          <Empty>{t ? 'Nobody matches the search.' : canEdit ? 'Nobody has Fuel Manage access in this company yet. Press “+ Add user”.' : 'Nobody has Fuel Manage access in this company yet.'}</Empty>
        ) : (
          <div className="rounded-2xl">
            <table className="w-full table-fixed text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="w-[22%] px-4 py-2.5">User</th>
                  <th className="w-[16%] px-3 py-2.5">Role</th>
                  <th className="w-[8%] px-3 py-2.5">Access</th>
                  <th className="w-[21%] px-3 py-2.5">Claims approved by</th>
                  <th className="w-[20%] px-3 py-2.5">Top-up requests approved by</th>
                  <th className="w-[13%] px-3 py-2.5" title="Litres per month. A change counts from this month; earlier months keep the limit they had.">
                    Fuel limit <span className="whitespace-nowrap">(Litre / month)</span>
                    {/* the Reports add up the person's fuel of every company they are opened for */}
                    <span className="mt-0.5 block text-[10px] font-normal normal-case leading-tight tracking-normal text-slate-400">Applies to all companies with access</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((p) => {
                  const role = fuelRole(perms[p.user_id])
                  const roleInfo = FUEL_ROLES.find(([k]) => k === role)
                  const approvers = approversOf(p.user_id)
                  const topupApprovers = topupApproversOf(p.user_id)
                  // a row is marked when its own role changed or its approvers changed
                  const rowChanged =
                    changed(p.user_id) ||
                    people.some(
                      (a) =>
                        changed(a.user_id) &&
                        (approveFor(saved[a.user_id]).includes(p.user_id) !== approves(a.user_id).includes(p.user_id) ||
                          topupApproveFor(saved[a.user_id]).includes(p.user_id) !== approvesTopup(a.user_id).includes(p.user_id))
                    )
                  return (
                    <tr key={p.user_id} className={`align-middle ${rowChanged ? 'bg-amber-50/70' : ''}`}>
                      <td className="px-4 py-3">
                        <p className="break-words font-medium text-slate-800">{userLabel(p)}</p>
                        <p className="break-all text-xs text-slate-500">{p.email}</p>
                        {isMe(p.user_id) && canEdit && <p className="mt-0.5 text-[11px] text-slate-400">You · another admin sets your access</p>}
                      </td>
                      <td className="px-3 py-3">
                        {p.is_super_admin ? (
                          <Badge>Super admin</Badge>
                        ) : canEdit && !isMe(p.user_id) ? (
                          <select
                            value={role}
                            disabled={saving}
                            onChange={(e) => changeRole(p, e.target.value)}
                            className={`${inputCls} h-9 w-full max-w-[12rem] px-2 ${role !== 'user' ? 'font-semibold text-brand-dark' : ''}`}
                          >
                            {FUEL_ROLES.map(([k, label]) => (
                              <option key={k} value={k}>
                                {label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <Badge color={role === 'user' ? 'slate' : 'blue'}>{roleInfo[1]}</Badge>
                        )}
                        {!p.is_super_admin && role === 'accountant' && <p className="mt-1.5 text-xs text-slate-500">Can see all users&apos; submitted claims</p>}
                        {/* Module admin of Fuel Manage (also set in CMMS 2 → User Access), with what it adds */}
                        {!p.is_super_admin &&
                          (canEdit && !isMe(p.user_id) ? (
                            <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-1.5">
                              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700" title="A module admin opens Fuel Manage for the people the Intranet lets in: sets their role and which pages they see">
                                <input type="checkbox" disabled={saving} checked={isFuelAdmin(perms[p.user_id])} onChange={(e) => setAdmin(p, e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
                                Module admin
                              </label>
                              {isFuelAdmin(perms[p.user_id]) && (
                                <ul className="mt-1.5 space-y-1 border-t border-slate-200 pt-1.5 text-[11px] text-slate-600">
                                  <li className="flex items-start gap-2">
                                    <span className="mt-0.5 inline-block h-3.5 w-3.5 shrink-0 rounded bg-violet-500 text-center text-[9px] font-bold leading-[14px] text-white">✓</span>
                                    Set users&apos; role, add or remove their pages
                                  </li>
                                  <li>
                                    <label className="flex cursor-pointer items-start gap-2">
                                      <input type="checkbox" disabled={saving} checked={has(perms[p.user_id], 'claims', 'for_others')} onChange={(e) => setForOthers(p, e.target.checked)} className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300" />
                                      Submit claims under another person&apos;s name
                                    </label>
                                  </li>
                                </ul>
                              )}
                            </div>
                          ) : (
                            (isFuelAdmin(perms[p.user_id]) || has(perms[p.user_id], 'claims', 'for_others')) && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {isFuelAdmin(perms[p.user_id]) && <Badge color="violet">Module admin</Badge>}
                                {has(perms[p.user_id], 'claims', 'for_others') && <Badge color="amber">Claims for others</Badge>}
                              </div>
                            )
                          ))}
                      </td>
                                      <td className="px-3 py-3">
                        <PageChips
                          person={p}
                          canEdit={canEdit && !isMe(p.user_id) && !p.is_super_admin}
                          saving={saving}
                          onEdit={() => setPaging(p)}
                        />
                      </td>
                      <td className="px-3 py-3">
                        <ApproverChips
                          approvers={approvers}
                          canEdit={canEdit}
                          fixed={isMe}
                          saving={saving}
                          tone="blue"
                          onAdd={() => setPicking({ person: p, kind: 'claims' })}
                          onRemove={(aid) => changeApprover(aid, p.user_id, false)}
                        />
                      </td>
                      <td className="px-3 py-3">
                        {/* Top-up requests: for Procurement (they request the top-ups) */}
                        {(role === 'procurement' || topupApprovers.length > 0) && (
                        <ApproverChips
                          approvers={topupApprovers}
                          canEdit={canEdit}
                          fixed={isMe}
                          saving={saving}
                          tone="green"
                          onAdd={() => setPicking({ person: p, kind: 'topup' })}
                          onRemove={(aid) => changeTopupApprover(aid, p.user_id, false)}
                        />
                        )}
                      </td>
                      <td className="px-3 py-3">
                        {canEdit && !isMe(p.user_id) ? (
                          <input
                            type="number"
                            min="0"
                            step="1"
                            inputMode="decimal"
                            value={fuelLimit(p.user_id)}
                            disabled={saving}
                            onChange={(e) => changeLimit(p.user_id, e.target.value)}
                            placeholder="—"
                            aria-label={`Fuel limit of ${userLabel(p)} in litres per month`}
                            title="Litres per month, from this month on"
                            className={`${inputCls} h-9 w-full max-w-[7rem] px-2 text-right tabular-nums`}
                          />
                        ) : (
                          <span className="tabular-nums text-slate-700">{fuelLimit(p.user_id) !== '' ? `${fuelLimit(p.user_id)} L / month` : '—'}</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {!canEdit && <p className="text-xs text-slate-500">Only super admins and Fuel Manage admins can change this.</p>}
      {paging && (
        <PagesModal
          onRemove={() => {
            removeUser(paging)
            setPaging(null)
          }}
          person={paging}
          perms={perms[paging.user_id] || {}}
          role={fuelRole(perms[paging.user_id])}
          topupApprover={approvesTopup(paging.user_id).length > 0}
          onSet={(page, level) => setPage(paging.user_id, page, level)}
          onClose={() => setPaging(null)}
          saving={saving}
          onUpdate={async () => {
            if (dirty) await update()
            setPaging(null)
          }}
        />
      )}
      {adding && (
        <ApproverPicker
          title={`Add user to Fuel Manage · ${company.short_name || company.name}`}
          hint="People the MJM Intranet allows in this company who have no Fuel Manage access here yet. Added as Normal user."
          people={others.filter((p) => !isMe(p.user_id))}
          added={[...added]}
          onAdd={(uid) => addUser(pool.find((p) => p.user_id === uid))}
          onClose={() => setAdding(false)}
          saving={saving}
          onUpdate={async () => {
            if (dirty) await update()
            setAdding(false)
          }}
        />
      )}
      {picking && (
        <ApproverPicker
          title={`Add ${picking.kind === 'claims' ? '' : 'top-up '}approver for ${userLabel(picking.person)}`}
          people={people.filter((a) => a.user_id !== picking.person.user_id && !isMe(a.user_id))}
          added={(picking.kind === 'claims' ? approversOf : topupApproversOf)(picking.person.user_id).map((a) => a.user_id)}
          onAdd={(aid) => (picking.kind === 'claims' ? changeApprover : changeTopupApprover)(aid, picking.person.user_id, true)}
          onClose={() => setPicking(null)}
          saving={saving}
          onUpdate={async () => {
            if (dirty) await update()
            setPicking(null)
          }}
        />
      )}
    </div>
  )
}

// Approvers of one person as chips (× to remove) and a small "+ Add approver" link.
function ApproverChips({ approvers, canEdit, saving, tone, onAdd, onRemove, fixed = () => false }) {
  const chip = 'bg-emerald-50 text-emerald-800' // names added: green; + Add approver: blue
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {approvers.length === 0 && !canEdit && <span className="text-sm text-slate-400">—</span>}
      {approvers.map((a) => (
        <span key={a.user_id} className={`inline-flex h-8 max-w-full items-center gap-1 rounded-full pl-3 pr-1.5 text-sm font-medium ${chip}`}>
          <span className="truncate">{userLabel(a)}</span>
          {canEdit && !fixed(a.user_id) && (
            <button type="button" disabled={saving} onClick={() => onRemove(a.user_id)} className="shrink-0 rounded-full p-0.5 hover:bg-white/60" aria-label={`Remove ${userLabel(a)}`}>
              <IconX width={14} height={14} />
            </button>
          )}
        </span>
      ))}
      {canEdit && (
        <button type="button" disabled={saving} onClick={onAdd} className="inline-flex h-8 items-center px-1 text-xs font-semibold text-brand hover:underline">
          + Add approver
        </button>
      )}
    </div>
  )
}

// Floating list of names: Add (then "Added"); Update saves (Close keeps the
// additions on the page until Update or Cancel there).
function ApproverPicker({ title, hint, people, added, onAdd, onClose, onUpdate, saving }) {
  const [q, setQ] = useState('')
  const t = q.trim().toLowerCase()
  const list = people.filter((p) => !t || [p.full_name, p.email].some((v) => String(v || '').toLowerCase().includes(t)))
  return (
    <Modal open onClose={onClose} title={title}>
      {hint && <p className="mb-2 text-sm text-slate-500">{hint}</p>}
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name…" className={`${inputCls} mb-2 h-10`} />
      <div className="max-h-[50vh] divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
        {list.length === 0 && <p className="px-3 py-4 text-center text-sm text-slate-400">No match</p>}
        {list.map((p) => {
          const isAdded = added.includes(p.user_id)
          return (
            <div key={p.user_id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-slate-800">{userLabel(p)}</span>
                <span className="block truncate text-xs text-slate-500">{p.email}</span>
              </span>
              {isAdded ? (
                <span className="text-xs font-semibold text-emerald-700">Added ✓</span>
              ) : (
                <Button size="sm" onClick={() => onAdd(p.user_id)}>
                  Add
                </Button>
              )}
            </div>
          )
        })}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>
          Close
        </Button>
        <Button size="sm" onClick={onUpdate} disabled={saving}>
          {saving ? 'Updating…' : 'Update'}
        </Button>
      </div>
    </Modal>
  )
}

// Access column: just a pencil that opens the user access window.
function PageChips({ person, canEdit, saving, onEdit }) {
  if (!canEdit) return <span className="text-sm text-slate-400">—</span>
  return (
    <button
      type="button"
      disabled={saving}
      onClick={onEdit}
      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-brand hover:bg-brand/10"
      title="Edit user access"
      aria-label={`Edit user access of ${userLabel(person)}`}
    >
      <IconPencil width={16} height={16} />
    </button>
  )
}

// Pop-up: each page with its levels (Off / View / …). The changes stay on the
// page until Update (here or on the page's bar).
function PagesModal({ person, perms, role, topupApprover, onSet, onClose, onUpdate, onRemove, saving }) {
  // Fleet Card Manage is needed by Procurement and top-up approvers: no Off for them
  const locked = (pg, k) => pg.key === 'cards' && k === 'off' && (role === 'procurement' || topupApprover)
  return (
    <Modal open onClose={onClose} title={`User access · ${userLabel(person)}`}>
      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
        {FUEL_PAGES.map((pg) => {
          const cur = pageLevel(perms, pg, person.intranet_fuel)
          return (
            <div key={pg.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5">
              <span className="min-w-0 flex-1 text-sm font-semibold text-slate-800">{pg.label}</span>
              <span className="inline-flex shrink-0 overflow-hidden rounded-lg border border-slate-200">
                {pg.levels.map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    disabled={saving || locked(pg, k)}
                    onClick={() => onSet(pg, k)}
                    title={locked(pg, k) ? 'Procurement and top-up approvers need this page' : undefined}
                    className={`px-2.5 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
                      cur === k ? (k === 'off' ? 'bg-slate-600 text-white' : 'bg-brand text-white') : 'bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </span>
            </div>
          )
        })}
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button
          variant="secondary"
          size="sm"
          className="mr-auto text-red-600"
          onClick={() => window.confirm(`Remove ${userLabel(person)} from Fuel Manage of this company? Every page goes Off and they leave this list (press Update to save).`) && onRemove()}
          disabled={saving}
        >
          Remove from this company
        </Button>
        <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>
          Close
        </Button>
        <Button size="sm" onClick={onUpdate} disabled={saving}>
          {saving ? 'Updating…' : 'Update'}
        </Button>
      </div>
    </Modal>
  )
}
