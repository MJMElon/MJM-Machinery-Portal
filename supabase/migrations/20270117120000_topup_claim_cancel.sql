-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20270113 (top-up payment voucher). Safe to run more than once.
-- =====================================================================
-- A fleet card top-up claim (made when a top-up request is approved) is
-- CANCELLED, not deleted, so an approved top-up never disappears:
--   * the claim stays in the lists as "Cancelled" (it counts nowhere, like a
--     rejected claim) and its top-up request shows Cancelled too;
--   * only the requester (or a super admin) cancels it, while it is still
--     waiting for the reload receipt and Accounts have attached no voucher;
--   * nobody can delete a top-up claim any more;
--   * top-up requests whose claim was already deleted become Cancelled.
-- =====================================================================

alter table public.machinery_diesel_claims
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid;
alter table public.machinery_fleet_topup_requests
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid,
  add column if not exists cancel_reason text;
alter table public.machinery_fleet_topup_requests drop constraint if exists machinery_fleet_topup_requests_cancel_reason_check;
alter table public.machinery_fleet_topup_requests
  add constraint machinery_fleet_topup_requests_cancel_reason_check check (cancel_reason is null or char_length(cancel_reason) <= 500);

-- 1) A top-up claim is never deleted by a person (a claim with a payment
--    voucher neither): cancel it instead.
create or replace function public.machinery_claim_paid_docs_keep()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null then return old; end if; -- the system itself
  if old.topup_request_id is not null then
    raise exception 'A fleet card top-up claim cannot be deleted. Cancel it instead, so it stays in the list.' using errcode = '42501';
  end if;
  if not public.is_machinery_super_admin()
     and exists (select 1 from public.machinery_claim_payment_docs d where d.claim_id = old.id) then
    raise exception 'Accounts attached a payment voucher to this claim, so it cannot be deleted.' using errcode = '42501';
  end if;
  return old;
end $$;
drop trigger if exists machinery_diesel_claims_keep_paid_docs on public.machinery_diesel_claims;
create trigger machinery_diesel_claims_keep_paid_docs
  before delete on public.machinery_diesel_claims
  for each row execute function public.machinery_claim_paid_docs_keep();

-- 2) A cancelled claim stays as it is; the cancel marks are set only by the cancel function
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
    raise exception 'This top-up claim was cancelled, so it cannot be changed.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists machinery_diesel_claims_cancelled_lock on public.machinery_diesel_claims;
create trigger machinery_diesel_claims_cancelled_lock
  before update on public.machinery_diesel_claims
  for each row execute function public.machinery_claim_cancelled_lock();

-- 3) Cancel a top-up claim that is still waiting for its reload receipt
create or replace function public.machinery_topup_claim_cancel(p_claim uuid, p_reason text default null)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  c record;
  v_me uuid := auth.uid();
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
  v_sub text := current_setting('request.jwt.claim.sub', true);
  v_claims text := current_setting('request.jwt.claims', true);
begin
  select * into c from public.machinery_diesel_claims where id = p_claim for update;
  if not found or c.topup_request_id is null then
    raise exception 'This is not a top-up claim.' using errcode = '23514';
  end if;
  if c.claimant_id is distinct from v_me and not public.is_machinery_super_admin() then
    raise exception 'Only the requester can cancel this top-up.' using errcode = '42501';
  end if;
  if c.cancelled_at is not null then
    raise exception 'This top-up claim is already cancelled.' using errcode = '23514';
  end if;
  if c.status <> 'draft' then
    raise exception 'Only a top-up that is still waiting for its reload receipt can be cancelled.' using errcode = '23514';
  end if;
  if exists (select 1 from public.machinery_claim_payment_docs d where d.claim_id = c.id) then
    raise exception 'Accounts already attached a payment voucher to this top-up. Ask Accounts to remove the voucher first.' using errcode = '23514';
  end if;
  -- done by the system for the requester (a draft cannot become anything but Pending otherwise)
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  update public.machinery_diesel_claims
     set status = 'rejected', cancelled_at = now(), cancelled_by = v_me,
         review_note = coalesce(v_reason, 'Cancelled by the requester'), reviewed_by = v_me, reviewed_at = now()
   where id = p_claim;
  update public.machinery_fleet_topup_requests
     set status = 'cancelled', cancelled_at = now(), cancelled_by = v_me, cancel_reason = v_reason
   where id = c.topup_request_id and status = 'approved';
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
end $$;
revoke all on function public.machinery_topup_claim_cancel(uuid, text) from public, anon;
grant execute on function public.machinery_topup_claim_cancel(uuid, text) to authenticated;

-- 4) The approver's Undo (straight after approving) still takes the draft claim away:
--    the request goes back to Pending, so nothing is lost.
create or replace function public.machinery_topup_undo(p_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  r record;
  c record;
  v_sub text := current_setting('request.jwt.claim.sub', true);
  v_claims text := current_setting('request.jwt.claims', true);
begin
  select * into r from public.machinery_fleet_topup_requests where id = p_id for update;
  if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
  if r.status not in ('approved', 'rejected') then
    raise exception 'This request is %, so it cannot be undone.', r.status using errcode = '23514';
  end if;
  if r.decided_by is distinct from auth.uid() and not public.is_machinery_super_admin() then
    raise exception 'Only the person who decided can undo it.' using errcode = '42501';
  end if;
  if r.status = 'approved' then
    select * into c from public.machinery_diesel_claims where topup_request_id = p_id;
    if found then
      if c.status <> 'draft' then
        raise exception 'The top-up claim is already submitted, so the approval cannot be undone.' using errcode = '23514';
      end if;
      if exists (select 1 from public.machinery_claim_payment_docs d where d.claim_id = c.id) then
        raise exception 'Accounts already attached a payment voucher, so the approval cannot be undone.' using errcode = '23514';
      end if;
      perform set_config('request.jwt.claim.sub', '', true);
      perform set_config('request.jwt.claims', '', true);
      delete from public.machinery_diesel_claim_lines where claim_id = c.id;
      delete from public.machinery_diesel_claims where id = c.id;
      perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
      perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    end if;
  end if;
  update public.machinery_fleet_topup_requests
     set status = 'pending', decided_by = null, decided_at = null, decision_note = null
   where id = p_id;
end $$;

-- 5) The printed request / the lists: who cancelled
create or replace function public.machinery_topup_print(p_id uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select to_jsonb(r) || jsonb_build_object(
           'requested_by_name', (select coalesce(a.full_name, a.email) from public.machinery_portal_admins a where a.user_id = r.requested_by),
           'decided_by_name', (select coalesce(a.full_name, a.email) from public.machinery_portal_admins a where a.user_id = r.decided_by),
           'cancelled_by_name', (select coalesce(a.full_name, a.email) from public.machinery_portal_admins a where a.user_id = r.cancelled_by),
           'card_no', c.card_no,
           'provider', c.provider,
           'vehicle', coalesce(v.reg_no, v.name),
           'claim_no', (select cl.claim_no from public.machinery_diesel_claims cl where cl.topup_request_id = r.id))
    from public.machinery_fleet_topup_requests r
    left join public.machinery_diesel_cards c on c.id = r.card_id
    left join public.machinery_machines v on v.id = c.vehicle_id
   where r.id = p_id
     and (r.requested_by = auth.uid()
          or public.is_machinery_super_admin()
          or public.machinery_topup_approver(r.company_id, r.requested_by)
          or public.machinery_can(r.company_id, 'cards', 'edit')
          or public.machinery_can(r.company_id, 'topup', 'process')
          or public.machinery_can(r.company_id, 'claims', 'pay'));
$$;
revoke all on function public.machinery_topup_print(uuid) from public, anon;
grant execute on function public.machinery_topup_print(uuid) to authenticated;

-- 6) Approved requests whose top-up claim was already deleted: Cancelled
update public.machinery_fleet_topup_requests r
   set status = 'cancelled', cancelled_at = now(), cancel_reason = 'The top-up claim was deleted'
 where r.status = 'approved'
   and not exists (select 1 from public.machinery_diesel_claims c where c.topup_request_id = r.id);

notify pgrst, 'reload schema';

-- Check: top-up requests by status
select status, count(*) as requests from public.machinery_fleet_topup_requests group by status order by status;
