import { useEffect, useState } from 'react'
import { useNavigate, useOutletContext, useParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { ErrorBox, Loading } from '../../components/diesel/shared.jsx'
import { ClaimForm } from '../../components/diesel/ClaimForm.jsx'
import { getClaim, getClaimLines, listClaimCards, listClaimVehicles, listSharedVehicles, myCardFillMonths, useClaimCompanies } from '../../lib/diesel.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { EMBEDDED } from '../../components/Shell.jsx'
import { claimNo } from './DieselClaims.jsx'

// New claim (/diesel/claims/new) and edit claim (/diesel/claims/:id/edit) pages.
// A claim is made under the company the person is working in (top bar) and shows only there.
// One exception, for back-dated fleet card receipts: a person moved to another company's fleet
// card (e.g. MJ's card until November, ESM's now) may make a NEW claim under a company whose
// fleet card they filled up with before (Fuel Records). Only those companies are in the
// Company box. The form stays open while that company's vehicles and fleet cards are loaded;
// after saving, CMMS 2 switches to that company so the claim is in the list the person lands on.
export default function ClaimEdit() {
  const { company } = useOutletContext()
  const { user } = useAuth()
  const { id } = useParams()
  const navigate = useNavigate()
  const { companies, select } = useCompany()
  const claimCos = useClaimCompanies(companies)
  // companies whose fleet card I filled up with before (Fuel Records): a back-dated claim may go there
  const [pastCos, setPastCos] = useState(null)
  useEffect(() => {
    let live = true
    if (!id) myCardFillMonths().then((rows) => live && setPastCos(new Set((rows || []).map((r) => r.company_id))))
    return () => {
      live = false
    }
  }, [id, user.id])
  const coOptions = id || !pastCos ? [] : claimCos.filter((c) => c.id === company.id || pastCos.has(c.id))
  // the company of the claim, with its vehicles and fleet cards (loaded together)
  const [data, setData] = useState(null) // { co, vehicles, cards }
  const [wantCo, setWantCo] = useState(null) // company id picked in the form (new claims)
  const [claim, setClaim] = useState(null)
  const [lines, setLines] = useState(null)
  const [error, setError] = useState('')

  // the page's company changed (top bar): a new claim starts in it again
  useEffect(() => setWantCo(null), [company.id])
  const co = (!id && wantCo && (companies || []).find((c) => c.id === wantCo)) || company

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
        setWantCo(null) // the other company could not be opened: back to the page's company
      })
    return () => {
      active = false
    }
  }, [co.id, id, user.id]) // eslint-disable-line react-hooks/exhaustive-deps

  function saved(savedId) {
    // saved under another company: CMMS 2 goes to that company (this page, and the page around a module window)
    if (data.co.id !== company.id) {
      select(data.co.id)
      if (EMBEDDED) window.parent.postMessage({ type: 'cmms.company', id: data.co.id }, window.location.origin)
    }
    navigate(`/diesel/claims/${savedId}`, { replace: true })
  }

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
          companyOptions={coOptions}
          onCompany={(coId) => {
            setError('')
            setWantCo(coId)
          }}
          switching={data.co.id !== co.id}
          user={user}
          vehicles={data.vehicles}
          cards={data.cards}
          claim={claim}
          lines={lines}
          onSaved={saved}
          onCancel={() => navigate('/diesel/claims')}
        />
      )}
    </div>
  )
}
