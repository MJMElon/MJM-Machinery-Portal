-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- The pairing part of 20270102 on its own (that migration was not run on
-- the live database; its reminder function is left out here because
-- 20270107 has a newer one). Fill-ups typed by hand in Fuel Records are
-- paired with the driver's claim receipt like the Fuel Station Portal's own
-- rows (same card, a day either side, RM within 0.10 or the same receipt
-- no.), so each fill-up is counted once (on the claim) and its box in Fuel
-- Records turns green.
-- =====================================================================

create or replace function public.machinery_pair_usage(p_usage uuid)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare u record; v_line uuid;
begin
  select * into u from public.machinery_diesel_card_usage where id = p_usage;
  if not found or u.claim_line_id is not null then return u.claim_line_id; end if;
  select l.id into v_line
    from public.machinery_diesel_claim_lines l
    join public.machinery_diesel_claims c on c.id = l.claim_id
   where l.card_id = u.card_id and l.payment = 'fleet_card' and l.line_kind = 'fill'
     and c.status <> 'rejected'
     and l.fill_date between u.fill_date - 1 and u.fill_date + 1
     and (abs(l.amount - u.amount) <= 0.10
          or (u.receipt_no is not null and l.receipt_no is not null
              and regexp_replace(lower(l.receipt_no), '[^a-z0-9]', '', 'g') = regexp_replace(lower(u.receipt_no), '[^a-z0-9]', '', 'g')))
     and not exists (select 1 from public.machinery_diesel_card_usage x where x.claim_line_id = l.id)
   order by (l.fill_date = u.fill_date) desc, abs(l.amount - u.amount), abs(coalesce(l.litres, 0) - coalesce(u.litres, 0)), l.created_at
   limit 1;
  if v_line is not null then
    update public.machinery_diesel_card_usage set claim_line_id = v_line where id = p_usage and claim_line_id is null;
  end if;
  return v_line;
end $$;
revoke all on function public.machinery_pair_usage(uuid) from public, anon, authenticated;

create or replace function public.machinery_pair_line(p_line uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare l record; v_usage uuid;
begin
  select ln.*, c.status as claim_status into l
    from public.machinery_diesel_claim_lines ln join public.machinery_diesel_claims c on c.id = ln.claim_id
   where ln.id = p_line;
  if not found or l.card_id is null or l.payment <> 'fleet_card' or l.line_kind <> 'fill' or l.claim_status = 'rejected' then return; end if;
  if exists (select 1 from public.machinery_diesel_card_usage x where x.claim_line_id = p_line) then return; end if;
  select u.id into v_usage
    from public.machinery_diesel_card_usage u
   where u.card_id = l.card_id and u.claim_line_id is null
     and u.fill_date between l.fill_date - 1 and l.fill_date + 1
     and (abs(l.amount - u.amount) <= 0.10
          or (u.receipt_no is not null and l.receipt_no is not null
              and regexp_replace(lower(l.receipt_no), '[^a-z0-9]', '', 'g') = regexp_replace(lower(u.receipt_no), '[^a-z0-9]', '', 'g')))
   order by (u.fill_date = l.fill_date) desc, abs(l.amount - u.amount), abs(coalesce(l.litres, 0) - coalesce(u.litres, 0)), u.fill_at nulls last
   limit 1;
  if v_usage is not null then
    update public.machinery_diesel_card_usage set claim_line_id = p_line where id = v_usage and claim_line_id is null;
  end if;
end $$;
revoke all on function public.machinery_pair_line(uuid) from public, anon, authenticated;

-- a fill-up arrives (station portal or typed by hand), or a hand-typed one is changed → look for its claim receipt
create or replace function public.machinery_card_usage_pair_trg()
returns trigger language plpgsql security definer set search_path = public
as $$ begin
  perform public.machinery_pair_usage(new.id);
  return null;
end $$;
drop trigger if exists machinery_diesel_card_usage_pair on public.machinery_diesel_card_usage;
create trigger machinery_diesel_card_usage_pair after insert on public.machinery_diesel_card_usage
  for each row when (new.claim_line_id is null)
  execute function public.machinery_card_usage_pair_trg();
drop trigger if exists machinery_diesel_card_usage_repair on public.machinery_diesel_card_usage;
create trigger machinery_diesel_card_usage_repair after update of amount, fill_date, receipt_no on public.machinery_diesel_card_usage
  for each row when (new.claim_line_id is null)
  execute function public.machinery_card_usage_pair_trg();

-- Fill-ups not paired yet (typed by hand or from the portal): pair them now
do $$ declare r record; begin
  for r in select id from public.machinery_diesel_card_usage where claim_line_id is null loop
    perform public.machinery_pair_usage(r.id);
  end loop;
end $$;

notify pgrst, 'reload schema';

select 'done' as result;
