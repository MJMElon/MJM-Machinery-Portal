-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20270118 (cancel a top-up claim). Safe to run more than once.
-- =====================================================================
-- The status bar on a fuel claim (View claim): when each step happened and
-- who did it, kept on the claim so it still shows after the claim is complete.
--   an ordinary claim   Claim submitted → Approved → Payment paid → Complete
--   a fleet card top-up Claim submitted (the request) → Approved → Payment made
--                       (payment voucher) → Receipt attached → Complete
-- A claim keeps only its last reviewer (reviewed_by / reviewed_at), so the
-- approver was lost once the claim was paid. New columns keep each step:
--   submitted_at            when it was submitted (a draft is not submitted)
--   approved_at / _by       the approval
--   paid_at / _by           marked paid / complete
-- They are written by the database only, as the status changes.
-- machinery_claim_timeline(claim) gives the steps with the people's names to
-- whoever may read the claim.
-- =====================================================================

alter table public.machinery_diesel_claims
  add column if not exists submitted_at timestamptz,
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by uuid,
  add column if not exists paid_at timestamptz,
  add column if not exists paid_by uuid;

-- Claims already there (before the trigger below exists, so it does not undo this):
-- what is still known from the last review.
drop trigger if exists machinery_zz_claim_stamps on public.machinery_diesel_claims;
update public.machinery_diesel_claims set submitted_at = created_at
 where submitted_at is null and status <> 'draft' and cancelled_at is null;
update public.machinery_diesel_claims set approved_at = reviewed_at, approved_by = reviewed_by
 where approved_at is null and status = 'approved' and reviewed_at is not null;
update public.machinery_diesel_claims set paid_at = reviewed_at, paid_by = reviewed_by
 where paid_at is null and status = 'paid' and reviewed_at is not null;

-- Runs after the other "before" triggers (its name sorts last), so it sees the status
-- the claim really ends with (Recorded, or Approved for a top-up claim).
create or replace function public.machinery_claim_stamps()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.submitted_at := case when new.status <> 'draft' then now() end;
    new.approved_at := null; new.approved_by := null; new.paid_at := null; new.paid_by := null;
    return new;
  end if;
  -- only the status changes below write these
  new.submitted_at := old.submitted_at;
  new.approved_at := old.approved_at; new.approved_by := old.approved_by;
  new.paid_at := old.paid_at; new.paid_by := old.paid_by;
  if new.status is not distinct from old.status then return new; end if;

  if old.status = 'draft' and new.status not in ('draft', 'rejected') then
    new.submitted_at := now();                      -- submitted (a cancelled draft is not)
  elsif new.status = 'draft' then
    new.submitted_at := null;                       -- taken back / sent back
  end if;
  if old.status = 'paid' and new.status <> 'paid' then
    new.paid_at := null; new.paid_by := null;       -- undo paid
  end if;
  if new.status = 'approved' and old.status <> 'paid' then
    new.approved_at := now(); new.approved_by := coalesce(new.reviewed_by, auth.uid());
  elsif new.status = 'paid' then
    new.paid_at := now(); new.paid_by := coalesce(auth.uid(), new.reviewed_by);
  elsif new.status in ('draft', 'pending', 'rejected') then
    new.approved_at := null; new.approved_by := null; new.paid_at := null; new.paid_by := null;
  end if;
  return new;
end $$;
create trigger machinery_zz_claim_stamps
  before insert or update on public.machinery_diesel_claims
  for each row execute function public.machinery_claim_stamps();

-- The steps of a claim, with names, for whoever may read the claim
create or replace function public.machinery_claim_timeline(p_claim uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with nm as (
    select a.user_id, coalesce(a.full_name, a.email) as name from public.machinery_portal_admins a
  )
  select jsonb_build_object(
           'topup', c.topup_request_id is not null,
           'status', c.status,
           'claimant_name', (select name from nm where user_id = c.claimant_id),
           'submitted_at', c.submitted_at,
           'approved_at', c.approved_at,
           'approved_by_name', (select name from nm where user_id = c.approved_by),
           'paid_at', c.paid_at,
           'paid_by_name', (select name from nm where user_id = c.paid_by),
           'reviewed_at', c.reviewed_at,
           'reviewed_by_name', (select name from nm where user_id = c.reviewed_by),
           'review_note', c.review_note,
           'cancelled_at', c.cancelled_at,
           'cancelled_by_name', (select name from nm where user_id = c.cancelled_by),
           'voucher_at', v.created_at,
           'voucher_by_name', (select name from nm where user_id = v.uploaded_by),
           'request', case when r.id is not null then jsonb_build_object(
                        'request_no', r.request_no,
                        'requested_at', r.requested_at,
                        'requested_by_name', (select name from nm where user_id = r.requested_by),
                        'decided_at', r.decided_at,
                        'decided_by_name', (select name from nm where user_id = r.decided_by)) end)
    from public.machinery_diesel_claims c
    left join public.machinery_fleet_topup_requests r on r.id = c.topup_request_id
    left join lateral (select d.created_at, d.uploaded_by from public.machinery_claim_payment_docs d
                        where d.claim_id = c.id order by d.created_at limit 1) v on true
   where c.id = p_claim
     and ((c.claimant_id = auth.uid() and public.machinery_can(c.company_id, 'claims', 'view'))
          or public.is_machinery_super_admin()
          or (c.status <> 'draft'
              and (public.machinery_can(c.company_id, 'claims', 'view_all')
                   or public.machinery_can(c.company_id, 'report', 'view')
                   or public.machinery_claim_reviewable(c.company_id, c.claimant_id)))
          or (c.status = 'draft' and c.topup_request_id is not null and public.machinery_can(c.company_id, 'claims', 'pay')));
$$;
revoke all on function public.machinery_claim_timeline(uuid) from public, anon;
grant execute on function public.machinery_claim_timeline(uuid) to authenticated;

notify pgrst, 'reload schema';

-- Check
select status, count(*) as claims, count(submitted_at) as with_submitted, count(approved_at) as with_approved, count(paid_at) as with_paid
  from public.machinery_diesel_claims group by status order by status;
