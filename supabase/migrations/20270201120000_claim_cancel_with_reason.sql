-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20270118 (cancel a top-up claim) and 20270120 (claim status bar).
-- Safe to run more than once.
-- =====================================================================
-- A fuel claim that was Recorded (fleet card), Approved or Paid is never
-- deleted by its user. It is CANCELLED, with a reason, and stays in the
-- lists as "Cancelled" (it counts nowhere, like a rejected claim).
--
--   * Delete: the claimant deletes only a draft / pending claim that was
--     never recorded. A Recorded claim taken back to Draft with Edit could be
--     deleted until now: no more. A cancelled claim is deleted by nobody.
--   * Cancel = machinery_claim_cancel(claim, reason). The reason is required.
--       - the claimant: their own claim that is Pending, Recorded or Approved
--         (also a Recorded claim taken back to Draft), as long as Accounts
--         have not paid it / attached a payment voucher;
--       - Accounts (Mark paid right): an Approved or Paid claim of somebody
--         else;
--       - a super admin: any of these.
--     A fleet card top-up claim keeps its own rules (20270118); the reason
--     is now required there too.
--   * The status bar keeps what happened before (Approved by, Paid by),
--     then shows Cancelled, by whom, when and why.
--   * The fleet card fill-ups the claim was paired with are free again, and
--     its reloads leave the card (the same as a rejected claim).
-- =====================================================================

-- 1) Delete: never a recorded-before or a cancelled claim
drop policy if exists "diesel_claims_delete" on public.machinery_diesel_claims;
create policy "diesel_claims_delete" on public.machinery_diesel_claims
  for delete to authenticated
  using (status not in ('approved', 'paid')
         and cancelled_at is null
         and ((claimant_id = auth.uid() and status in ('pending', 'draft') and not coalesce(resubmitted, false)
               and public.machinery_can(company_id, 'claims', 'delete'))
              or public.is_machinery_super_admin()));

-- 2) The status bar: cancelling keeps who approved / paid before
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
  -- cancelled: what happened before stays on the claim
  if new.cancelled_at is not null and old.cancelled_at is null then return new; end if;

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

-- 3) A cancelled claim stays as it is (wording: any claim, not only a top-up)
create or replace function public.machinery_claim_cancelled_lock()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null then return new; end if; -- the system itself
  if new.cancelled_at is distinct from old.cancelled_at or new.cancelled_by is distinct from old.cancelled_by then
    raise exception 'A claim is cancelled with the Cancel button.' using errcode = '42501';
  end if;
  if old.cancelled_at is not null and new.status is distinct from old.status then
    raise exception 'This claim was cancelled, so it cannot be changed.' using errcode = '42501';
  end if;
  return new;
end $$;

-- 4) Cancel a claim, with a reason
create or replace function public.machinery_claim_cancel(p_claim uuid, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  c record;
  v_me uuid := auth.uid();
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
  v_super boolean := public.is_machinery_super_admin();
  v_paid boolean;
  v_sub text := current_setting('request.jwt.claim.sub', true);
  v_claims text := current_setting('request.jwt.claims', true);
begin
  if v_me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if v_reason is null then
    raise exception 'Write the reason for cancelling this claim.' using errcode = '23514';
  end if;
  select * into c from public.machinery_diesel_claims where id = p_claim for update;
  if not found then raise exception 'Claim not found' using errcode = 'P0002'; end if;
  -- a fleet card top-up claim: its own rules (it also cancels the top-up request)
  if c.topup_request_id is not null then
    perform public.machinery_topup_claim_cancel(p_claim, v_reason);
    return;
  end if;
  if c.cancelled_at is not null then
    raise exception 'This claim is already cancelled.' using errcode = '23514';
  end if;
  if c.status = 'rejected' then
    raise exception 'This claim was rejected, so there is nothing to cancel.' using errcode = '23514';
  end if;
  if c.status = 'draft' and not coalesce(c.resubmitted, false) then
    raise exception 'This is a draft that was never submitted. Delete it instead.' using errcode = '23514';
  end if;

  v_paid := c.status = 'paid'
            or exists (select 1 from public.machinery_claim_payment_docs d where d.claim_id = c.id);
  if not v_super then
    if c.claimant_id = v_me then
      if v_paid then
        raise exception 'This claim is already paid (or Accounts attached the payment voucher). Ask Accounts to cancel it.' using errcode = '42501';
      end if;
    elsif c.status in ('approved', 'paid') and public.machinery_can(c.company_id, 'claims', 'pay') then
      null; -- Accounts, on a claim of somebody else
    else
      raise exception 'Only the claimant can cancel this claim (Accounts once it is approved or paid).' using errcode = '42501';
    end if;
  end if;

  -- done by the system for this person (a paid claim cannot become anything else otherwise)
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  update public.machinery_diesel_claims
     set status = 'rejected', cancelled_at = now(), cancelled_by = v_me, review_note = v_reason
   where id = p_claim;
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
end $$;
revoke all on function public.machinery_claim_cancel(uuid, text) from public, anon;
grant execute on function public.machinery_claim_cancel(uuid, text) to authenticated;

notify pgrst, 'reload schema';

-- Check: true = the cancel function is there
select to_regprocedure('public.machinery_claim_cancel(uuid, text)') is not null as claim_cancel_ok;
