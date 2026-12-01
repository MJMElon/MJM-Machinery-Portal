-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs all earlier migrations (20270105 at least). Safe to run more than once.
-- =====================================================================
-- Fleet card top-up: payment before the receipt.
--
--   1. A top-up request is approved → a draft top-up claim is in the
--      requester's My Claims (as before). The requester prints the approved
--      request (who approved it, date and time) for Accounts.
--   2. Accounts see every approved top-up in Claims Approval & Payment →
--      To pay straight away (the claim is still a draft there) and attach the
--      PAYMENT VOUCHER. The requester sees the voucher in My Claims.
--   3. The requester tops up the card, attaches the reload receipt to that
--      claim and submits it. It needs no second approval (the request was
--      approved for exactly this card and amount): it goes to "Pending for
--      reimbursement", for Accounts to check the receipt.
--   4. Accounts mark it Paid (the request becomes Topped up), or send it back
--      to the requester with a reason when the receipt is not right.
-- =====================================================================

-- 1) Accounts (claims: pay) may read a top-up claim while it is still a draft,
--    its rows, and the top-up request itself.
drop policy if exists "diesel_claims_read" on public.machinery_diesel_claims;
create policy "diesel_claims_read" on public.machinery_diesel_claims
  for select to authenticated
  using ((claimant_id = auth.uid() and public.machinery_can(company_id, 'claims', 'view'))
         or public.is_machinery_super_admin()
         or (status <> 'draft'
             and (public.machinery_can(company_id, 'claims', 'view_all')
                  or public.machinery_can(company_id, 'report', 'view')
                  or public.machinery_claim_reviewable(company_id, claimant_id)))
         or (status = 'draft' and topup_request_id is not null and public.machinery_can(company_id, 'claims', 'pay')));

drop policy if exists "claim_lines_read" on public.machinery_diesel_claim_lines;
create policy "claim_lines_read" on public.machinery_diesel_claim_lines
  for select to authenticated
  using (exists (
    select 1 from public.machinery_diesel_claims c
     where c.id = machinery_diesel_claim_lines.claim_id
       and ((c.claimant_id = auth.uid() and public.machinery_can(c.company_id, 'claims', 'view'))
            or public.is_machinery_super_admin()
            or (c.status <> 'draft'
                and (public.machinery_can(c.company_id, 'claims', 'view_all')
                     or public.machinery_can(c.company_id, 'report', 'view')
                     or public.machinery_can(c.company_id, 'usage', 'view')
                     or public.machinery_claim_reviewable(c.company_id, c.claimant_id)))
            or (c.status = 'draft' and c.topup_request_id is not null and public.machinery_can(c.company_id, 'claims', 'pay')))));

drop policy if exists "topup_read" on public.machinery_fleet_topup_requests;
create policy "topup_read" on public.machinery_fleet_topup_requests
  for select to authenticated
  using (requested_by = auth.uid()
         or public.machinery_topup_approver(company_id, requested_by)
         or public.machinery_can(company_id, 'cards', 'edit')
         or public.machinery_can(company_id, 'topup', 'process')
         or public.machinery_can(company_id, 'claims', 'pay'));

-- 2) Payment documents: Accounts may attach the voucher to an approved top-up
--    while its claim is still a draft (and take it off again until it is paid).
create or replace function public.machinery_claim_payment_editable(p_claim uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.machinery_diesel_claims c
     where c.id = p_claim
       and (c.status in ('approved', 'paid') or (c.status = 'draft' and c.topup_request_id is not null))
       and coalesce(public.machinery_can(c.company_id, 'claims', 'pay'), false)
       and (c.claimant_id <> auth.uid() or public.is_machinery_super_admin())
  );
$$;

create or replace function public.machinery_claim_payment_removable(p_claim uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.machinery_claim_payment_editable(p_claim)
     and exists (select 1 from public.machinery_diesel_claims c where c.id = p_claim and c.status in ('approved', 'draft'));
$$;

-- A claim with a payment voucher is kept: the requester cannot delete it, and
-- the approval of its top-up request cannot be undone.
create or replace function public.machinery_claim_paid_docs_keep()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_machinery_super_admin()
     and exists (select 1 from public.machinery_claim_payment_docs d where d.claim_id = old.id) then
    raise exception 'Accounts attached a payment voucher to this claim, so it cannot be deleted.' using errcode = '42501';
  end if;
  return old;
end $$;
drop trigger if exists machinery_diesel_claims_keep_paid_docs on public.machinery_diesel_claims;
create trigger machinery_diesel_claims_keep_paid_docs
  before delete on public.machinery_diesel_claims
  for each row execute function public.machinery_claim_paid_docs_keep();

create or replace function public.machinery_topup_undo(p_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  r record;
  c record;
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
      delete from public.machinery_diesel_claim_lines where claim_id = c.id;
      delete from public.machinery_diesel_claims where id = c.id;
    end if;
  end if;
  update public.machinery_fleet_topup_requests
     set status = 'pending', decided_by = null, decided_at = null, decision_note = null
   where id = p_id;
end $$;

-- 3) Submitting a top-up claim: the reload receipt must be attached, and it
--    needs no second approval (approved by the approver of the request).
--    Runs after machinery_topup_claim_check (same card, same amount).
create or replace function public.machinery_topup_claim_submit()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare r record;
begin
  if new.topup_request_id is null or new.status <> 'pending' or old.status <> 'draft' then
    return new;
  end if;
  select * into r from public.machinery_fleet_topup_requests where id = new.topup_request_id;
  if not found or r.status <> 'approved' then return new; end if;
  if not exists (select 1 from public.machinery_diesel_claim_lines l
                  where l.claim_id = new.id and l.line_kind = 'reload' and l.receipt_path is not null) then
    raise exception 'Attach the reload receipt to this top-up claim first, then submit it.' using errcode = '23514';
  end if;
  new.status := 'approved';
  new.reviewed_by := r.decided_by;
  new.reviewed_at := now();
  new.review_note := null;
  return new;
end $$;
drop trigger if exists machinery_topup_claim_submit on public.machinery_diesel_claims;
create trigger machinery_topup_claim_submit
  before update of status on public.machinery_diesel_claims
  for each row execute function public.machinery_topup_claim_submit();

-- The requester's own update ends as "approved" for a top-up claim (the trigger above), so the
-- update rule lets that through. Nobody can approve their own claim by hand: the guard
-- machinery_diesel_claims_guard still refuses a status the requester sets to "approved".
drop policy if exists "diesel_claims_update" on public.machinery_diesel_claims;
create policy "diesel_claims_update" on public.machinery_diesel_claims
  for update to authenticated
  using ((claimant_id = auth.uid() and status in ('pending', 'draft') and public.machinery_can(company_id, 'claims', 'edit'))
         or (status <> 'draft' and public.machinery_claim_reviewable(company_id, claimant_id)))
  with check ((claimant_id = auth.uid() and status in ('pending', 'draft', 'recorded') and public.machinery_can(company_id, 'claims', 'edit'))
              or (claimant_id = auth.uid() and status = 'approved' and topup_request_id is not null and public.machinery_can(company_id, 'claims', 'edit'))
              or (status <> 'draft' and public.machinery_claim_reviewable(company_id, claimant_id)));

-- 4) Accounts: the receipt is not right → back to the requester (Draft) with a reason
create or replace function public.machinery_topup_claim_send_back(p_claim uuid, p_note text default null)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  c record;
  v_me uuid := auth.uid();
  v_sub text := current_setting('request.jwt.claim.sub', true);
  v_claims text := current_setting('request.jwt.claims', true);
begin
  select * into c from public.machinery_diesel_claims where id = p_claim for update;
  if not found or c.topup_request_id is null then
    raise exception 'This is not a top-up claim.' using errcode = '23514';
  end if;
  if c.status <> 'approved' then
    raise exception 'Only a top-up claim waiting for payment can be sent back.' using errcode = '23514';
  end if;
  if not coalesce(public.machinery_can(c.company_id, 'claims', 'pay'), false) then
    raise exception 'Only an accountant can send a top-up claim back.' using errcode = '42501';
  end if;
  if c.claimant_id = v_me and not public.is_machinery_super_admin() then
    raise exception 'You cannot send back your own claim.' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then
    raise exception 'Write the reason, so the requester knows what to correct.' using errcode = '23514';
  end if;
  -- done by the system for the accountant (a claim cannot go back to Draft otherwise)
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  update public.machinery_diesel_claims
     set status = 'draft', review_note = left(btrim(p_note), 500), reviewed_by = v_me, reviewed_at = now()
   where id = p_claim;
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
end $$;
revoke all on function public.machinery_topup_claim_send_back(uuid, text) from public, anon;
grant execute on function public.machinery_topup_claim_send_back(uuid, text) to authenticated;

-- 5) Everything the printed top-up request shows (names, card, vehicle), for
--    the requester, the approvers, the card managers and Accounts.
create or replace function public.machinery_topup_print(p_id uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select to_jsonb(r) || jsonb_build_object(
           'requested_by_name', (select coalesce(a.full_name, a.email) from public.machinery_portal_admins a where a.user_id = r.requested_by),
           'decided_by_name', (select coalesce(a.full_name, a.email) from public.machinery_portal_admins a where a.user_id = r.decided_by),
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

notify pgrst, 'reload schema';

-- Check: approved top-ups that Accounts now see in To pay
select count(*) filter (where c.status = 'draft') as waiting_for_voucher_or_receipt,
       count(*) filter (where c.status = 'approved') as receipt_in_waiting_to_be_marked_paid
  from public.machinery_diesel_claims c
  join public.machinery_fleet_topup_requests r on r.id = c.topup_request_id
 where r.status = 'approved';
