-- Worker CMMS → Service & repair history: the cases closed at a location, whoever sent or
-- recorded them. History only listed the signed-in person's own, so a request sent by one
-- worker disappeared for the others at the same estate the day the office closed it.
-- Same rule as machinery_open_cases_here: only cases this person may handle
-- (machinery_worker_may_handle: the worker's own locations). Reads only.
-- p_location null: every location of the person.
create or replace function public.machinery_closed_cases_here(p_company uuid, p_location uuid default null)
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
       and k.status = 'solved'
       and m.company_id = p_company
       and (p_location is null or m.location_id = p_location)
       and public.machinery_worker_may_handle(k.id)
     order by coalesce(k.solved_at, k.opened_at) desc
     limit 500;
end $function$;

revoke all on function public.machinery_closed_cases_here(uuid, uuid) from public, anon;
grant execute on function public.machinery_closed_cases_here(uuid, uuid) to authenticated;
notify pgrst, 'reload schema';

select 'closed cases at a location: installed' as check,
       to_regprocedure('public.machinery_closed_cases_here(uuid,uuid)') is not null as ok;
