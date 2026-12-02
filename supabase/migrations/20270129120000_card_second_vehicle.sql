-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20261128 and 20270123. Safe to run more than once.
-- =====================================================================
-- One fleet card for two (or more) vehicles: the fuel station can put a
-- second vehicle's KPDN subsidy on the same card (the quota is then the two
-- together, e.g. 1,200 + 1,200 = 2,400 L, as keyed in Subsidy / month).
--   machinery_diesel_cards.extra_vehicle_ids: the other vehicles on the card
--   (Fleet card details → Edit → "Also for vehicle").
--   A fleet card receipt for one of those vehicles goes to this card (and is
--   matched with its fill-ups), the same as for the card's main vehicle.
-- =====================================================================

alter table public.machinery_diesel_cards
  add column if not exists extra_vehicle_ids uuid[] not null default '{}';

create or replace function public.machinery_card_for_line(p_company uuid, p_vehicle uuid, p_claimant uuid)
returns uuid
language sql stable security definer
set search_path = public
as $$
  select cd.id
    from public.machinery_diesel_cards cd
   where cd.company_id = p_company
     and ((p_vehicle is not null and (cd.vehicle_id = p_vehicle or p_vehicle = any (coalesce(cd.extra_vehicle_ids, '{}'))))
          or (p_claimant is not null and p_claimant = any (cd.driver_ids)))
   order by (p_vehicle is not null and (cd.vehicle_id = p_vehicle or p_vehicle = any (coalesce(cd.extra_vehicle_ids, '{}')))) desc,
            (cd.status = 'active') desc,
            (cd.status not in ('cancelled', 'application')) desc,
            cd.created_at desc
   limit 1;
$$;
revoke all on function public.machinery_card_for_line(uuid, uuid, uuid) from public, anon, authenticated;

-- receipts without a card get it when a vehicle is added to a card too
drop trigger if exists machinery_diesel_cards_link_claim_lines on public.machinery_diesel_cards;
create trigger machinery_diesel_cards_link_claim_lines
  after insert or update of driver_ids, vehicle_id, extra_vehicle_ids, status on public.machinery_diesel_cards
  for each row execute function public.machinery_card_claim_lines_link_trg();

notify pgrst, 'reload schema';

select exists (select 1 from information_schema.columns where table_schema = 'public'
                 and table_name = 'machinery_diesel_cards' and column_name = 'extra_vehicle_ids') as second_vehicle_ok;
