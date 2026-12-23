-- Worker CMMS → Machine Service & Maintenance: the requests still open at a location,
-- whoever sent them. "Your requests" only ever listed the signed-in person's own, so a
-- case reported by one worker was not seen by the others at the same estate.
-- Anyone Worker CMMS lets into the company may read these (machinery_worker_access):
-- a Mantap worker login of that company, or a portal user with Worker CMMS there.
-- p_location null: every location of the company.
create or replace function public.machinery_open_cases_here(p_company uuid, p_location uuid default null)
returns setof public.machinery_cases
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if auth.uid() is null or not coalesce((public.machinery_worker_access(p_company, 'cmms') ->> 'access')::boolean, false) then
    return;
  end if;
  return query
    select k.* from public.machinery_cases k
      join public.machinery_machines m on m.id = k.machine_id
     where k.wa_from = 'app:' || p_company::text
       and k.status = 'pending'
       and coalesce(k.case_type, 'repair_request') in ('repair_request', 'service_request')
       and m.company_id = p_company
       and (p_location is null or m.location_id = p_location)
     order by k.opened_at desc
     limit 200;
end $function$;

revoke all on function public.machinery_open_cases_here(uuid, uuid) from public;
grant execute on function public.machinery_open_cases_here(uuid, uuid) to authenticated;

select 'open cases at a location: installed' as check,
       to_regprocedure('public.machinery_open_cases_here(uuid,uuid)') is not null as ok;
