-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20270310120000_machtrek_users_by_source.sql. Safe to run more than once.
-- =====================================================================
-- MachTrek → User setting → "Show on": one tick for the Mantap app and one for the Nursery app.
--   show          Mantap app (and any other system that is not Nursery)
--   show_nursery  Nursery app
-- Each: true = shown, false = hidden, null = never set (the system's own user setting decides).

alter table public.machinery_machtrek_show alter column show drop not null;
alter table public.machinery_machtrek_show add column if not exists show_nursery boolean;

create or replace function public.machinery_worker_access(p_company uuid, p_system text default 'cmms')
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare
  j jsonb := public.machinery_worker_access_base(p_company, p_system);
  v_show boolean;
begin
  if coalesce((j ->> 'access')::boolean, false) and coalesce(j ->> 'by', '') not in ('super', 'system') then
    select case when p_system = 'nursery' then s.show_nursery else s.show end into v_show
      from public.machinery_machtrek_show s where s.company_id = p_company and s.user_id = auth.uid();
    if v_show is false then
      j := j || jsonb_build_object('machtrek', '');
    elsif v_show and coalesce(j ->> 'machtrek', '') = '' then
      j := j || jsonb_build_object('machtrek', 'operator');
    end if;
  end if;
  return j;
end $function$;
revoke all on function public.machinery_worker_access(uuid, text) from public, anon;
grant execute on function public.machinery_worker_access(uuid, text) to authenticated;

-- p_system: 'mantap' | 'nursery'
create or replace function public.machinery_machtrek_set_show_on(p_company uuid, p_user uuid, p_system text, p_show boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.machinery_machtrek_can_manage(p_company) then
    raise exception 'You do not have access to MachTrek user setting in this company.' using errcode = '42501';
  end if;
  if p_system not in ('mantap', 'nursery') then
    raise exception 'Unknown app %', p_system using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'Person not found.';
  end if;
  insert into public.machinery_machtrek_show (company_id, user_id, show, show_nursery)
  values (p_company, p_user, case when p_system = 'mantap' then coalesce(p_show, false) end, case when p_system = 'nursery' then coalesce(p_show, false) end)
  on conflict (company_id, user_id) do update
    set show = case when p_system = 'mantap' then coalesce(p_show, false) else public.machinery_machtrek_show.show end,
        show_nursery = case when p_system = 'nursery' then coalesce(p_show, false) else public.machinery_machtrek_show.show_nursery end,
        updated_at = now(), updated_by = auth.uid();
end $function$;
revoke all on function public.machinery_machtrek_set_show_on(uuid, uuid, text, boolean) from public, anon;
grant execute on function public.machinery_machtrek_set_show_on(uuid, uuid, text, boolean) to authenticated;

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
