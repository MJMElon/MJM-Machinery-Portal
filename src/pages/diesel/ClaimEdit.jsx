import { useEffect, useState } from 'react'
import { useNavigate, useOutletContext, useParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { ErrorBox, Loading } from '../../components/diesel/shared.jsx'
import { ClaimForm } from '../../components/diesel/ClaimForm.jsx'
import { getClaim, getClaimLines, listClaimCards, listClaimVehicles, listPeople, listSharedVehicles } from '../../lib/diesel.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import { claimNo } from './DieselClaims.jsx'

// New claim (/diesel/claims/new) and edit claim (/diesel/claims/:id/edit) pages.
// A claim is made under the company chosen in the top bar and shows only there. A back-dated
// fleet card receipt of another company (the driver used that company's card then) is claimed
// by going to that company: the fleet card check goes by the receipt's month (ClaimForm).
export default function ClaimEdit() {
  const { company, access } = useOutletContext()
  const { user, isSuperAdmin } = useAuth()
  // a new claim for another person: super admins, or CMMS 2 User Access → Fuel Claims → "Submit claims for another person"
  const [people, setPeople] = useState(null) // null: the Name is the user's own, nothing to choose
  const { id } = useParams()
  const navigate = useNavigate()
  // the company of the claim, with its vehicles and fleet cards (loaded together)
  const [data, setData] = useState(null) // { co, vehicles, cards }
  const [claim, setClaim] = useState(null)
  const [lines, setLines] = useState(null)
  const [error, setError] = useState('')
  const co = company

  useEffect(() => {
    let active = true
    // Fleet cards are optional (older database without them: no reload rows, nothing else changes)
    // + my own car and the shared general cars of other companies (they are picked like the company's own)
    Promise.all([listClaimVehicles(co.id), id ? getClaim(id) : null, id ? getClaimLines(id) : [], listClaimCards(co.id).catch(() => []), listSharedVehicles(co.id)])
      .then(([own, c, ls, cs, shared]) => {
        if (!active) return
        const have = new Set(own.map((x) => x.id))
        const v = [...own, ...shared.filter((x) => !have.has(x.id))]
        if (id && !c) setError('Claim not found.')
        if (id && c && (c.claimant_id !== user.id || !['pending', 'draft', 'recorded'].includes(c.status))) setError('Only your own pending, draft or recorded claims can be edited.')
        setData({ co, vehicles: v, cards: cs })
        setClaim(c)
        setLines(ls)
      })
      .catch((e) => {
        if (!active) return
        setError(e.message)
      })
    return () => {
      active = false
    }
  }, [co.id, id, user.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let active = true // the Name list: new claims and edits of one's own claims
    ;(async () => {
      const may = isSuperAdmin || access?.can?.('claims', 'for_others')
      if (!may) return
      const p = await listPeople(co.id).catch(() => [])
      // only the people named for this user in User Access (none named: anyone)
      const only = new Set(access?.forOthersFor || [])
      if (active) setPeople(p.filter((x) => x.user_id && (x.can_claim || x.has_access || x.user_id === user.id) && (!only.size || only.has(x.user_id))))
    })()
    return () => {
      active = false
    }
  }, [co.id, id, isSuperAdmin, access, user.id])

  // a claim handed to another person is theirs now: back to the list
  const saved = (savedId, opts) => navigate(opts?.handedOver ? '/diesel/claims' : `/diesel/claims/${savedId}`, { replace: true })

  return (
    <div className="space-y-4">
      <PageHeader
        backTo="/diesel/claims"
        backLabel="Back to My Claims"
        title={id ? `Edit fuel claim ${claim ? claimNo(claim, 0) : ''}` : 'New fuel claim'}
      />
      <ErrorBox>{error}</ErrorBox>
      {!data || lines === null ? (
        error ? null : <Loading />
      ) : error && id ? null : (
        <ClaimForm
          company={data.co}
          user={user}
          vehicles={data.vehicles}
          cards={data.cards}
          claim={claim}
          lines={lines}
          people={people}
          onSaved={saved}
          onCancel={() => navigate('/diesel/claims')}
        />
      )}
    </div>
  )
}
