-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20270308120000_machtrek_show_on_mantap.sql. Safe to run more than once.
-- =====================================================================
-- MachTrek → User setting: each person's locations (set in Mantap / Nursery, kept on the
-- worker login), so the list can be filtered by location and business.

drop function if exists public.machinery_machtrek_users(uuid);
create function public.machinery_machtrek_users(p_company uuid)
returns table (user_id uuid, full_name text, login text, role text, machine_ids uuid[], show_mantap boolean, locations text[])
language sql stable security definer set search_path to 'public' as $function$
  with given as (
    select w.user_id, coalesce(nullif(btrim(w.full_name), ''), w.user_code, 'Worker') as full_name, w.user_code as login,
           case when (w.perms -> 'machtrek' ->> 0) in ('operator', 'siteadmin') then w.perms -> 'machtrek' ->> 0 else '' end as role
      from public.machinery_mantap_workers w
     where w.company_id = p_company
    union all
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
  ), people as (
    select coalesce(g.user_id, d.user_id) as user_id,
           coalesce(g.full_name, n.full_name, 'Unknown') as full_name,
           coalesce(g.login, n.login, '') as login,
           coalesce(g.role, '') as role,
           coalesce(d.machine_ids, '{}') as machine_ids,
           -- the locations Mantap / Nursery gave the worker login (none for an office login)
           coalesce((select w.locations from public.machinery_mantap_workers w where w.user_id = coalesce(g.user_id, d.user_id) and w.company_id = p_company), '{}') as locations
      from given g
      full join drivers d on d.user_id = g.user_id
      left join names n on n.user_id = d.user_id
  )
  select p.user_id, p.full_name, p.login,
         case when s.show is false then '' when s.show and p.role = '' then 'operator' else p.role end,
         p.machine_ids,
         coalesce(s.show, p.role <> ''),
         p.locations
    from people p
    left join public.machinery_machtrek_show s on s.company_id = p_company and s.user_id = p.user_id
   where public.machinery_machtrek_can_manage(p_company)
   order by 2;
$function$;
revoke all on function public.machinery_machtrek_users(uuid) from public, anon;
grant execute on function public.machinery_machtrek_users(uuid) to authenticated;
