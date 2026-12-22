-- Machinery Manage → Master setting → Insurance company: the insurance companies (name, contact
-- person, phone, e-mail, address) the machines are insured with. Each insurance renewal
-- (Machinery Renewal) can name one, so the next renewal knows who to contact.
-- One list for all companies. Anyone signed in may read it; people who may add / edit machines
-- (Machinery Profile) of any company, super admins and Machinery Manage admins may add and
-- change; only super admins and Machinery Manage admins may delete.
-- Run in Supabase (CMMS 2 project) → SQL Editor. Safe to run more than once.

create table if not exists public.machinery_insurers (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (length(btrim(name)) between 1 and 120),
  contact_person  text check (char_length(contact_person) <= 120),
  phone           text check (char_length(phone) <= 60),
  email           text check (char_length(email) <= 160),
  address         text check (char_length(address) <= 500),
  notes           text check (char_length(notes) <= 500),
  created_by      uuid default auth.uid() references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists machinery_insurers_name_idx on public.machinery_insurers (lower(btrim(name)));

-- May the caller add / change insurance companies?
create or replace function public.machinery_insurer_editor()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.machinery_benchmark_admin() or exists (
    select 1 from public.machinery_companies c
     where public.machinery_can(c.id, 'machines', 'edit') or public.machinery_can(c.id, 'machines', 'add'));
$$;
revoke all on function public.machinery_insurer_editor() from public, anon;
grant execute on function public.machinery_insurer_editor() to authenticated;

alter table public.machinery_insurers enable row level security;
revoke all on public.machinery_insurers from public, anon, authenticated;
grant select, insert, update, delete on public.machinery_insurers to authenticated;
drop policy if exists "insurers_read" on public.machinery_insurers;
create policy "insurers_read" on public.machinery_insurers for select to authenticated using (true);
drop policy if exists "insurers_insert" on public.machinery_insurers;
create policy "insurers_insert" on public.machinery_insurers for insert to authenticated
  with check (public.machinery_insurer_editor());
drop policy if exists "insurers_update" on public.machinery_insurers;
create policy "insurers_update" on public.machinery_insurers for update to authenticated
  using (public.machinery_insurer_editor()) with check (public.machinery_insurer_editor());
drop policy if exists "insurers_delete" on public.machinery_insurers;
create policy "insurers_delete" on public.machinery_insurers for delete to authenticated
  using (public.machinery_benchmark_admin());

-- The insurance company of a renewal (insurance renewals only; kept when the company is removed: null)
alter table public.machinery_renewals
  add column if not exists insurer_id uuid references public.machinery_insurers (id) on delete set null;

notify pgrst, 'reload schema';

select 'DONE - Insurance companies are ready (Machinery Manage → Master setting, Machinery Renewal)' as result;
