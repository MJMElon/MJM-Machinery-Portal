-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- >>> NOT the MJM Intranet database (briqzyxfxsvulyizzbiu)            <<<
-- Safe to run more than once.
-- =====================================================================
-- Diesel tanks (Fuel Manage → System setting). A company's tanks, each with
-- the locations it gives diesel to: one location may have two tanks (Suai),
-- one tank may serve several locations (Ulu Niah Estate and its nurseries).
-- A diesel usage record says which tank the diesel came out of.

create table if not exists public.machinery_diesel_tanks (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.machinery_companies (id) on delete cascade,
  name          text not null check (length(btrim(name)) > 0),
  capacity_l    numeric(10, 2) check (capacity_l is null or capacity_l > 0),
  location_ids  uuid[] not null default '{}',
  notes         text,
  is_active     boolean not null default true,
  sort_order    integer not null default 0,
  created_by    uuid default auth.uid() references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists machinery_diesel_tanks_name
  on public.machinery_diesel_tanks (company_id, lower(btrim(name)));

alter table public.machinery_diesel_tanks enable row level security;
revoke all on public.machinery_diesel_tanks from anon, authenticated;
grant select, insert, update, delete on public.machinery_diesel_tanks to authenticated;

-- Read: everyone who records or reads diesel usage of the company (the worker app picks the tank).
drop policy if exists "diesel_tanks_read" on public.machinery_diesel_tanks;
create policy "diesel_tanks_read" on public.machinery_diesel_tanks for select to authenticated
  using (public.machinery_can(company_id, 'fuel_record', 'view')
         or public.machinery_can(company_id, 'fuel_record', 'add')
         or public.machinery_can(company_id, 'usage', 'view')
         or public.machinery_can(company_id, 'report', 'view')
         or public.machinery_module_admin(company_id, 'fuel'));
-- Write: Fuel Manage admins (and super admins).
drop policy if exists "diesel_tanks_write" on public.machinery_diesel_tanks;
create policy "diesel_tanks_write" on public.machinery_diesel_tanks for all to authenticated
  using (public.machinery_module_admin(company_id, 'fuel'))
  with check (public.machinery_module_admin(company_id, 'fuel'));

create or replace function public.machinery_diesel_tanks_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists machinery_diesel_tanks_touch on public.machinery_diesel_tanks;
create trigger machinery_diesel_tanks_touch before update on public.machinery_diesel_tanks
  for each row execute function public.machinery_diesel_tanks_touch();

-- The tank a diesel usage record was issued from (none on older records).
alter table public.machinery_fuel_records
  add column if not exists tank_id uuid references public.machinery_diesel_tanks (id) on delete set null;
create index if not exists machinery_fuel_records_tank on public.machinery_fuel_records (tank_id);

notify pgrst, 'reload schema';

-- Check: the table, its two policies and the new column
select 'table' as what, count(*)::text as n from information_schema.tables where table_schema = 'public' and table_name = 'machinery_diesel_tanks'
union all
select 'policies', count(*)::text from pg_policies where tablename = 'machinery_diesel_tanks'
union all
select 'fuel_records.tank_id', count(*)::text from information_schema.columns
 where table_schema = 'public' and table_name = 'machinery_fuel_records' and column_name = 'tank_id';
