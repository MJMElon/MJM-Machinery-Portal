-- Fuel Manage → Reports → Fleet Card Vehicle: saved driver combinations.
-- A person ticks fleet card drivers and saves them as a combination with a name of their own
-- (e.g. "HQ report"); each combination is a tab of the report. Each person keeps their own.
-- drivers: user ids, or 'name:THE NAME' for a fleet card driver without a user account.

create table if not exists public.machinery_fuel_report_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  drivers text[] not null default '{}',
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists machinery_fuel_report_sets_user on public.machinery_fuel_report_sets (user_id, sort);

alter table public.machinery_fuel_report_sets enable row level security;

drop policy if exists machinery_fuel_report_sets_own on public.machinery_fuel_report_sets;
create policy machinery_fuel_report_sets_own on public.machinery_fuel_report_sets
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.machinery_fuel_report_sets to authenticated;

-- check: true
select to_regclass('public.machinery_fuel_report_sets') is not null as fuel_report_sets_ready;
