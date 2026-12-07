-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (CMMS 2)                 <<<
-- >>> NOT Plantation Operation, NOT MJM Intranet                     <<<
-- Needs all earlier migrations. Safe to run more than once.
-- =====================================================================
-- Mantap worker logins (User ID + password, made in MANTAP User Setting)
-- can use Machinery on the phone:
--   * Daily status update   -> see the machines of their company
--   * Diesel record         -> fuel_record: add
--   * Maintenance request   -> work: add
-- The switches are set in MANTAP User Setting. The mantap-login Edge
-- Function checks the worker with Plantation Operation and writes the row
-- below each time the worker opens Mantap, so a switch turned off there
-- is taken back here at the worker's next visit.
--
-- A worker is kept to ONE company and only the rights above. A worker is
-- never a "portal user" for the rules that let any portal user read wider
-- data (is_machinery_portal_admin() is false for them).
-- =====================================================================

create table if not exists public.machinery_mantap_workers (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  port_worker_id bigint not null unique,           -- port_users.id in Plantation Operation
  user_code      text,                             -- the Mantap User ID, e.g. SMP1
  full_name      text,
  company_id     uuid references public.machinery_companies (id) on delete cascade,
  locations      text[] not null default '{}',
  perms          jsonb not null default '{}'::jsonb, -- {"work": ["add"], "fuel_record": ["add"]}
  daily_status   boolean not null default false,
  updated_at     timestamptz not null default now()
);
alter table public.machinery_mantap_workers enable row level security;
revoke all on public.machinery_mantap_workers from anon, authenticated;
grant select on public.machinery_mantap_workers to authenticated;
drop policy if exists "mantap_workers_read" on public.machinery_mantap_workers;
create policy "mantap_workers_read" on public.machinery_mantap_workers for select to authenticated
  using (user_id = auth.uid() or public.is_machinery_super_admin());

-- Is the signed-in login a Mantap worker?
create or replace function public.machinery_is_mantap_worker()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.machinery_mantap_workers where user_id = auth.uid());
$$;
revoke all on function public.machinery_is_mantap_worker() from public, anon;
grant execute on function public.machinery_is_mantap_worker() to authenticated;

-- Portal user = has a portal row and is NOT a Mantap worker
create or replace function public.is_machinery_portal_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.machinery_portal_admins where user_id = auth.uid())
     and not exists (select 1 from public.machinery_mantap_workers where user_id = auth.uid());
$$;
revoke all on function public.is_machinery_portal_admin() from public, anon;
grant execute on function public.is_machinery_portal_admin() to authenticated;

-- Company access (from 20261209) + a Mantap worker's own company
create or replace function public.machinery_in_company(p_company uuid, p_module text default null)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.is_machinery_super_admin()
      or exists (select 1 from public.machinery_mantap_workers w where w.user_id = auth.uid() and w.company_id = p_company)
      or (not public.machinery_is_mantap_worker() and case
           when p_module is null then
             exists (select 1 from public.machinery_user_companies uc where uc.user_id = auth.uid() and uc.company_id = p_company)
             or (public.is_machinery_portal_admin()
                 and not (public.machinery_scope_on('cmms') and public.machinery_scope_on('fuel')))
           when not public.machinery_scope_on(p_module) then true
           else exists (select 1 from public.machinery_user_companies uc
                         where uc.user_id = auth.uid() and uc.company_id = p_company and uc.module = p_module)
         end);
$$;
revoke all on function public.machinery_in_company(uuid, text) from public, anon;
grant execute on function public.machinery_in_company(uuid, text) to authenticated;

-- Rights from Icons (from 20270111) + a Mantap worker's rights in their company
create or replace function public.machinery_icon_perms(p_company uuid, p_user uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (select case when a.intranet_fuel and c.diesel_enabled
                  and not exists (select 1 from public.machinery_user_perms up
                                   where up.company_id = p_company and up.user_id = p_user
                                     and jsonb_typeof(up.perms -> 'fuel_off') = 'array'
                                     and (up.perms -> 'fuel_off') ? 'claims')
                 then '{"claims": ["view", "add", "edit", "delete"]}'::jsonb else '{}'::jsonb end
       from public.machinery_portal_admins a, public.machinery_companies c
      where a.user_id = p_user and c.id = p_company
        and not exists (select 1 from public.machinery_mantap_workers w where w.user_id = p_user)),
    '{}'::jsonb)
  || coalesce((select w.perms from public.machinery_mantap_workers w where w.user_id = p_user and w.company_id = p_company), '{}'::jsonb);
$$;
revoke all on function public.machinery_icon_perms(uuid, uuid) from public, anon;
grant execute on function public.machinery_icon_perms(uuid, uuid) to authenticated;

-- A right that is not there is a plain NO (was NULL: "if not machinery_can(...)" then let it through)
create or replace function public.machinery_can(p_company uuid, p_section text, p_action text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(public.is_machinery_super_admin()
      or (public.machinery_in_company(p_company, public.machinery_section_module(p_section))
          and (exists (select 1 from public.machinery_user_perms up
                        where up.company_id = p_company and up.user_id = auth.uid() and (up.perms -> p_section) ? p_action)
               or coalesce((public.machinery_icon_perms(p_company, auth.uid()) -> p_section) ? p_action, false))), false);
$$;
revoke all on function public.machinery_can(uuid, text, text) from public, anon;
grant execute on function public.machinery_can(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';

select 'DONE - Mantap worker logins can use Machinery (set the switches in MANTAP User Setting)' as result;
