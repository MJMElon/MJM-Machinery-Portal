-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- "That value is already used." when saving a NEW fuel claim (or a new fleet
-- card top-up request).
--
-- The next claim number of a company was worked out from the claims the
-- person saving can SEE. A claimant sees only their own claims, so their
-- next number could be one another person already has in that company, and
-- the claim was refused (claim numbers are unique per company). It showed
-- as soon as two ordinary users claimed in the same company; super admins
-- and reviewers see every claim, so it never happened to them.
--
-- Now the number is worked out from ALL claims of the company (the function
-- runs with the database's own rights), one at a time per company so two
-- people saving at the same moment cannot get the same number. Top-up
-- request numbers had the same fault and get the same fix.
-- =====================================================================

create or replace function public.machinery_diesel_claim_no()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.claim_no is null then
    perform pg_advisory_xact_lock(hashtext('claim_no_' || new.company_id::text));
    select coalesce(max(claim_no), 0) + 1 into new.claim_no
      from public.machinery_diesel_claims where company_id = new.company_id;
  end if;
  return new;
end $$;
revoke all on function public.machinery_diesel_claim_no() from public, anon, authenticated;

create or replace function public.machinery_topup_request_no()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.request_no is null then
    perform pg_advisory_xact_lock(hashtext('topup_no_' || new.company_id::text));
    select coalesce(max(request_no), 0) + 1 into new.request_no
      from public.machinery_fleet_topup_requests where company_id = new.company_id;
  end if;
  return new;
end $$;
revoke all on function public.machinery_topup_request_no() from public, anon, authenticated;

notify pgrst, 'reload schema';

-- Check: the next claim number of each company
select c.name as company, coalesce(max(cl.claim_no), 0) + 1 as next_claim_no, count(cl.id) as claims
  from public.machinery_companies c
  left join public.machinery_diesel_claims cl on cl.company_id = c.id
 where c.diesel_enabled
 group by c.name order by c.name;
