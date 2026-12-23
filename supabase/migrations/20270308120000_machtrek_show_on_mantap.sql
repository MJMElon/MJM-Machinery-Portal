-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20270304120000_machtrek_in_cmms.sql. Safe to run more than once.
-- =====================================================================
-- MachTrek → User setting: "Show on Mantap app" per person, set by the office.
--   ticked      the person sees MachTrek on the phone (as operator, unless their system's own
--               user setting already makes them site admin)
--   unticked    the person does not see it
--   never set   as before: the system's own user setting decides (Mantap User Setting)
-- Kept in its own table, because mantap-login writes the Mantap rights again at every login.

create table if not exists public.machinery_machtrek_show (
  company_id uuid not null references public.machinery_companies (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  show       boolean not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (company_id, user_id)
);
alter table public.machinery_machtrek_show enable row level security;
-- read and written through the functions below only
revoke all on public.machinery_machtrek_show from anon, authenticated;

-- What the phone screens may show, as before …
do $$ begin
  if not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'machinery_worker_access_base') then
    alter function public.machinery_worker_access(uuid, text) rename to machinery_worker_access_base;
  end if;
end $$;
revoke all on function public.machinery_worker_access_base(uuid, text) from public, anon, authenticated;

-- … then the office's "Show on Mantap app" on top. Not for super admins ('super') or the
-- office looking at the phone screens from CMMS 2 itself ('system').
create or replace function public.machinery_worker_access(p_company uuid, p_system text default 'cmms')
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare
  j jsonb := public.machinery_worker_access_base(p_company, p_system);
  v_show boolean;
begin
  if coalesce((j ->> 'access')::boolean, false) and coalesce(j ->> 'by', '') not in ('super', 'system') then
    select s.show into v_show from public.machinery_machtrek_show s where s.company_id = p_company and s.user_id = auth.uid();
    if found then
      if not v_show then
        j := j || jsonb_build_object('machtrek', '');
      elsif coalesce(j ->> 'machtrek', '') = '' then
        j := j || jsonb_build_object('machtrek', 'operator');
      end if;
    end if;
  end if;
  return j;
end $function$;
revoke all on function public.machinery_worker_access(uuid, text) from public, anon;
grant execute on function public.machinery_worker_access(uuid, text) to authenticated;

create or replace function public.machinery_machtrek_set_show(p_company uuid, p_user uuid, p_show boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.machinery_machtrek_can_manage(p_company) then
    raise exception 'You do not have access to MachTrek user setting in this company.' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'Person not found.';
  end if;
  insert into public.machinery_machtrek_show (company_id, user_id, show)
  values (p_company, p_user, coalesce(p_show, false))
  on conflict (company_id, user_id) do update set show = excluded.show, updated_at = now(), updated_by = auth.uid();
end $function$;
revoke all on function public.machinery_machtrek_set_show(uuid, uuid, boolean) from public, anon;
grant execute on function public.machinery_machtrek_set_show(uuid, uuid, boolean) to authenticated;

-- The list: now every Mantap worker login of the company (not only those already given
-- MachTrek), and whether each one sees MachTrek on the phone (show_mantap).
drop function if exists public.machinery_machtrek_users(uuid);
create function public.machinery_machtrek_users(p_company uuid)
returns table (user_id uuid, full_name text, login text, role text, machine_ids uuid[], show_mantap boolean)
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
           coalesce(d.machine_ids, '{}') as machine_ids
      from given g
      full join drivers d on d.user_id = g.user_id
      left join names n on n.user_id = d.user_id
  )
  select p.user_id, p.full_name, p.login,
         case when s.show is false then '' when s.show and p.role = '' then 'operator' else p.role end,
         p.machine_ids,
         coalesce(s.show, p.role <> '')
    from people p
    left join public.machinery_machtrek_show s on s.company_id = p_company and s.user_id = p.user_id
   where public.machinery_machtrek_can_manage(p_company)
   order by 2;
$function$;
revoke all on function public.machinery_machtrek_users(uuid) from public, anon;
grant execute on function public.machinery_machtrek_users(uuid) to authenticated;
