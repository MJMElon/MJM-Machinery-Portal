-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- Fleet Card Manage: an ESTIMATED MONTHLY USAGE (litres) beside each driver
-- under a fleet card, summed up under the card, to plan which driver goes on
-- which card (against the card's monthly subsidy quota).
--
-- The estimate belongs to the driver in the company, not to the card: when a
-- driver is dragged to another card the estimate goes with them.
--   driver_key = the user's id, or 'named:<id>' for a name-only driver
-- Read: whoever sees the fleet cards. Change: whoever may change them.
-- It is a planning figure only: no report, limit or claim uses it.

create table if not exists public.machinery_fuel_estimates (
  company_id uuid not null references public.machinery_companies (id) on delete cascade,
  driver_key text not null check (char_length(driver_key) between 1 and 80),
  litres     numeric(10, 2) not null check (litres >= 0 and litres < 1000000),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (company_id, driver_key)
);

alter table public.machinery_fuel_estimates enable row level security;
revoke all on public.machinery_fuel_estimates from public, anon;
grant select, insert, update, delete on public.machinery_fuel_estimates to authenticated;

drop policy if exists "fuel_estimates_read" on public.machinery_fuel_estimates;
create policy "fuel_estimates_read" on public.machinery_fuel_estimates
  for select to authenticated
  using (public.machinery_can(company_id, 'cards', 'view') or public.machinery_can(company_id, 'report', 'view'));

drop policy if exists "fuel_estimates_write" on public.machinery_fuel_estimates;
create policy "fuel_estimates_write" on public.machinery_fuel_estimates
  for all to authenticated
  using (public.machinery_can(company_id, 'cards', 'edit') or public.machinery_can(company_id, 'cards', 'add'))
  with check (public.machinery_can(company_id, 'cards', 'edit') or public.machinery_can(company_id, 'cards', 'add'));

notify pgrst, 'reload schema';

select count(*) as estimates_saved from public.machinery_fuel_estimates;
