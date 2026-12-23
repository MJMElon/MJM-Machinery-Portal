-- Worker CMMS: a worker may close (record the work done on) a request somebody ELSE sent,
-- as long as the machine is at one of the worker's own locations. A manager often closes
-- the cases his people opened.
--   * A Mantap worker login: the machine's location must be one of the locations ticked for
--     that worker in MANTAP (machinery_mantap_workers.locations, by name or short name).
--     A machine with no location, or a worker with no locations listed, counts as the company.
--   * A portal / Intranet person with Worker CMMS for the company: any location of it.
-- The person's own request: always, as before.

-- May the signed-in person handle (open, record done) this case?
create or replace function public.machinery_worker_may_handle(p_case uuid)
returns boolean
language plpgsql stable security definer set search_path to 'public' as $function$
declare
  k public.machinery_cases;
  v_company uuid;
  v_locs text[];
  l record;
begin
  if auth.uid() is null then return false; end if;
  select * into k from public.machinery_cases where id = p_case;
  if k.id is null then return false; end if;
  if k.created_by = auth.uid() then return true; end if;
  if k.wa_from not like 'app:%' then return false; end if;
  v_company := nullif(substr(k.wa_from, 5), '')::uuid;
  if not coalesce((public.machinery_worker_access(v_company, 'cmms') ->> 'access')::boolean, false) then
    return false;
  end if;
  select w.locations into v_locs from public.machinery_mantap_workers w where w.user_id = auth.uid();
  if not found then return true; end if; -- a portal person: the whole company
  select cl.name, cl.short_name into l
    from public.machinery_machines m
    join public.machinery_company_locations cl on cl.id = m.location_id
   where m.id = k.machine_id;
  if not found or coalesce(array_length(v_locs, 1), 0) = 0 then return true; end if;
  return exists (
    select 1 from unnest(v_locs) x
     where lower(btrim(x)) in (lower(btrim(coalesce(l.name, ''))), lower(btrim(coalesce(l.short_name, ''))))
  );
end $function$;
revoke all on function public.machinery_worker_may_handle(uuid) from public;
grant execute on function public.machinery_worker_may_handle(uuid) to authenticated;

-- The requests still open at a location: only the ones this person may handle.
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
       and public.machinery_worker_may_handle(k.id)
     order by k.opened_at desc
     limit 200;
end $function$;

-- One case, for the request page (own, or one this person may handle).
create or replace function public.machinery_case_here(p_id uuid)
returns setof public.machinery_cases
language sql stable security definer set search_path to 'public' as $function$
  select k.* from public.machinery_cases k where k.id = p_id and public.machinery_worker_may_handle(k.id);
$function$;
revoke all on function public.machinery_case_here(uuid) from public;
grant execute on function public.machinery_case_here(uuid) to authenticated;

-- Its updates from HQ, for the same page.
create or replace function public.machinery_case_updates_here(p_id uuid)
returns table (id uuid, kind text, body text, supplier_name text, delivery text, created_at timestamptz)
language sql stable security definer set search_path to 'public' as $function$
  select a.id, a.kind::text, a.body::text, a.supplier_name::text, a.delivery::text, a.created_at
    from public.machinery_case_actions a
   where a.case_id = p_id and a.kind in ('update', 'sent', 'closed', 'reopened')
     and public.machinery_worker_may_handle(p_id)
   order by a.created_at;
$function$;
revoke all on function public.machinery_case_updates_here(uuid) from public;
grant execute on function public.machinery_case_updates_here(uuid) to authenticated;

-- Recording the work done on a request somebody else sent: only at the worker's own
-- location (machinery_worker_may_handle). Otherwise this function is as it was.
create or replace function public.machinery_submit_case(p_company uuid, p_type text, p_data jsonb)
returns public.machinery_cases
language plpgsql security definer set search_path to 'public' as $function$
declare
  c public.machinery_cases;
  m public.machinery_machines;
  me_name text;
  v_smu numeric := nullif(p_data ->> 'smu', '')::numeric;
  v_due numeric;
  v_window numeric;
  v_supplier uuid;
  v_stopped boolean := coalesce((p_data ->> 'machine_stopped')::boolean, false);
  v_from date := nullif(p_data ->> 'stopped_from', '')::date;
  v_fixed date := nullif(p_data ->> 'fixed_on', '')::date;
  v_urgent boolean := coalesce((p_data ->> 'urgent')::boolean, false);
  v_request uuid := nullif(p_data ->> 'request_id', '')::uuid;
  v_done boolean := p_type in ('repair_done', 'service_done');
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  me_email text := (select email from auth.users where id = auth.uid());
  r public.machinery_cases;
begin
  if not public.machinery_can(p_company, 'work', 'add') then
    raise exception 'You may not send requests for this company. Ask your admin for "Send requests from the mobile app".'
      using errcode = '42501';
  end if;
  if p_type not in ('repair_request', 'repair_done', 'service_request', 'service_done') then
    raise exception 'Unknown request type' using errcode = '22023';
  end if;
  select * into m from public.machinery_machines where id = (p_data ->> 'machine_id')::uuid and company_id = p_company;
  if m.id is null then
    raise exception 'Choose a machine of this company.' using errcode = '22023';
  end if;
  if v_smu is not null and v_smu < 0 then
    raise exception 'The meter reading cannot be negative.' using errcode = '22023';
  end if;
  if v_request is not null then
    if not v_done then
      raise exception 'Only a service or repair done can close a request.' using errcode = '22023';
    end if;
    select * into r from public.machinery_cases
     where id = v_request and wa_from = 'app:' || p_company::text
       and case_type in ('repair_request', 'service_request') and status = 'pending';
    if r.id is null then
      raise exception 'This request is already closed or was not found.' using errcode = '22023';
    end if;
    if r.machine_id is distinct from m.id then
      raise exception 'Choose the machine of the request (%).', r.machine_name using errcode = '22023';
    end if;
    if r.created_by is distinct from auth.uid() and not public.machinery_worker_may_handle(r.id) then
      raise exception 'This request is at a location that is not yours, so you cannot close it.' using errcode = '42501';
    end if;
  end if;
  select coalesce(nullif(trim(a.full_name), ''), a.email) into me_name
    from public.machinery_portal_admins a where a.user_id = auth.uid();

  if p_type = 'service_request' then
    if v_smu is null then
      raise exception 'Enter the meter reading.' using errcode = '22023';
    end if;
    if m.service_interval is not null and m.last_service_smu is not null then
      v_due := m.last_service_smu + m.service_interval;
      v_window := case when m.service_unit ilike '%hour%' then 50 else 500 end;
      if v_smu < v_due - v_window then
        raise exception 'Too early for the service: it can be requested from %.', (v_due - v_window)
          using errcode = '22023';
      end if;
    end if;
    select s.id into v_supplier from public.machinery_suppliers s
     where s.company_id = p_company and m.id = any (s.machine_ids) order by s.name limit 1;
  end if;
  if p_type = 'service_done' then
    if v_smu is null then
      raise exception 'Enter the meter reading.' using errcode = '22023';
    end if;
    if m.service_interval is not null and m.last_service_smu is not null then
      v_due := m.last_service_smu + m.service_interval;
    end if;
  end if;
  if p_type = 'repair_request' and v_stopped and v_from is null then
    v_from := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  end if;
  if v_fixed is not null and v_from is not null and v_fixed < v_from then
    raise exception '"Fixed on" cannot be before "From".' using errcode = '22023';
  end if;

  insert into public.machinery_cases (
    wa_from, sender_name, machine_id, machine_name, problem, status, case_type, source, created_by,
    category, machine_stopped, stopped_from, fixed_on, smu, action_done, parts, attachments,
    service_interval, service_due, preferred_date, supplier_id,
    urgent, request_id, solved_at, solved_by, solved_by_email)
  values (
    'app:' || p_company::text, me_name, m.id, m.name, nullif(trim(coalesce(p_data ->> 'problem', '')), ''),
    case when v_done then 'solved' else 'pending' end,
    p_type, 'app', auth.uid(),
    nullif(trim(coalesce(p_data ->> 'category', '')), ''),
    case when p_type = 'repair_request' then v_stopped when p_type = 'repair_done' then v_from is not null end,
    v_from, v_fixed, v_smu,
    nullif(trim(coalesce(p_data ->> 'action_done', '')), ''),
    coalesce(p_data -> 'parts', '[]'::jsonb), coalesce(p_data -> 'attachments', '[]'::jsonb),
    case when p_type in ('service_request', 'service_done') then m.service_interval end, v_due,
    nullif(p_data ->> 'preferred_date', '')::date, v_supplier,
    p_type = 'repair_request' and v_urgent, v_request,
    case when v_done then now() end, case when v_done then auth.uid() end, case when v_done then me_email end)
  returning * into c;
  if v_request is not null then
    update public.machinery_cases
       set status = 'solved', solved_at = now(), solved_by = auth.uid(), solved_by_email = me_email, pinned_at = null,
           fixed_on = case when machine_stopped and fixed_on is null then v_today else fixed_on end
     where id = v_request;
    insert into public.machinery_case_actions (case_id, kind, body, created_by, created_by_email)
    values (v_request, 'closed', 'Done · recorded by ' || coalesce(me_name, me_email, 'worker'),
            auth.uid(), me_email);
  end if;
  return c;
end $function$;

select 'close others at own location: installed' as check,
       to_regprocedure('public.machinery_worker_may_handle(uuid)') is not null
       and to_regprocedure('public.machinery_case_here(uuid)') is not null
       and to_regprocedure('public.machinery_case_updates_here(uuid)') is not null
       and position('machinery_worker_may_handle' in pg_get_functiondef('public.machinery_submit_case(uuid,text,jsonb)'::regprocedure)) > 0 as ok;
