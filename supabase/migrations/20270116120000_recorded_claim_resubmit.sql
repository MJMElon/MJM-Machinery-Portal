-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp                          <<<
-- Needs 20261224 and 20270113. Safe to run more than once.
-- =====================================================================
-- A Recorded fuel claim (fleet card fill-ups only, no approval) can be
-- edited by the claimant and submitted again:
--   * Edit takes it back to Draft (Recorded → Draft, claimant only); the
--     claim is marked resubmitted (the claimant cannot clear the mark).
--   * Saved as a draft it stays a draft (not deleted after 30 days: it was
--     a record already); Submit sends it to Pending for approval, NOT
--     straight to Recorded. Taken back and submitted again: approval again.
--   * The approver approves it → Recorded again (nothing to pay back, so it
--     never waits in To pay), or rejects it.
-- =====================================================================

alter table public.machinery_diesel_claims add column if not exists resubmitted boolean not null default false;

-- 1) Claim guard: also Recorded → Draft for the claimant
create or replace function public.machinery_diesel_claims_guard()
returns trigger language plpgsql
set search_path = public
as $$
declare
  v_free constant text[] := array['status', 'review_note', 'reviewed_by', 'reviewed_at', 'updated_at'];
  v_sums record;
begin
  -- the sums of the receipts (none yet on a new claim)
  if tg_op = 'UPDATE' then
    select coalesce(sum(l.amount), 0) as amount,
           coalesce(sum(l.litres), 0) as litres,
           coalesce(sum(l.amount) filter (where l.payment = 'cash'), 0) as payable,
           min(l.fill_date) as fill_date,
           count(*) as n
      into v_sums
      from public.machinery_diesel_claim_lines l where l.claim_id = new.id;
  end if;

  if tg_op = 'INSERT' then
    if new.vehicle_id is not null
       and new.company_id <> (select v.company_id from public.machinery_machines v where v.id = new.vehicle_id) then
      raise exception 'The vehicle belongs to another company.' using errcode = '23514';
    end if;
    if auth.uid() is not null then
      -- totals come from the receipts, added after the claim
      new.amount := 0;
      new.payable_amount := 0;
      new.total_litres := 0;
      new.litres := 0;
      new.reviewed_by := null;
      new.reviewed_at := null;
      new.review_note := null;
      if new.status not in ('draft', 'pending') then
        new.status := 'pending';
      end if;
    end if;
    return new;
  end if;

  if auth.uid() is null then
    return new;  -- the system itself (service role)
  end if;

  -- (1) totals always follow the receipts
  if v_sums.n > 0 then
    new.amount := v_sums.amount;
    new.total_litres := v_sums.litres;
    new.litres := v_sums.litres;
    new.payable_amount := v_sums.payable;
    new.fill_date := coalesce(v_sums.fill_date, new.submitted_on);
  else
    new.amount := old.amount;
    new.total_litres := old.total_litres;
    new.litres := old.litres;
    new.payable_amount := old.payable_amount;
  end if;
  if new.claim_no is distinct from old.claim_no or new.created_at is distinct from old.created_at then
    raise exception 'The claim number cannot be changed.' using errcode = '42501';
  end if;
  if new.claimant_id <> old.claimant_id or new.company_id <> old.company_id then
    raise exception 'The claimant and company of a claim cannot be changed.' using errcode = '42501';
  end if;

  -- (2) an approved / paid claim is locked; someone else's claim: status and review note only
  if old.status in ('approved', 'paid') or old.claimant_id <> auth.uid() then
    if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
      raise exception '%', case when old.status in ('approved', 'paid')
                                then 'This claim is approved or paid, so it is locked. Move it back to Pending first to change it.'
                                else 'Only the claimant can change this claim; you can approve, reject or add a review note.' end
            using errcode = '42501';
    end if;
  end if;

  if new.vehicle_id is distinct from old.vehicle_id and new.vehicle_id is not null
     and new.company_id <> (select v.company_id from public.machinery_machines v where v.id = new.vehicle_id) then
    raise exception 'The vehicle belongs to another company.' using errcode = '23514';
  end if;

  if new.status is distinct from old.status then
    -- The claimant: Draft → Pending (submit) or Pending → Draft (take back)
    if (old.status, new.status) in (('draft', 'pending'), ('pending', 'draft')) then
      if old.claimant_id <> auth.uid() and not public.is_machinery_super_admin() then
        raise exception 'Only the claimant can submit or take back this claim.' using errcode = '42501';
      end if;
      return new;
    end if;
    -- The claimant: a Recorded claim (fleet card only) → Draft to edit it; submitted
    -- again it needs approval (column resubmitted, set below)
    if old.status = 'recorded' and new.status = 'draft' then
      if old.claimant_id <> auth.uid() and not public.is_machinery_super_admin() then
        raise exception 'Only the claimant can edit this claim.' using errcode = '42501';
      end if;
      return new;
    end if;
    if old.status = 'draft' or new.status = 'draft' then
      raise exception 'A draft can only be submitted (Pending).' using errcode = '23514';
    end if;
    if new.status = 'paid' or old.status = 'paid' then
      -- Accountant: Approved → Paid (or undo Paid → Approved)
      if not public.machinery_can(old.company_id, 'claims', 'pay') then
        raise exception 'Only an accountant can mark fuel claims paid.' using errcode = '42501';
      end if;
      if new.status = 'paid' and old.status <> 'approved' then
        raise exception 'Only approved claims can be marked paid.' using errcode = '23514';
      end if;
      if old.status = 'paid' and new.status <> 'approved' then
        raise exception 'A paid claim can only go back to approved.' using errcode = '23514';
      end if;
      if old.claimant_id = auth.uid() and not public.is_machinery_super_admin() then
        raise exception 'You cannot mark your own claim paid.' using errcode = '42501';
      end if;
    else
      -- Approver: approve / reject / back to pending
      if not public.machinery_claim_approver(old.company_id, old.claimant_id) then
        raise exception 'You are not an approver for this person''s claims.' using errcode = '42501';
      end if;
      if old.claimant_id = auth.uid() then
        raise exception 'You cannot approve or reject your own claim.' using errcode = '42501';
      end if;
    end if;
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
    return new;
  end if;

  if not public.machinery_claim_reviewable(old.company_id, old.claimant_id)
     and (new.reviewed_by is distinct from old.reviewed_by
          or new.reviewed_at is distinct from old.reviewed_at
          or new.review_note is distinct from old.review_note) then
    raise exception 'Only a reviewer can change the review fields.' using errcode = '42501';
  end if;
  return new;
end $$;

-- 2) The mark: set when a Recorded claim goes back to Draft; nobody else changes it
create or replace function public.machinery_claim_resubmit_mark()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then new.resubmitted := false; end if;
    return new;
  end if;
  if old.status = 'recorded' and new.status = 'draft' then
    new.resubmitted := true;
  elsif auth.uid() is not null then
    new.resubmitted := old.resubmitted;
  end if;
  return new;
end $$;
-- runs after machinery_diesel_claims_guard and before ..._zrecorded (A–Z)
drop trigger if exists machinery_diesel_claims_resubmit on public.machinery_diesel_claims;
create trigger machinery_diesel_claims_resubmit
  before insert or update on public.machinery_diesel_claims
  for each row execute function public.machinery_claim_resubmit_mark();

-- 3) Nothing to pay back: Pending → Recorded straight away, unless resubmitted
--    (then it waits for approval); an approved one with nothing to pay → Recorded
create or replace function public.machinery_claim_recorded()
returns trigger
language plpgsql
set search_path = public
as $$
declare v_fleet_only boolean;
begin
  v_fleet_only := exists (select 1 from public.machinery_diesel_claim_lines l where l.claim_id = new.id)
     and not exists (select 1 from public.machinery_diesel_claim_lines l
                      where l.claim_id = new.id and (l.payment = 'cash' or l.line_kind = 'reload'));
  if new.status = 'pending' and v_fleet_only and not coalesce(new.resubmitted, false) then
    new.status := 'recorded';
  elsif tg_op = 'UPDATE' and new.status = 'approved' and old.status = 'pending' and v_fleet_only then
    new.status := 'recorded';
  end if;
  return new;
end $$;
drop trigger if exists machinery_diesel_claims_zrecorded on public.machinery_diesel_claims;
create trigger machinery_diesel_claims_zrecorded
  before insert or update on public.machinery_diesel_claims
  for each row execute function public.machinery_claim_recorded();

-- 4) The claimant may take their Recorded claim back to Draft
drop policy if exists "diesel_claims_update" on public.machinery_diesel_claims;
create policy "diesel_claims_update" on public.machinery_diesel_claims
  for update to authenticated
  using ((claimant_id = auth.uid() and status in ('pending', 'draft', 'recorded') and public.machinery_can(company_id, 'claims', 'edit'))
         or (status <> 'draft' and public.machinery_claim_reviewable(company_id, claimant_id)))
  with check ((claimant_id = auth.uid() and status in ('pending', 'draft', 'recorded') and public.machinery_can(company_id, 'claims', 'edit'))
              or (claimant_id = auth.uid() and status = 'approved' and topup_request_id is not null and public.machinery_can(company_id, 'claims', 'edit'))
              or (status <> 'draft' and public.machinery_claim_reviewable(company_id, claimant_id)));

-- 5) A resubmitted draft is not deleted after 30 days
create or replace function public.machinery_purge_expired_drafts()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  n integer;
begin
  delete from public.machinery_diesel_claims
   where status = 'draft'
     and topup_request_id is null
     and not coalesce(resubmitted, false)
     and coalesce(updated_at, created_at) < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end;
$$;

notify pgrst, 'reload schema';

-- check: should be true
select exists (select 1 from information_schema.columns where table_schema = 'public'
                 and table_name = 'machinery_diesel_claims' and column_name = 'resubmitted') as resubmit_ok;
