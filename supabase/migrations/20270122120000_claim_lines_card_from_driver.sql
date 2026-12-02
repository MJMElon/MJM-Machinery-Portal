-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20261205 (card on fleet card receipts), 20261212 / 20270102
-- (pairing with Fuel Records) and 20261213 (claim lock). Safe to run more
-- than once.
-- =====================================================================
-- Fleet card receipts saved before their driver was put on the card:
--   A fleet card receipt gets its card when it is saved (trigger zcard: the
--   card of its vehicle, or a card the claimant drives). When the driver is
--   only added to the card later (Fleet card drivers → Edit), the receipt
--   stays without a card. Then:
--     * the card balance still counts it (it looks the card up again), but
--     * Fuel Records (the usage grid) and the pairing with the fill-ups keyed
--       in / from the Fuel Station Portal only look at the card on the receipt,
--   so the fill-up is counted twice in the card balance (claim + Fuel
--   Records), its box stays orange instead of green, and the claim page cannot
--   show it as checked.
--
-- 1) When a card's drivers or vehicle change, receipts of those drivers /
--    that vehicle still without a card get it (and are paired).
-- 2) The receipts already like that get their card now.
-- 3) Fill-ups in Fuel Records still not paired: try again.
-- 4) machinery_claim_line_checks: the claim page shows, for each fleet card
--    receipt, whether it matches a fill-up in Fuel Records.
-- Approved / paid claims are locked (20261213): their receipts are only
-- changed here when run from the SQL editor, never from the app.
-- =====================================================================

-- 1) ------------------------------------------------------------------
create or replace function public.machinery_card_claim_lines_link_trg()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  update public.machinery_diesel_claim_lines l
     set card_id = new.id
    from public.machinery_diesel_claims c
   where c.id = l.claim_id
     and l.company_id = new.company_id
     and l.card_id is null
     and l.payment = 'fleet_card'
     and l.line_kind = 'fill'
     and c.status not in ('approved', 'paid') -- locked receipts stay as they are
     and public.machinery_card_for_line(l.company_id, l.vehicle_id, c.claimant_id) = new.id;
  return null;
end $$;
revoke all on function public.machinery_card_claim_lines_link_trg() from public, anon, authenticated;

drop trigger if exists machinery_diesel_cards_link_claim_lines on public.machinery_diesel_cards;
create trigger machinery_diesel_cards_link_claim_lines
  after insert or update of driver_ids, vehicle_id, status on public.machinery_diesel_cards
  for each row execute function public.machinery_card_claim_lines_link_trg();

-- 2) ------------------------------------------------------------------
-- The update fires the pairing trigger (machinery_diesel_claim_lines_pair),
-- which links each receipt to its fill-up in Fuel Records.
update public.machinery_diesel_claim_lines l
   set card_id = public.machinery_card_for_line(l.company_id, l.vehicle_id, c.claimant_id)
  from public.machinery_diesel_claims c
 where c.id = l.claim_id
   and l.card_id is null
   and l.payment = 'fleet_card'
   and l.line_kind = 'fill'
   and public.machinery_card_for_line(l.company_id, l.vehicle_id, c.claimant_id) is not null;

-- 3) ------------------------------------------------------------------
do $$ declare r record; begin
  for r in select id from public.machinery_diesel_card_usage where claim_line_id is null loop
    perform public.machinery_pair_usage(r.id);
  end loop;
end $$;

-- 4) ------------------------------------------------------------------
-- Claim page: for each fleet card fill-up receipt of a claim, the fill-up in
-- Fuel Records it was cross-checked with (none = not in Fuel Records yet).
-- For the claimant, and anyone who may view / approve / pay the company's claims.
create or replace function public.machinery_claim_line_checks(p_claim uuid)
returns table (line_id uuid, usage_id uuid, usage_amount numeric, usage_litres numeric, usage_source text)
language sql stable security definer
set search_path = public
as $$
  select l.id, u.id, u.amount, u.litres, u.source
    from public.machinery_diesel_claim_lines l
    join public.machinery_diesel_claims c on c.id = l.claim_id
    left join public.machinery_diesel_card_usage u on u.claim_line_id = l.id
   where l.claim_id = p_claim
     and l.payment = 'fleet_card' and l.line_kind = 'fill'
     and (c.claimant_id = auth.uid()
          or public.is_machinery_super_admin()
          or public.machinery_can(c.company_id, 'claims', 'view')
          or public.machinery_can(c.company_id, 'claims', 'approve')
          or public.machinery_can(c.company_id, 'claims', 'pay'));
$$;
revoke all on function public.machinery_claim_line_checks(uuid) from public, anon;
grant execute on function public.machinery_claim_line_checks(uuid) to authenticated;

notify pgrst, 'reload schema';

select 'done' as result;
