-- Case numbers run 1, 2, 3 … with no jumps
--
-- The worker's record of the work done for a request (service / repair done
-- with request_id) is the same case as the request: it shows the request's
-- number and no longer takes a number of its own. So the requests and other
-- cases number 1, 2, 3 … (a new case = highest number still there + 1).
-- If its request is deleted, the record gets the next number.
-- The cases there today are numbered again 1, 2, 3 … in the order they were opened.

alter table public.machinery_cases alter column case_no drop identity if exists;
alter table public.machinery_cases alter column case_no drop not null;

create or replace function public.machinery_cases_next_no()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.request_id is not null then
    new.case_no := null;            -- shown as its request's number
  elsif tg_op = 'INSERT' or new.case_no is null then
    -- one new number at a time, so two cases never get the same one
    perform pg_advisory_xact_lock(hashtext('machinery_cases_case_no'));
    select coalesce(max(case_no), 0) + 1 into new.case_no from public.machinery_cases;
  end if;
  return new;
end $$;

drop trigger if exists machinery_cases_next_no on public.machinery_cases;
create trigger machinery_cases_next_no
  before insert or update of request_id on public.machinery_cases
  for each row execute function public.machinery_cases_next_no();

-- Today's cases: records of a request lose their own number, the rest run 1, 2, 3 …
alter table public.machinery_cases disable trigger machinery_cases_next_no;
update public.machinery_cases set case_no = null where request_id is not null;
update public.machinery_cases set case_no = -case_no where case_no is not null;
update public.machinery_cases c
   set case_no = n.no
  from (select id, row_number() over (order by opened_at, case_no desc) as no
          from public.machinery_cases where case_no is not null) n
 where c.id = n.id;
alter table public.machinery_cases enable trigger machinery_cases_next_no;

-- The closing note on the request no longer names the record's own number.
create or replace function public.machinery_submit_case(p_company uuid, p_type text, p_data jsonb)
returns public.machinery_cases
language plpgsql security definer
set search_path = public
as $$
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
  -- Recording the work done for a pending request: same company, same machine.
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
  end if;
  select coalesce(nullif(trim(a.full_name), ''), a.email) into me_name
    from public.machinery_portal_admins a where a.user_id = auth.uid();

  if p_type = 'service_request' then
    if v_smu is null then
      raise exception 'Enter the meter reading.' using errcode = '22023';
    end if;
    -- Due reading and window: 50 hours or 500 km either side.
    if m.service_interval is not null and m.last_service_smu is not null then
      v_due := m.last_service_smu + m.service_interval;
      v_window := case when m.service_unit ilike '%hour%' then 50 else 500 end;
      if v_smu < v_due - v_window then
        raise exception 'Too early for the service: it can be requested from %.', (v_due - v_window)
          using errcode = '22023';
      end if;
    end if;
    -- The workshop that handles this machine, if one is set in the Supplier list.
    select s.id into v_supplier from public.machinery_suppliers s
     where s.company_id = p_company and m.id = any (s.machine_ids) order by s.name limit 1;
  end if;
  -- In house service: already done by our own people. Early or late is
  -- accepted; the due reading is kept on the case so the office sees the gap.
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
  -- The request is done: close it and log it on its timeline.
  if v_request is not null then
    update public.machinery_cases
       set status = 'solved', solved_at = now(), solved_by = auth.uid(), solved_by_email = me_email, pinned_at = null,
           fixed_on = case when machine_stopped and fixed_on is null then v_today else fixed_on end
     where id = v_request;
    insert into public.machinery_case_actions (case_id, kind, body, created_by, created_by_email)
    values (v_request, 'closed', 'Done · recorded by ' || coalesce(me_name, me_email, 'worker'),
            auth.uid(), me_email);
  end if;
  -- The machine's last service follows by itself (trigger machinery_cases_last_service).
  return c;
end $$;
revoke all on function public.machinery_submit_case(uuid, text, jsonb) from public, anon;
grant execute on function public.machinery_submit_case(uuid, text, jsonb) to authenticated;
