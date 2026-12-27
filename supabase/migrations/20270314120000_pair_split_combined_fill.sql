-- Fuel Records ↔ fuel claims: one fill-up typed by hand that is the total of several receipts.
--
-- Pairing is one Fuel Records fill-up to one claim row (machinery_diesel_card_usage.claim_line_id
-- is unique). A day can have two fill-ups by the same driver while the Fuel Records grid has one
-- box per driver per day, so the two get typed in as one combined fill-up (e.g. 49.872 L + 32.592 L
-- typed as 82.46 L / RM 177.29). The driver's claim then has the two receipts as two rows, neither
-- pairs with the combined fill-up, and the box counts the day twice (the hand-typed fill-up plus
-- both claim rows as "new records").
--
-- machinery_pair_split(card, date): when a hand-typed, unmatched fill-up on the card that day has
-- the same RM (within 0.10) as the total of two or more unmatched fleet card receipt rows of one
-- claimant that day (submitted claims only, same card), the fill-up is split into one fill-up per
-- receipt row (litres and RM of each receipt) and each is matched with its row. The day's total
-- stays the same. Only hand-typed fill-ups are split (never Fuel Station Portal / statement rows).
-- It runs whenever a claim row or a fill-up fails to pair one-to-one.

create or replace function public.machinery_pair_split(p_card uuid, p_date date)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  u record;
  g record;
  li record;
  v_first boolean;
  v_done integer := 0;
begin
  if p_card is null or p_date is null then return 0; end if;
  for u in
    select * from public.machinery_diesel_card_usage
     where card_id = p_card and fill_date = p_date and claim_line_id is null
       and source = 'manual' and external_ref is null
     order by created_at
  loop
    select c.claimant_id,
           array_agg(l.id order by l.line_no, l.created_at) as ids,
           sum(l.amount) as total
      into g
      from public.machinery_diesel_claim_lines l
      join public.machinery_diesel_claims c on c.id = l.claim_id
     where l.card_id = p_card and l.fill_date = p_date
       and l.payment = 'fleet_card' and l.line_kind = 'fill'
       and c.status not in ('rejected', 'draft')
       and (u.driver_id is null or c.claimant_id = u.driver_id)
       and not exists (select 1 from public.machinery_diesel_card_usage x where x.claim_line_id = l.id)
     group by c.claimant_id
    having count(*) >= 2 and abs(sum(l.amount) - u.amount) <= 0.10
     order by abs(sum(l.amount) - u.amount)
     limit 1;
    continue when g.claimant_id is null;

    v_first := true;
    for li in
      select l.* from public.machinery_diesel_claim_lines l
       where l.id = any (g.ids)
       order by array_position(g.ids, l.id)
    loop
      if v_first then
        update public.machinery_diesel_card_usage
           set litres = coalesce(li.litres, litres),
               amount = li.amount,
               claim_line_id = li.id,
               notes = btrim(coalesce(notes, '') || ' [Split from ' || u.litres || ' L / RM ' || u.amount
                             || ' typed as one fill-up, to match the claim receipts]')
         where id = u.id and claim_line_id is null;
        v_first := false;
      else
        insert into public.machinery_diesel_card_usage
          (company_id, card_id, vehicle_id, driver_id, fill_date, odometer_km, litres, amount, station,
           notes, created_by, source, fill_at, receipt_no, product, driver_name, vehicle_text,
           named_driver_id, claim_line_id)
        values
          (u.company_id, u.card_id, u.vehicle_id, u.driver_id, u.fill_date, null, li.litres, li.amount, u.station,
           '[Split from ' || u.litres || ' L / RM ' || u.amount || ' typed as one fill-up, to match the claim receipts]',
           u.created_by, 'manual', null, null, u.product, u.driver_name, u.vehicle_text,
           u.named_driver_id, li.id);
      end if;
    end loop;
    v_done := v_done + 1;
  end loop;
  return v_done;
end $$;
revoke all on function public.machinery_pair_split(uuid, date) from public, anon, authenticated;

-- same as before; a claim row that pairs with nothing one-to-one now tries the split
create or replace function public.machinery_pair_line(p_line uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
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
  elsif l.card_id is not null then
    -- 3) a hand-typed fill-up that is this receipt plus the claimant's other receipts that day
    perform public.machinery_pair_split(l.card_id, l.fill_date);
  end if;
end $function$;
revoke all on function public.machinery_pair_line(uuid) from public, anon, authenticated;

-- same as before; a fill-up that pairs with nothing one-to-one now tries the split
create or replace function public.machinery_pair_usage(p_usage uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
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
    return v_line;
  end if;
  -- 3) this hand-typed fill-up is the total of several receipts of one claimant that day
  perform public.machinery_pair_split(u.card_id, u.fill_date);
  select claim_line_id into v_line from public.machinery_diesel_card_usage where id = p_usage;
  return v_line;
end $function$;
revoke all on function public.machinery_pair_usage(uuid) from public, anon, authenticated;

-- catch up: combined fill-ups already typed in whose receipts are already claimed
do $$
declare r record;
begin
  for r in
    select distinct u.card_id, u.fill_date
      from public.machinery_diesel_card_usage u
     where u.claim_line_id is null and u.source = 'manual' and u.external_ref is null
  loop
    perform public.machinery_pair_split(r.card_id, r.fill_date);
  end loop;
end $$;
