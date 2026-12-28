-- MachTrek → User setting: super admins are in the list too. They may use MachTrek in every
-- company without being ticked for it in User Access, so they were missing from the list
-- (and could not be given machines or shown on the apps).
-- Run in Supabase (CMMS 2 project) after 20270311120000_machtrek_show_on_apps.sql. Safe to run more than once.
drop function if exists public.machinery_machtrek_users(uuid);
create function public.machinery_machtrek_users(p_company uuid)
returns table (user_id uuid, full_name text, login text, role text, machine_ids uuid[], show_mantap boolean, locations text[], source text, show_nursery boolean)
language sql stable security definer set search_path to 'public' as $function$
  with workers as (
    select w.user_id, coalesce(nullif(btrim(w.full_name), ''), w.user_code, 'Worker') as full_name, w.user_code as login,
           case when (w.perms -> 'machtrek' ->> 0) in ('operator', 'siteadmin') then w.perms -> 'machtrek' ->> 0 else '' end as role,
           coalesce(w.locations, '{}') as locations, 'mantap'::text as source
      from public.machinery_mantap_workers w
     where w.company_id = p_company
  ), by_system as (
    select a.user_id, coalesce(nullif(btrim(a.full_name), ''), a.email) as full_name, a.email as login,
           case when bool_or(r.machtrek = 'siteadmin') then 'siteadmin' else 'operator' end as role,
           '{}'::text[] as locations, min(r.system) as source
      from public.machinery_worker_rights r
      join public.machinery_portal_admins a on a.user_id = r.user_id
     where r.machtrek in ('operator', 'siteadmin')
       and not exists (select 1 from public.machinery_mantap_workers w where w.user_id = r.user_id)
       and exists (select 1 from public.machinery_user_perms up
                    where up.user_id = r.user_id and up.company_id = p_company and (up.perms -> 'worker') ? 'view')
     group by a.user_id, a.full_name, a.email
  ), office as (
    select a.user_id, coalesce(nullif(btrim(a.full_name), ''), a.email) as full_name, a.email as login,
           ''::text as role, '{}'::text[] as locations, 'intranet'::text as source
      from public.machinery_user_perms up
      join public.machinery_portal_admins a on a.user_id = up.user_id
     where up.company_id = p_company and (up.perms -> 'machtrek') ? 'view'
       and not exists (select 1 from public.machinery_mantap_workers w where w.user_id = up.user_id)
    union
    -- super admins use MachTrek in every company without being ticked for it
    select a.user_id, coalesce(nullif(btrim(a.full_name), ''), a.email), a.email, ''::text, '{}'::text[], 'intranet'::text
      from public.machinery_portal_admins a
     where a.is_super_admin and a.user_id is not null
       and not exists (select 1 from public.machinery_mantap_workers w where w.user_id = a.user_id)
  ), people as (
    select * from workers
    union all
    select * from office
    union all
    select * from by_system s where not exists (select 1 from office o where o.user_id = s.user_id)
  ), drivers as (
    select d.uid as user_id, array_agg(m.id order by m.name) as machine_ids
      from public.machinery_machines m, unnest(m.driver_ids) as d(uid)
     where m.company_id = p_company
     group by d.uid
  )
  select p.user_id, p.full_name, coalesce(p.login, ''),
         case when coalesce(s.show, s.show_nursery) is null then p.role
              when coalesce(s.show, false) or coalesce(s.show_nursery, false) then coalesce(nullif(p.role, ''), 'operator')
              when s.show is false and s.show_nursery is false then '' else p.role end,
         coalesce(d.machine_ids, '{}'),
         coalesce(s.show, p.role <> ''),
         p.locations,
         p.source,
         coalesce(s.show_nursery, p.role <> '')
    from people p
    left join drivers d on d.user_id = p.user_id
    left join public.machinery_machtrek_show s on s.company_id = p_company and s.user_id = p.user_id
   where public.machinery_machtrek_can_manage(p_company)
   order by 2;
$function$;
revoke all on function public.machinery_machtrek_users(uuid) from public, anon;
grant execute on function public.machinery_machtrek_users(uuid) to authenticated;

notify pgrst, 'reload schema';
