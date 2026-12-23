-- Machinery Manage → Master Setting: the presets kept as one value each, and the kinds of
-- machine an insurance company is mainly for.
--   case_statuses      [{ name, when }]  the case status presets. `when` ties a preset to the
--                      status CMMS 2 works out by itself: 'new' (just requested), 'handling'
--                      (a workshop is on it), 'complete'; '' = a preset with no automatic rule yet.
--   renewal_due_days   { insurance, road_tax, puspakom }  days before expiry at which a machine
--                      moves into "Pending renewal".
-- One set for all companies. Anyone signed in may read; super admins and Machinery Manage
-- admins may change. Run in Supabase (CMMS 2 project). Safe to run more than once.
create table if not exists public.machinery_master_settings (
  key        text primary key check (key in ('case_statuses', 'renewal_due_days')),
  value      jsonb not null,
  updated_by uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.machinery_master_settings enable row level security;
revoke all on public.machinery_master_settings from public, anon, authenticated;
grant select, insert, update on public.machinery_master_settings to authenticated;
drop policy if exists "master_settings_read" on public.machinery_master_settings;
create policy "master_settings_read" on public.machinery_master_settings for select to authenticated using (true);
drop policy if exists "master_settings_insert" on public.machinery_master_settings;
create policy "master_settings_insert" on public.machinery_master_settings for insert to authenticated
  with check (public.machinery_benchmark_admin());
drop policy if exists "master_settings_update" on public.machinery_master_settings;
create policy "master_settings_update" on public.machinery_master_settings for update to authenticated
  using (public.machinery_benchmark_admin()) with check (public.machinery_benchmark_admin());

insert into public.machinery_master_settings (key, value) values
  ('case_statuses', '[{"name":"Pending handling","when":"new"},{"name":"Handling","when":"handling"},{"name":"Complete","when":"complete"}]'),
  ('renewal_due_days', '{"insurance":30,"road_tax":30,"puspakom":30}')
on conflict (key) do nothing;

-- The kinds of machine an insurance company is mainly for (none ticked = any)
alter table public.machinery_insurers
  add column if not exists machine_types text[] not null default '{}';

notify pgrst, 'reload schema';
select (select count(*) from public.machinery_master_settings) as settings,
       (select count(*) from information_schema.columns where table_name = 'machinery_insurers' and column_name = 'machine_types') as insurer_types;
