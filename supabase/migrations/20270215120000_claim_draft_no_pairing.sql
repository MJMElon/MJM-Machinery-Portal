-- Fuel claims: a DRAFT claim is not matched to Fuel Records (Fleet Card Manage).
--
-- A claim saved as draft may never be submitted, so its fleet card receipts must
-- not take a fill-up in Fuel Records. They are paired when the claim is submitted
-- (draft → pending / recorded), and let go again when the claim goes back to draft
-- (taken back, or a recorded claim opened to edit).
--
-- Changes:
--   * machinery_pair_line / machinery_pair_usage: skip claims in 'draft' (as 'rejected')
--   * machinery_claim_status_pair_trg: draft counts as "not active", like rejected
--   * once: fill-ups paired with a draft claim's receipt are let go and paired again
--     (with a submitted claim's receipt, if one fits)
-- Reports (machinery_usage_counted, machinery_card_month_usage) already treat a
-- draft claim as not claimed, so they do not change.

create or replace function public.machinery_pair_usage(p_usage uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare u record; v_line uuid;
begin
  select * into u from public.machinery_diesel_card_usage where id = p_usage;
  if not found or u.claim_line_id is not null then return u.claim_line_id; end if;
  -- 1) a receipt on this card (of a submitted claim)
  select l.id into v_line
    from public.machinery_diesel_claim_lines l
    join public.machinery_diesel_claims c on c.id = l.claim_id
   where l.card_id = u.card_id and l.payment = 'fleet_card' and l.line_kind = 'fill'
     and c.status not in ('rejected', 'draft')
     and l.fill_date between u.fill_date - 1 and u.fill_date + 1
     and (abs(l.amount - u.amount) <= 0.10
          or (u.receipt_no is not null and l.receipt_no is not null
              and regexp_replace(lower(l.receipt_no), '[^a-z0-9]', '', 'g') = regexp_replace(lower(u.receipt_no), '[^a-z0-9]', '', 'g')))
     and not exists (select 1 from public.machinery_diesel_card_usage x where x.claim_line_id = l.id)
   order by (l.fill_date = u.fill_date) desc, abs(l.amount - u.amount), abs(coalesce(l.litres, 0) - coalesce(u.litres, 0)), l.created_at
   limit 1;
  -- 2) a receipt a driver of this card put on another card (that card has no fill-up for it)
  if v_line is null then
    select l.id into v_line
      from public.machinery_diesel_claim_lines l
      join public.machinery_diesel_claims c on c.id = l.claim_id
      join public.machinery_diesel_cards cd on cd.id = u.card_id
     where l.company_id = u.company_id and l.card_id is distinct from u.card_id
       and l.payment = 'fleet_card' and l.line_kind = 'fill'
       and c.status not in ('rejected', 'draft', 'approved', 'paid')
       and (c.claimant_id = any (coalesce(cd.driver_ids, '{}')) or c.claimant_id = u.driver_id)
       and l.fill_date between u.fill_date - 1 and u.fill_date + 1
       and (abs(l.amount - u.amount) <= 0.10
            or (u.receipt_no is not null and l.receipt_no is not null
                and regexp_replace(lower(l.receipt_no), '[^a-z0-9]', '', 'g') = regexp_replace(lower(u.receipt_no), '[^a-z0-9]', '', 'g')))
       and not exists (select 1 from public.machinery_diesel_card_usage x where x.claim_line_id = l.id)
     order by (l.fill_date = u.fill_date) desc, abs(l.amount - u.amount), l.created_at
     limit 1;
    if v_line is not null then
      update public.machinery_diesel_card_usage set claim_line_id = v_line where id = p_usage and claim_line_id is null;
      update public.machinery_diesel_claim_lines set card_id = u.card_id where id = v_line;
      return v_line;
    end if;
  end if;
  if v_line is not null then
    update public.machinery_diesel_card_usage set claim_line_id = v_line where id = p_usage and claim_line_id is null;
  end if;
  return v_line;
end $$;

create or replace function public.machinery_pair_line(p_line uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l record; v_usage uuid; v_card uuid;
begin
  select ln.*, c.status as claim_status, c.claimant_id into l
    from public.machinery_diesel_claim_lines ln join public.machinery_diesel_claims c on c.id = ln.claim_id
   where ln.id = p_line;
  -- a draft is not submitted yet: it waits (paired when submitted)
  if not found or l.payment <> 'fleet_card' or l.line_kind <> 'fill' or l.claim_status in ('rejected', 'draft') then return; end if;
  if exists (select 1 from public.machinery_diesel_card_usage x where x.claim_line_id = p_line) then return; end if;
  -- 1) the card of the receipt's vehicle
  if l.card_id is not null then
    select u.id into v_usage
      from public.machinery_diesel_card_usage u
     where u.card_id = l.card_id and u.claim_line_id is null
       and u.fill_date between l.fill_date - 1 and l.fill_date + 1
       and (abs(l.amount - u.amount) <= 0.10
            or (u.receipt_no is not null and l.receipt_no is not null
                and regexp_replace(lower(l.receipt_no), '[^a-z0-9]', '', 'g') = regexp_replace(lower(u.receipt_no), '[^a-z0-9]', '', 'g')))
     order by (u.fill_date = l.fill_date) desc, abs(l.amount - u.amount), abs(coalesce(l.litres, 0) - coalesce(u.litres, 0)), u.fill_at nulls last
     limit 1;
  end if;
  -- 2) another card the claimant drives (the receipt row moves to it)
  if v_usage is null and l.claim_status not in ('approved', 'paid') then
    select u.id, u.card_id into v_usage, v_card
      from public.machinery_diesel_card_usage u
      join public.machinery_diesel_cards cd on cd.id = u.card_id
     where cd.company_id = l.company_id and u.card_id is distinct from l.card_id and u.claim_line_id is null
       and (l.claimant_id = any (coalesce(cd.driver_ids, '{}')) or u.driver_id = l.claimant_id)
       and u.fill_date between l.fill_date - 1 and l.fill_date + 1
       and (abs(l.amount - u.amount) <= 0.10
            or (u.receipt_no is not null and l.receipt_no is not null
                and regexp_replace(lower(l.receipt_no), '[^a-z0-9]', '', 'g') = regexp_replace(lower(u.receipt_no), '[^a-z0-9]', '', 'g')))
     order by (u.fill_date = l.fill_date) desc, abs(l.amount - u.amount), u.fill_at nulls last
     limit 1;
    if v_usage is not null then
      update public.machinery_diesel_card_usage set claim_line_id = p_line where id = v_usage and claim_line_id is null;
      update public.machinery_diesel_claim_lines set card_id = v_card where id = p_line;
      return;
    end if;
  end if;
  if v_usage is not null then
    update public.machinery_diesel_card_usage set claim_line_id = p_line where id = v_usage and claim_line_id is null;
  end if;
end $$;

-- The claim's status changed: rejected / draft let go of their Fuel Records fill-ups;
-- back to a submitted status, the receipts are paired again.
create or replace function public.machinery_claim_status_pair_trg()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_was boolean := old.status not in ('rejected', 'draft');
  v_is  boolean := new.status not in ('rejected', 'draft');
begin
  if v_was and not v_is then
    for r in update public.machinery_diesel_card_usage u set claim_line_id = null
              where u.claim_line_id in (select l.id from public.machinery_diesel_claim_lines l where l.claim_id = new.id)
             returning u.id loop
      perform public.machinery_pair_usage(r.id);
    end loop;
  elsif v_is and not v_was then
    for r in select l.id from public.machinery_diesel_claim_lines l where l.claim_id = new.id order by l.line_no loop
      perform public.machinery_pair_line(r.id);
    end loop;
  end if;
  return null;
end $$;

-- Once: fill-ups that were paired with a draft claim's receipt are let go, then paired
-- again (with a submitted claim's receipt, if one fits).
do $$
declare r record;
begin
  for r in update public.machinery_diesel_card_usage u set claim_line_id = null
            where u.claim_line_id in (select l.id from public.machinery_diesel_claim_lines l
                                        join public.machinery_diesel_claims c on c.id = l.claim_id
                                       where c.status = 'draft')
           returning u.id loop
    perform public.machinery_pair_usage(r.id);
  end loop;
end $$;
