-- Fuel claims: a Super Admin corrects someone else's fleet card receipt rows and
-- matches them with Fuel Records (Fleet Card Manage) by hand.
--
--   1. machinery_admin_update_claim_line   change date / litres / RM / receipt no. / remark of a
--                                           fleet card fill-up row on any claim, whatever its status
--                                           (approved / paid / recorded too); a reason is required
--   2. machinery_admin_line_candidates     Fuel Records fill-ups that could be this row: not matched yet,
--                                           same card (or another card the claimant drives), date ±3 days
--      machinery_admin_match_line         match a row with one of them (optionally take its RM)
--      machinery_admin_unmatch_line       let a row go of its fill-up
--   3. machinery_admin_unmatched_suggestions / machinery_admin_match_lines
--                                           Fuel Records → "Fix unmatched claims": a card's unmatched rows
--                                           of the month, each with the likely fill-up (same driver, date ±1,
--                                           litres within 0.05), matched in one go and given its RM
--
-- Every change is written to machinery_claim_line_audit (who, when, field, old, new, reason).
-- All of it is for super admins only (is_machinery_super_admin()); nobody else can call it.
--
-- How the locks are passed: the functions set the transaction-local setting
-- machinery.admin_edit = 'on'. The receipt lock (approved / paid claims) and the claim guard
-- let a change through only when that setting is on AND the caller is a super admin
-- (machinery_admin_override()), so the setting alone opens nothing. A row matched by hand is
-- not re-paired by the pairing trigger while machinery.skip_pair = 'on' (set in the same way).

-- ── audit ────────────────────────────────────────────────────────────────────────────
create table if not exists public.machinery_claim_line_audit (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null,
  claim_id    uuid not null,
  line_id     uuid not null,
  usage_id    uuid,
  action      text not null check (action in ('edit', 'match', 'unmatch')),
  field       text,
  old_value   text,
  new_value   text,
  reason      text not null check (char_length(btrim(reason)) between 1 and 500),
  changed_by  uuid not null,
  changed_at  timestamptz not null default now()
);
create index if not exists machinery_claim_line_audit_claim_idx on public.machinery_claim_line_audit (claim_id, changed_at);
create index if not exists machinery_claim_line_audit_line_idx on public.machinery_claim_line_audit (line_id, changed_at);

alter table public.machinery_claim_line_audit enable row level security;
-- read: super admins; written only by the functions below (no insert / update / delete policy)
drop policy if exists machinery_claim_line_audit_read on public.machinery_claim_line_audit;
create policy machinery_claim_line_audit_read on public.machinery_claim_line_audit
  for select to authenticated using (public.is_machinery_super_admin());
revoke all on public.machinery_claim_line_audit from anon;
revoke insert, update, delete, truncate on public.machinery_claim_line_audit from authenticated;
grant select on public.machinery_claim_line_audit to authenticated;

-- ── the override (setting on AND super admin) ────────────────────────────────────────────
create or replace function public.machinery_admin_override()
returns boolean language sql stable set search_path = public as $$
  select coalesce(current_setting('machinery.admin_edit', true), '') = 'on'
         and public.is_machinery_super_admin();
$$;

-- receipt lock: as 20261213, plus the super admin override
create or replace function public.machinery_claim_lines_lock()
returns trigger language plpgsql set search_path = public as $$
declare v_status text;
begin
  if auth.uid() is null or public.machinery_admin_override() then
    return coalesce(new, old);
  end if;
  select c.status into v_status from public.machinery_diesel_claims c where c.id = coalesce(new.claim_id, old.claim_id);
  -- (no claim any more = the claim itself is being deleted)
  if v_status in ('approved', 'paid') then
    raise exception 'This claim is approved or paid, so its receipts are locked. Move it back to Pending first.' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.claim_id <> old.claim_id then
    raise exception 'A receipt cannot move to another claim.' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

-- claim guard: as 20270116, plus the super admin override (the claim's totals follow its rows
-- through machinery_diesel_claim_totals; nothing else of the claim is changed by these functions)
create or replace function public.machinery_diesel_claims_guard()
returns trigger language plpgsql set search_path = public as $$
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
       and not public.machinery_claim_vehicle_ok(new.vehicle_id, new.company_id) then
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

  -- a super admin correcting a receipt row (machinery_admin_update_claim_line / _match_line):
  -- the totals follow the rows, the status and everything else stay as they are
  if public.machinery_admin_override() then
    if new.status is distinct from old.status or new.claimant_id <> old.claimant_id or new.company_id <> old.company_id
       or new.claim_no is distinct from old.claim_no then
      raise exception 'Only the receipt rows can be corrected here.' using errcode = '42501';
    end if;
    return new;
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
     and not public.machinery_claim_vehicle_ok(new.vehicle_id, new.company_id) then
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
      if old.claimant_id = auth.uid() and not public.is_machinery_super_admin() then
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

-- pairing trigger: as 20261212, but quiet while a super admin matches a row by hand
create or replace function public.machinery_claim_line_pair_trg()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_old uuid;
begin
  if coalesce(current_setting('machinery.skip_pair', true), '') = 'on' then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    if (new.card_id, new.payment, new.line_kind, new.fill_date, new.amount, coalesce(new.receipt_no, ''))
       is not distinct from (old.card_id, old.payment, old.line_kind, old.fill_date, old.amount, coalesce(old.receipt_no, '')) then
      return null;
    end if;
    -- the receipt changed: let go of its statement row, then pair again
    update public.machinery_diesel_card_usage set claim_line_id = null where claim_line_id = new.id returning id into v_old;
  end if;
  perform public.machinery_pair_line(new.id);
  if v_old is not null then perform public.machinery_pair_usage(v_old); end if;
  return null;
end $$;

-- ── helpers ──────────────────────────────────────────────────────────────────────────
create or replace function public.machinery_admin_assert()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_machinery_super_admin() then
    raise exception 'Only a super admin can correct or match someone else''s claim.' using errcode = '42501';
  end if;
  return auth.uid();
end $$;

-- the row and its claim, locked; a fleet card fill-up row only
create or replace function public.machinery_admin_line(p_line uuid)
returns record language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select l.id, l.claim_id, l.company_id, l.card_id, l.fill_date, l.litres, l.amount, l.receipt_no, l.remark,
         l.subsidised, l.unit_price, l.payment, l.line_kind,
         c.status as claim_status, c.claimant_id, c.cancelled_at
    into r
    from public.machinery_diesel_claim_lines l
    join public.machinery_diesel_claims c on c.id = l.claim_id
   where l.id = p_line
     for update of l, c;
  if not found then
    raise exception 'Claim row not found.' using errcode = 'P0002';
  end if;
  if r.payment <> 'fleet_card' or r.line_kind <> 'fill' then
    raise exception 'Only a fleet card fill-up row can be corrected or matched here.' using errcode = '23514';
  end if;
  return r;
end $$;

-- ── 1. correct a row ─────────────────────────────────────────────────────────────────
create or replace function public.machinery_admin_update_claim_line(
  p_line uuid, p_fill_date date, p_litres numeric, p_amount numeric,
  p_receipt_no text, p_remark text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.machinery_admin_assert();
  l record;
  v_litres numeric := round(p_litres, 2);
  v_amount numeric := round(p_amount, 2);
  v_receipt text := nullif(btrim(coalesce(p_receipt_no, '')), '');
  v_remark text := nullif(btrim(coalesce(p_remark, '')), '');
  v_reason text := btrim(coalesce(p_reason, ''));
  v_usage record;
  v_n int;
begin
  if v_reason = '' then
    raise exception 'Give the reason for the change.' using errcode = '23514';
  end if;
  if p_fill_date is null or v_litres is null or v_amount is null then
    raise exception 'Date, litres and RM are all needed.' using errcode = '23514';
  end if;
  if v_litres <= 0 or v_litres >= 5000 or v_amount < 0 then
    raise exception 'Litres must be above 0 and RM 0 or more.' using errcode = '23514';
  end if;
  l := public.machinery_admin_line(p_line);

  insert into public.machinery_claim_line_audit (company_id, claim_id, line_id, action, field, old_value, new_value, reason, changed_by)
  select l.company_id, l.claim_id, l.id, 'edit', f, o, n, v_reason, v_uid
    from (values ('fill_date',  l.fill_date::text,  p_fill_date::text),
                 ('litres',     l.litres::text,     v_litres::numeric(8,2)::text),
                 ('amount',     l.amount::text,     v_amount::numeric(10,2)::text),
                 ('receipt_no', l.receipt_no,       v_receipt),
                 ('remark',     l.remark,           v_remark)) v(f, o, n)
   where o is distinct from n;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('line_id', l.id, 'changed', 0);
  end if;

  -- a row already matched with a fill-up near the new date keeps it (a match made by hand
  -- stays); otherwise the pairing trigger looks for the right fill-up again
  select u.id, u.fill_date into v_usage from public.machinery_diesel_card_usage u where u.claim_line_id = l.id;
  perform set_config('machinery.admin_edit', 'on', true);
  if v_usage.id is not null and abs(v_usage.fill_date - p_fill_date) <= 3 then
    perform set_config('machinery.skip_pair', 'on', true);
  end if;
  update public.machinery_diesel_claim_lines
     set fill_date = p_fill_date,
         litres = v_litres,
         amount = v_amount,
         receipt_no = v_receipt,
         remark = v_remark,
         -- RM / litre follows (a subsidised fill: the subsidy trigger works it out the same way)
         unit_price = case when v_litres > 0 then round(v_amount / v_litres, 3) else unit_price end
   where id = l.id;
  perform set_config('machinery.skip_pair', 'off', true);
  perform set_config('machinery.admin_edit', 'off', true);

  return jsonb_build_object('line_id', l.id, 'changed', v_n,
    'usage_id', (select u.id from public.machinery_diesel_card_usage u where u.claim_line_id = l.id));
end $$;

-- ── 2. match by hand ─────────────────────────────────────────────────────────────────
-- Fill-ups in Fuel Records that could be this row: not matched yet, same company, the row's card
-- or another card the claimant drives, date ±3 days. Closest first.
create or replace function public.machinery_admin_line_candidates(p_line uuid)
returns table (usage_id uuid, card_id uuid, card_no text, same_card boolean, fill_date date, fill_time text,
               driver text, litres numeric, amount numeric, receipt_no text, station text, source text, day_diff int)
language plpgsql stable security definer set search_path = public as $$
declare l record;
begin
  perform public.machinery_admin_assert();
  select ln.id, ln.company_id, ln.card_id, ln.fill_date, ln.litres, ln.amount, c.claimant_id
    into l
    from public.machinery_diesel_claim_lines ln join public.machinery_diesel_claims c on c.id = ln.claim_id
   where ln.id = p_line;
  if not found then
    raise exception 'Claim row not found.' using errcode = 'P0002';
  end if;
  return query
  select u.id, u.card_id, cd.card_no, (u.card_id = l.card_id), u.fill_date,
         to_char(u.fill_at at time zone 'Asia/Kuala_Lumpur', 'HH24:MI'),
         coalesce((select coalesce(a.full_name, a.email) from public.machinery_portal_admins a where a.user_id = u.driver_id), u.driver_name),
         u.litres, u.amount, u.receipt_no, u.station, u.source, (u.fill_date - l.fill_date)
    from public.machinery_diesel_card_usage u
    join public.machinery_diesel_cards cd on cd.id = u.card_id
   where u.company_id = l.company_id
     and u.claim_line_id is null
     and u.fill_date between l.fill_date - 3 and l.fill_date + 3
     and (u.card_id = l.card_id
          or l.claimant_id = any (coalesce(cd.driver_ids, '{}'))
          or u.driver_id = l.claimant_id)
   order by (u.card_id = l.card_id) desc, abs(u.fill_date - l.fill_date),
            abs(u.litres - coalesce(l.litres, 0)), abs(u.amount - l.amount), u.fill_at nulls last;
end $$;

create or replace function public.machinery_admin_match_line(
  p_line uuid, p_usage uuid, p_copy_amount boolean default false, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.machinery_admin_assert();
  l record;
  u record;
  v_reason text := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Matched by hand with Fuel Records');
  v_copy boolean;
begin
  l := public.machinery_admin_line(p_line);
  if l.claim_status in ('draft', 'rejected') or l.cancelled_at is not null then
    raise exception 'A draft, rejected or cancelled claim is not matched with Fuel Records.' using errcode = '23514';
  end if;
  if exists (select 1 from public.machinery_diesel_card_usage x where x.claim_line_id = l.id) then
    raise exception 'This claim row is already matched with a fill-up. Unmatch it first.' using errcode = '23505';
  end if;
  select x.*, cd.driver_ids into u
    from public.machinery_diesel_card_usage x join public.machinery_diesel_cards cd on cd.id = x.card_id
   where x.id = p_usage
     for update of x;
  if not found then
    raise exception 'Fuel Records fill-up not found.' using errcode = 'P0002';
  end if;
  if u.claim_line_id is not null then
    raise exception 'This Fuel Records fill-up is already matched with another claim row.' using errcode = '23505';
  end if;
  if u.company_id <> l.company_id then
    raise exception 'The fill-up belongs to another company.' using errcode = '23514';
  end if;
  if abs(u.fill_date - l.fill_date) > 3 then
    raise exception 'The fill-up is more than 3 days from the receipt date.' using errcode = '23514';
  end if;
  if u.card_id is distinct from l.card_id
     and not (l.claimant_id = any (coalesce(u.driver_ids, '{}')) or u.driver_id = l.claimant_id) then
    raise exception 'The fill-up is on a card the claimant does not drive.' using errcode = '23514';
  end if;
  v_copy := coalesce(p_copy_amount, false) and u.amount is distinct from l.amount;

  perform set_config('machinery.admin_edit', 'on', true);
  perform set_config('machinery.skip_pair', 'on', true);
  update public.machinery_diesel_card_usage set claim_line_id = l.id where id = u.id;
  if u.card_id is distinct from l.card_id or v_copy then
    update public.machinery_diesel_claim_lines
       set card_id = u.card_id,
           amount = case when v_copy then u.amount else amount end,
           unit_price = case when v_copy and coalesce(litres, 0) > 0 then round(u.amount / litres, 3) else unit_price end
     where id = l.id;
  end if;
  perform set_config('machinery.skip_pair', 'off', true);
  perform set_config('machinery.admin_edit', 'off', true);

  insert into public.machinery_claim_line_audit (company_id, claim_id, line_id, usage_id, action, field, old_value, new_value, reason, changed_by)
  values (l.company_id, l.claim_id, l.id, u.id, 'match', 'fuel_record', null,
          format('%s · %s L · RM %s', u.fill_date, u.litres, u.amount), v_reason, v_uid);
  if u.card_id is distinct from l.card_id then
    insert into public.machinery_claim_line_audit (company_id, claim_id, line_id, usage_id, action, field, old_value, new_value, reason, changed_by)
    values (l.company_id, l.claim_id, l.id, u.id, 'match', 'card_id', l.card_id::text, u.card_id::text, v_reason, v_uid);
  end if;
  if v_copy then
    insert into public.machinery_claim_line_audit (company_id, claim_id, line_id, usage_id, action, field, old_value, new_value, reason, changed_by)
    values (l.company_id, l.claim_id, l.id, u.id, 'match', 'amount', l.amount::text, u.amount::text, v_reason, v_uid);
  end if;
  return jsonb_build_object('line_id', l.id, 'usage_id', u.id, 'amount_copied', v_copy);
end $$;

create or replace function public.machinery_admin_unmatch_line(p_line uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.machinery_admin_assert();
  l record;
  u record;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_reason = '' then
    raise exception 'Give the reason for unmatching.' using errcode = '23514';
  end if;
  l := public.machinery_admin_line(p_line);
  select x.id, x.fill_date, x.litres, x.amount into u
    from public.machinery_diesel_card_usage x where x.claim_line_id = l.id for update;
  if not found then
    raise exception 'This claim row is not matched with a fill-up.' using errcode = 'P0002';
  end if;
  -- the fill-up is not re-paired on its own right away (it would take this same row again)
  update public.machinery_diesel_card_usage set claim_line_id = null where id = u.id;
  insert into public.machinery_claim_line_audit (company_id, claim_id, line_id, usage_id, action, field, old_value, new_value, reason, changed_by)
  values (l.company_id, l.claim_id, l.id, u.id, 'unmatch', 'fuel_record',
          format('%s · %s L · RM %s', u.fill_date, u.litres, u.amount), null, v_reason, v_uid);
  return jsonb_build_object('line_id', l.id, 'usage_id', u.id);
end $$;

-- ── 3. Fuel Records → Fix unmatched claims ───────────────────────────────────────────
-- The card's fleet card rows of the month (submitted claims) that have no fill-up yet, each with
-- the likely fill-up on the card: same driver, date ±1, litres within 0.05, not matched yet
-- (each fill-up suggested once; closest date, then litres, first).
create or replace function public.machinery_admin_unmatched_suggestions(p_card uuid, p_month text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  d1 date := to_date(p_month || '-01', 'YYYY-MM-DD');
  d2 date := (to_date(p_month || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date;
  v_drivers uuid[];
  v_used uuid[] := '{}';
  r record;
  s record;
  v_out jsonb := '[]'::jsonb;
begin
  perform public.machinery_admin_assert();
  select coalesce(cd.driver_ids, '{}') into v_drivers from public.machinery_diesel_cards cd where cd.id = p_card;
  if not found then
    raise exception 'Fleet card not found.' using errcode = 'P0002';
  end if;
  for r in
    select l.id, l.claim_id, c.claim_no, c.status, c.claimant_id, l.fill_date, l.litres, l.amount, l.receipt_no,
           coalesce((select coalesce(a.full_name, a.email) from public.machinery_portal_admins a where a.user_id = c.claimant_id), '') as claimant
      from public.machinery_diesel_claim_lines l
      join public.machinery_diesel_claims c on c.id = l.claim_id
     where l.card_id = p_card and l.payment = 'fleet_card' and l.line_kind = 'fill'
       and c.status not in ('draft', 'rejected') and c.cancelled_at is null
       and l.fill_date between d1 and d2
       and not exists (select 1 from public.machinery_diesel_card_usage x where x.claim_line_id = l.id)
     order by l.fill_date, l.line_no
  loop
    select u.id, u.fill_date, u.litres, u.amount, u.receipt_no,
           to_char(u.fill_at at time zone 'Asia/Kuala_Lumpur', 'HH24:MI') as fill_time,
           coalesce((select coalesce(a.full_name, a.email) from public.machinery_portal_admins a where a.user_id = u.driver_id), u.driver_name) as driver
      into s
      from public.machinery_diesel_card_usage u
     where u.card_id = p_card and u.claim_line_id is null
       and not (u.id = any (v_used))
       and (u.driver_id = r.claimant_id or (u.driver_id is null and r.claimant_id = any (v_drivers)))
       and u.fill_date between r.fill_date - 1 and r.fill_date + 1
       and r.litres is not null and abs(u.litres - r.litres) <= 0.05
     order by abs(u.fill_date - r.fill_date), abs(u.litres - r.litres), abs(u.amount - r.amount), u.fill_at nulls last
     limit 1;
    if s.id is not null then
      v_used := v_used || s.id;
    end if;
    v_out := v_out || jsonb_build_object(
      'line_id', r.id, 'claim_id', r.claim_id, 'claim_no', r.claim_no, 'claim_status', r.status,
      'claimant', r.claimant, 'fill_date', r.fill_date, 'litres', r.litres, 'amount', r.amount, 'receipt_no', r.receipt_no,
      'usage', case when s.id is null then null else jsonb_build_object(
        'usage_id', s.id, 'fill_date', s.fill_date, 'fill_time', s.fill_time, 'litres', s.litres,
        'amount', s.amount, 'receipt_no', s.receipt_no, 'driver', s.driver) end);
    s := null;
  end loop;
  return v_out;
end $$;

-- match several rows in one go: [{ "line_id": …, "usage_id": … }, …]; all or nothing
create or replace function public.machinery_admin_match_lines(p_pairs jsonb, p_copy_amount boolean default true, p_reason text default null)
returns int language plpgsql security definer set search_path = public as $$
declare
  p jsonb;
  n int := 0;
begin
  perform public.machinery_admin_assert();
  if jsonb_typeof(p_pairs) <> 'array' then
    raise exception 'A list of rows to match is needed.' using errcode = '22023';
  end if;
  for p in select * from jsonb_array_elements(p_pairs) loop
    perform public.machinery_admin_match_line((p ->> 'line_id')::uuid, (p ->> 'usage_id')::uuid, p_copy_amount,
      coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Fix unmatched claims (Fuel Records)'));
    n := n + 1;
  end loop;
  return n;
end $$;

-- who may call what: signed-in people only; every function checks for a super admin itself
revoke all on function public.machinery_admin_override() from public, anon;
revoke all on function public.machinery_admin_assert() from public, anon, authenticated;
revoke all on function public.machinery_admin_line(uuid) from public, anon, authenticated;
revoke all on function public.machinery_admin_update_claim_line(uuid, date, numeric, numeric, text, text, text) from public, anon;
revoke all on function public.machinery_admin_line_candidates(uuid) from public, anon;
revoke all on function public.machinery_admin_match_line(uuid, uuid, boolean, text) from public, anon;
revoke all on function public.machinery_admin_unmatch_line(uuid, text) from public, anon;
revoke all on function public.machinery_admin_unmatched_suggestions(uuid, text) from public, anon;
revoke all on function public.machinery_admin_match_lines(jsonb, boolean, text) from public, anon;
grant execute on function public.machinery_admin_override() to authenticated;
grant execute on function public.machinery_admin_update_claim_line(uuid, date, numeric, numeric, text, text, text) to authenticated;
grant execute on function public.machinery_admin_line_candidates(uuid) to authenticated;
grant execute on function public.machinery_admin_match_line(uuid, uuid, boolean, text) to authenticated;
grant execute on function public.machinery_admin_unmatch_line(uuid, text) to authenticated;
grant execute on function public.machinery_admin_unmatched_suggestions(uuid, text) to authenticated;
grant execute on function public.machinery_admin_match_lines(jsonb, boolean, text) to authenticated;
