-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- Worker CMMS setting: Worker CMMS (the phone screens) lives in CMMS 2, and
-- other systems (Mantap, Nursery, …) only link to it, as
--   …/MJM-Machinery-Portal/worker/?from=<key>#/app
-- One row per system: which modules it may open (fuel / service / breakdown),
-- the name on the bar, and where "Home" goes. Set by super admins in
-- CMMS 2 → Worker CMMS setting. What a person may DO is still their own
-- CMMS 2 User Access; this only chooses what each system shows.

create table if not exists public.machinery_worker_systems (
  key         text primary key check (key ~ '^[a-z0-9_-]{1,30}$'),
  name        text not null check (char_length(name) between 1 and 60),
  title       text not null default '' check (char_length(title) <= 20),
  home_url    text not null default '' check (char_length(home_url) <= 300),
  modules     text[] not null default '{}' check (modules <@ array['fuel', 'service', 'breakdown']),
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid() references auth.users (id) on delete set null
);

alter table public.machinery_worker_systems enable row level security;

drop policy if exists machinery_worker_systems_read on public.machinery_worker_systems;
create policy machinery_worker_systems_read on public.machinery_worker_systems
  for select to authenticated using (true);

drop policy if exists machinery_worker_systems_write on public.machinery_worker_systems;
create policy machinery_worker_systems_write on public.machinery_worker_systems
  for all to authenticated
  using (public.is_machinery_super_admin())
  with check (public.is_machinery_super_admin());

grant select, insert, update, delete on public.machinery_worker_systems to authenticated;

insert into public.machinery_worker_systems (key, name, title, home_url, modules, sort_order) values
  ('cmms',    'CMMS 2',  'CMMS',    '',                                    array['fuel', 'service', 'breakdown'], 1),
  ('mantap',  'Mantap',  'MANTAP',  'https://mantap.opispro.com/#/m/home', array['fuel', 'service', 'breakdown'], 2),
  ('nursery', 'Nursery', 'NURSERY', '',                                    array['fuel', 'service'],              3)
on conflict (key) do nothing;
