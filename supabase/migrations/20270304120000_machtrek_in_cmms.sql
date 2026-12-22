-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (CMMS 2, shared with MachTrek) <<<
-- Needs all earlier migrations. Safe to run more than once.
-- Run it BEFORE the app / mantap-login update. The old MachTrek app is not
-- touched by it and keeps working.
-- =====================================================================
-- MachTrek moves into CMMS 2:
--   Office (HQ admin)   CMMS 2 → MachTrek (records, payroll, claim forms, dashboard)
--                       CMMS 2 → Piece Rate (the rates MachTrek pays by)
--                       who: CMMS 2 User Access → MachTrek / Piece Rate
--   Phone               Worker CMMS → MachTrek (operator / site admin screens)
--                       which system shows it: Worker CMMS System setting (module "machtrek")
--                       who, and as what: the system's own user setting
--                       (Mantap: MANTAP User Setting → MachTrek: Operator / Site admin)
-- MachTrek has no login of its own any more: the operator is the person signed
-- in, and their machines are the ones they are the driver of in Machinery Profile.
-- MachTrek's own tables (workrecords_*) are unchanged.

-- 1. Worker CMMS System setting: "machtrek" is a module a system may open
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.machinery_worker_systems'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%breakdown%'
  loop
    execute format('alter table public.machinery_worker_systems drop constraint %I', c);
  end loop;
end $$;
alter table public.machinery_worker_systems
  add constraint machinery_worker_systems_modules_check
  check (modules <@ array['fuel', 'service', 'breakdown', 'machtrek']);
-- CMMS 2's own link (the Worker CMMS icon) shows it, so the office can look at the phone screens.
-- Mantap and the other systems: tick MachTrek for them in System setting when ready.
update public.machinery_worker_systems
   set modules = modules || array['machtrek'], updated_at = now()
 where key = 'cmms' and not ('machtrek' = any (modules));

-- 2. What a system's own user setting gives a person: MachTrek as operator or site admin
alter table public.machinery_worker_rights
  add column if not exists machtrek text not null default '';
do $$ begin
  alter table public.machinery_worker_rights
    add constraint machinery_worker_rights_machtrek_check check (machtrek in ('', 'operator', 'siteadmin'));
exception when duplicate_object then null; end $$;

-- 3. What the phone screens may show: + "machtrek"
--      'operator' / 'siteadmin'   given by the system's own user setting
--      'both'                     may look at both (super admins; the office, opened from CMMS 2 itself)
--      ''                         not given (also: no answer kept yet. Pay is involved, so it is not open by default)
create or replace function public.machinery_worker_access(p_company uuid, p_system text default 'cmms')
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare
  w_company uuid; w_perms jsonb; v_own boolean := false; v_fuel boolean; v_service boolean; v_trek text;
begin
  if auth.uid() is null then
    return jsonb_build_object('access', false);
  end if;
  if public.is_machinery_super_admin() then
    return jsonb_build_object('access', true, 'fuel', true, 'service', true, 'machtrek', 'both', 'by', 'super');
  end if;
  -- An OPP worker login of Mantap: Mantap User Setting decides everything
  select company_id, perms into w_company, w_perms from public.machinery_mantap_workers where user_id = auth.uid();
  if found then
    v_trek := coalesce(w_perms -> 'machtrek' ->> 0, '');
    return jsonb_build_object('access', w_company = p_company,
      'fuel', coalesce((w_perms -> 'fuel_record') ? 'add', false),
      'service', coalesce((w_perms -> 'work') ? 'add', false),
      'machtrek', case when v_trek in ('operator', 'siteadmin') then v_trek else '' end, 'by', 'mantap');
  end if;
  if not (public.machinery_in_company(p_company) and exists (
      select 1 from public.machinery_user_perms up
       where up.user_id = auth.uid() and up.company_id = p_company and (up.perms -> 'worker') ? 'view')) then
    return jsonb_build_object('access', false);
  end if;
  select s.user_setting into v_own from public.machinery_worker_systems s where s.key = p_system;
  if coalesce(v_own, false) then
    select r.fuel, r.service, r.machtrek into v_fuel, v_service, v_trek from public.machinery_worker_rights r where r.user_id = auth.uid() and r.system = p_system;
    if not found then
      return jsonb_build_object('access', true, 'fuel', true, 'service', true, 'machtrek', '', 'by', p_system || ':unasked');
    end if;
    return jsonb_build_object('access', true, 'fuel', coalesce(v_fuel, false), 'service', coalesce(v_service, false), 'machtrek', coalesce(v_trek, ''), 'by', p_system);
  end if;
  -- Opened from CMMS 2 itself (or a system with no user setting of its own): the office looks at
  -- both screens if it has MachTrek in User Access, else the operator screens.
  return jsonb_build_object('access', true, 'fuel', true, 'service', true,
    'machtrek', case when exists (select 1 from public.machinery_user_perms up
                                   where up.user_id = auth.uid() and up.company_id = p_company and (up.perms -> 'machtrek') ? 'view')
                     then 'both' else 'operator' end,
    'by', 'system');
end $function$;
grant execute on function public.machinery_worker_access(uuid, text) to authenticated;

-- 4. User Access can save "machtrek" and "piece_rate" (set by Machinery Manage admins)
create or replace function public.machinery_module_sections(p_module text)
 returns text[]
 language sql
 immutable
as $function$
  select case p_module
    when 'machinery' then array['work', 'machines', 'suppliers', 'records', 'worker_setting', 'worker', 'machtrek', 'piece_rate']
    when 'fuel'      then array['claims', 'usage', 'cards', 'report', 'fuel_record', 'approve_for', 'topup', 'topup_approve_for', 'fuel_role', 'fuel_limit', 'fuel_off']
    else array[]::text[] end;
$function$;

create or replace function public.machinery_section_module(p_section text)
 returns text
 language sql
 immutable
as $function$
  select case
    when p_section in ('work', 'machines', 'suppliers', 'records', 'worker_setting', 'machtrek', 'piece_rate') then 'cmms'
    when p_section in ('claims', 'usage', 'cards', 'report', 'fuel_record', 'topup') then 'fuel'
    else null end;
$function$;

-- 5. The people MachTrek meets in a company, with their names: Mantap worker logins of the
--    company (so one can be set as a machine's driver in Machinery Profile), and whoever is
--    already the driver of one of its machines.
create or replace function public.machinery_machtrek_people(p_company uuid)
returns table (user_id uuid, full_name text, email text, is_mantap_worker boolean)
language sql stable security definer set search_path to 'public' as $function$
  select w.user_id, coalesce(nullif(btrim(w.full_name), ''), w.user_code, 'Worker'), w.user_code, true
    from public.machinery_mantap_workers w
   where w.company_id = p_company and public.machinery_in_company(p_company)
  union
  select a.user_id, coalesce(nullif(btrim(a.full_name), ''), a.email), a.email, false
    from public.machinery_portal_admins a
   where public.machinery_in_company(p_company)
     and not exists (select 1 from public.machinery_mantap_workers w where w.user_id = a.user_id)
     and exists (select 1 from public.machinery_machines m
                  where m.company_id = p_company and (a.user_id = any (m.driver_ids) or a.user_id = m.driver_id));
$function$;
revoke all on function public.machinery_machtrek_people(uuid) from public, anon;
grant execute on function public.machinery_machtrek_people(uuid) to authenticated;

-- 6. MachTrek → User setting (office): the people given MachTrek, and the machines each one drives.
--    Who is listed:
--      * given MachTrek by a system's own user setting (Mantap: MANTAP User Setting → MachTrek).
--        They appear after they have opened that system once (that is when the answer is kept here).
--      * anyone who is already the driver of a machine of this company (role '').
--    The machines are Machinery Profile's own driver list (machinery_machines.driver_ids), so
--    a change here shows there too, and the other way round.
create or replace function public.machinery_machtrek_can_manage(p_company uuid)
returns boolean language sql stable security definer set search_path to 'public' as $function$
  select coalesce(public.is_machinery_super_admin()
      or (public.is_machinery_portal_admin() and public.machinery_in_company(p_company)
          and exists (select 1 from public.machinery_user_perms up
                       where up.user_id = auth.uid() and up.company_id = p_company and (up.perms -> 'machtrek') ? 'view')), false);
$function$;
revoke all on function public.machinery_machtrek_can_manage(uuid) from public, anon;
grant execute on function public.machinery_machtrek_can_manage(uuid) to authenticated;

create or replace function public.machinery_machtrek_users(p_company uuid)
returns table (user_id uuid, full_name text, login text, role text, machine_ids uuid[])
language sql stable security definer set search_path to 'public' as $function$
  with given as (
    -- Mantap worker logins of this company with MachTrek switched on
    select w.user_id, coalesce(nullif(btrim(w.full_name), ''), w.user_code, 'Worker') as full_name, w.user_code as login,
           w.perms -> 'machtrek' ->> 0 as role
      from public.machinery_mantap_workers w
     where w.company_id = p_company and (w.perms -> 'machtrek' ->> 0) in ('operator', 'siteadmin')
    union all
    -- People with their own CMMS 2 login, given MachTrek by a system's user setting, who have Worker CMMS in this company
    select a.user_id, coalesce(nullif(btrim(a.full_name), ''), a.email), a.email,
           case when bool_or(r.machtrek = 'siteadmin') then 'siteadmin' else 'operator' end
      from public.machinery_worker_rights r
      join public.machinery_portal_admins a on a.user_id = r.user_id
     where r.machtrek in ('operator', 'siteadmin')
       and not exists (select 1 from public.machinery_mantap_workers w where w.user_id = r.user_id)
       and exists (select 1 from public.machinery_user_perms up
                    where up.user_id = r.user_id and up.company_id = p_company and (up.perms -> 'worker') ? 'view')
     group by a.user_id, a.full_name, a.email
  ), drivers as (
    select d.uid as user_id, array_agg(m.id order by m.name) as machine_ids
      from public.machinery_machines m, unnest(m.driver_ids) as d(uid)
     where m.company_id = p_company
     group by d.uid
  ), names as (
    select w.user_id, coalesce(nullif(btrim(w.full_name), ''), w.user_code, 'Worker') as full_name, w.user_code as login from public.machinery_mantap_workers w
    union all
    select a.user_id, coalesce(nullif(btrim(a.full_name), ''), a.email), a.email from public.machinery_portal_admins a
     where not exists (select 1 from public.machinery_mantap_workers w where w.user_id = a.user_id)
  )
  select coalesce(g.user_id, d.user_id),
         coalesce(g.full_name, n.full_name, 'Unknown'),
         coalesce(g.login, n.login, ''),
         coalesce(g.role, ''),
         coalesce(d.machine_ids, '{}')
    from given g
    full join drivers d on d.user_id = g.user_id
    left join names n on n.user_id = d.user_id
   where public.machinery_machtrek_can_manage(p_company)
   order by 2;
$function$;
revoke all on function public.machinery_machtrek_users(uuid) from public, anon;
grant execute on function public.machinery_machtrek_users(uuid) to authenticated;

-- Set the machines (of this company) a person drives: added as a driver of the ones listed,
-- taken off the others. Other drivers of a machine are kept.
create or replace function public.machinery_machtrek_set_machines(p_company uuid, p_user uuid, p_machines uuid[])
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.machinery_machtrek_can_manage(p_company) then
    raise exception 'You do not have access to MachTrek user setting in this company.' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'Person not found.';
  end if;
  update public.machinery_machines m
     set driver_ids = array_remove(m.driver_ids, p_user), updated_at = now()
   where m.company_id = p_company and p_user = any (m.driver_ids) and not (m.id = any (coalesce(p_machines, '{}')));
  update public.machinery_machines m
     set driver_ids = m.driver_ids || p_user, updated_at = now()
   where m.company_id = p_company and m.id = any (coalesce(p_machines, '{}')) and not (p_user = any (m.driver_ids));
end $function$;
revoke all on function public.machinery_machtrek_set_machines(uuid, uuid, uuid[]) from public, anon;
grant execute on function public.machinery_machtrek_set_machines(uuid, uuid, uuid[]) to authenticated;

notify pgrst, 'reload schema';

-- Check
select (select modules from public.machinery_worker_systems where key = 'cmms') as cmms_modules,
       (select count(*) from information_schema.columns where table_name = 'machinery_worker_rights' and column_name = 'machtrek') as rights_column,
       public.machinery_module_sections('machinery') as machinery_sections;
