-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once. Run it BEFORE the app / mantap-login update.
-- =====================================================================
-- Worker CMMS access, split by who decides what:
--   CMMS 2 User Access   who may use Worker CMMS at all       section "worker": view
--   Worker CMMS setting  which system shows which module      machinery_worker_systems
--   The system itself    which module each person may use     Mantap User Setting (written here
--                        (systems marked user_setting)        by mantap-login: machinery_worker_rights)
-- OPP worker logins of Mantap (User ID + password) are unchanged: Mantap User Setting
-- decides everything for them (machinery_mantap_workers).
-- The mobile tick "Send requests from the mobile app" (work: add) leaves User Access:
-- everyone who had it, or "Add records" in Estate Fuel Record, gets Worker CMMS instead.

-- 1. A system whose own user setting decides each person's modules (Mantap: yes)
alter table public.machinery_worker_systems add column if not exists user_setting boolean not null default false;
update public.machinery_worker_systems set user_setting = true where key = 'mantap' and not user_setting;

-- 2. What a system's own user setting gives a person (one row per person and system)
create table if not exists public.machinery_worker_rights (
  user_id     uuid not null references auth.users (id) on delete cascade,
  system      text not null check (system ~ '^[a-z0-9_-]{1,30}$'),
  fuel        boolean not null default false,
  service     boolean not null default false,
  updated_at  timestamptz not null default now(),
  primary key (user_id, system)
);
alter table public.machinery_worker_rights enable row level security;
drop policy if exists machinery_worker_rights_own on public.machinery_worker_rights;
create policy machinery_worker_rights_own on public.machinery_worker_rights
  for select to authenticated using (user_id = auth.uid() or public.is_machinery_super_admin());
grant select on public.machinery_worker_rights to authenticated;

-- 3. User Access can save "worker" (Machinery Manage admins set it, as worker_setting)
create or replace function public.machinery_module_sections(p_module text)
 returns text[]
 language sql
 immutable
as $function$
  select case p_module
    when 'machinery' then array['work', 'machines', 'suppliers', 'records', 'worker_setting', 'worker']
    when 'fuel'      then array['claims', 'usage', 'cards', 'report', 'fuel_record', 'approve_for', 'topup', 'topup_approve_for', 'fuel_role', 'fuel_limit', 'fuel_off']
    else array[]::text[] end;
$function$;

-- 4. What the phone screens may show this person, for a company and the system they came from
create or replace function public.machinery_worker_access(p_company uuid, p_system text default 'cmms')
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  w_company uuid; w_perms jsonb; v_own boolean := false; v_fuel boolean; v_service boolean;
begin
  if auth.uid() is null then
    return jsonb_build_object('access', false);
  end if;
  if public.is_machinery_super_admin() then
    return jsonb_build_object('access', true, 'fuel', true, 'service', true, 'by', 'super');
  end if;
  -- An OPP worker login of Mantap: Mantap User Setting, as before
  select company_id, perms into w_company, w_perms from public.machinery_mantap_workers where user_id = auth.uid();
  if found then
    return jsonb_build_object('access', w_company = p_company,
      'fuel', coalesce((w_perms -> 'fuel_record') ? 'add', false),
      'service', coalesce((w_perms -> 'work') ? 'add', false), 'by', 'mantap');
  end if;
  -- CMMS 2 User Access: Worker CMMS in this company
  if not (public.machinery_in_company(p_company) and exists (
      select 1 from public.machinery_user_perms up
       where up.user_id = auth.uid() and up.company_id = p_company and (up.perms -> 'worker') ? 'view')) then
    return jsonb_build_object('access', false);
  end if;
  -- The system's own user setting decides the modules (no answer from it yet: none)
  select s.user_setting into v_own from public.machinery_worker_systems s where s.key = p_system;
  if coalesce(v_own, false) then
    select r.fuel, r.service into v_fuel, v_service from public.machinery_worker_rights r where r.user_id = auth.uid() and r.system = p_system;
    return jsonb_build_object('access', true, 'fuel', coalesce(v_fuel, false), 'service', coalesce(v_service, false), 'by', p_system);
  end if;
  return jsonb_build_object('access', true, 'fuel', true, 'service', true, 'by', 'system');
end $function$;
grant execute on function public.machinery_worker_access(uuid, text) to authenticated;

-- 5. Saving from the phone screens: Worker CMMS lets a person add a diesel record or send a request
--    (which modules they see is decided above; the web pages' own ticks are unchanged)
create or replace function public.machinery_can(p_company uuid, p_section text, p_action text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(public.is_machinery_super_admin()
      or (public.machinery_in_company(p_company, public.machinery_section_module(p_section))
          and (exists (select 1 from public.machinery_user_perms up
                        where up.company_id = p_company and up.user_id = auth.uid() and (up.perms -> p_section) ? p_action)
               or coalesce((public.machinery_icon_perms(p_company, auth.uid()) -> p_section) ? p_action, false)
               or (p_action = 'add' and p_section in ('work', 'fuel_record')
                   and exists (select 1 from public.machinery_user_perms up
                                where up.company_id = p_company and up.user_id = auth.uid() and (up.perms -> 'worker') ? 'view')))), false);
$function$;

-- 6. Move the mobile ticks: Worker CMMS for everyone who could use the phone screens before,
--    and "Send requests from the mobile app" (work: add) taken off (it was for the phone only)
update public.machinery_user_perms
   set perms = perms || '{"worker": ["view"]}'::jsonb
 where (coalesce(perms -> 'work', '[]'::jsonb) ? 'add' or coalesce(perms -> 'fuel_record', '[]'::jsonb) ? 'add')
   and not coalesce(perms -> 'worker', '[]'::jsonb) ? 'view';

update public.machinery_user_perms
   set perms = case when jsonb_array_length(coalesce((select jsonb_agg(x) from jsonb_array_elements_text(perms -> 'work') x where x <> 'add'), '[]'::jsonb)) = 0
                    then perms - 'work'
                    else jsonb_set(perms, '{work}', (select jsonb_agg(x) from jsonb_array_elements_text(perms -> 'work') x where x <> 'add')) end
 where coalesce(perms -> 'work', '[]'::jsonb) ? 'add';

notify pgrst, 'reload schema';

-- Check
select (select count(*) from public.machinery_user_perms where perms -> 'worker' ? 'view') as worker_cmms_users,
       (select count(*) from public.machinery_user_perms where perms -> 'work' ? 'add') as mobile_ticks_left;
