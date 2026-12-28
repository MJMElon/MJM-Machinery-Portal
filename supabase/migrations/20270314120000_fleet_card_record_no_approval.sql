-- Fuel Claims: a claim with fleet card fill-ups only (Setel receipts; nothing to pay back) is a
-- record, never an approval. Before, one that was edited after it was Recorded went to
-- "Pending for approval" again; now it goes straight back to Recorded.
-- A claim with a cash receipt or a card reload (money to pay back) still needs approval as before.
-- Run in Supabase (CMMS 2 project). Safe to run more than once.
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
  if v_fleet_only and (new.status = 'pending' or (tg_op = 'UPDATE' and new.status = 'approved' and old.status = 'pending')) then
    new.status := 'recorded';
  end if;
  return new;
end $$;

-- The ones waiting for an approval they do not need: Recorded now.
update public.machinery_diesel_claims c
   set status = 'pending'
 where c.status = 'pending'
   and exists (select 1 from public.machinery_diesel_claim_lines l where l.claim_id = c.id)
   and not exists (select 1 from public.machinery_diesel_claim_lines l
                    where l.claim_id = c.id and (l.payment = 'cash' or l.line_kind = 'reload'));

select count(*) as fleet_only_still_pending
  from public.machinery_diesel_claims c
 where c.status = 'pending'
   and exists (select 1 from public.machinery_diesel_claim_lines l where l.claim_id = c.id)
   and not exists (select 1 from public.machinery_diesel_claim_lines l
                    where l.claim_id = c.id and (l.payment = 'cash' or l.line_kind = 'reload'));
