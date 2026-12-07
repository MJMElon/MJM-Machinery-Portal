-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- >>> NOT the MJM Intranet database (briqzyxfxsvulyizzbiu)            <<<
-- >>> NOT the Plantation Stock database (pxzvayptwpvuvlenmdwp)        <<<
-- Safe to run more than once.
-- =====================================================================
-- Maintenance Work Manage, second round:
--  * In house records (repair_done / service_done) are solved at once.
--  * A worker records the work done for a pending request: the record is a
--    repair_done / service_done case with request_id, and the request closes.
--  * Urgent repair requests (the worker's Urgent button). Late service
--    requests count as urgent in the portal by themselves.
--  * Updates from HQ to the worker on a case's timeline (kind 'update'),
--    shown in the worker app.
--  * Cost can be set on a case that is already solved.

alter table public.machinery_cases
  add column if not exists urgent     boolean not null default false,
  add column if not exists request_id uuid references public.machinery_cases (id) on delete set null;
create index if not exists machinery_cases_request_idx on public.machinery_cases (request_id);

alter table public.machinery_case_actions drop constraint if exists machinery_case_actions_kind_check;
alter table public.machinery_case_actions
  add constraint machinery_case_actions_kind_check check (kind in ('sent', 'note', 'closed', 'reopened', 'update'));

-- An update from HQ for the worker (e.g. "The mechanic comes on Monday").
create or replace function public.machinery_add_case_update(p_case uuid, p_body text)
returns public.machinery_case_actions
language plpgsql security definer
set search_path = public
as $$
declare
  a public.machinery_case_actions;
begin
  if not coalesce(public.machinery_case_can(p_case, 'edit'), false) then
    raise exception 'You do not have edit access for this company.' using errcode = '42501';
  end if;
  if nullif(trim(coalesce(p_body, '')), '') is null then
    raise exception 'The update is empty.' using errcode = '22023';
  end if;
  insert into public.machinery_case_actions (case_id, kind, body, created_by, created_by_email)
  values (p_case, 'update', trim(p_body), auth.uid(), (select email from auth.users where id = auth.uid()))
  returning * into a;
  return a;
end $$;
revoke all on function public.machinery_add_case_update(uuid, text) from public, anon;
grant execute on function public.machinery_add_case_update(uuid, text) to authenticated;

-- The cost of a case, also once it is solved (in house records are solved at once).
create or replace function public.machinery_set_case_cost(p_id uuid, p_cost numeric)
returns public.machinery_cases
language plpgsql security definer
set search_path = public
as $$
declare c public.machinery_cases;
begin
  if not (coalesce(public.machinery_case_can(p_id, 'solve'), false) or coalesce(public.machinery_case_can(p_id, 'edit'), false)) then
    raise exception 'You do not have access to change the cost for this company.' using errcode = '42501';
  end if;
  if p_cost is not null and p_cost < 0 then
    raise exception 'The cost cannot be negative.' using errcode = '22023';
  end if;
  update public.machinery_cases set cost = p_cost where id = p_id returning * into c;
  if c.id is null then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  return c;
end $$;
revoke all on function public.machinery_set_case_cost(uuid, numeric) from public, anon;
grant execute on function public.machinery_set_case_cost(uuid, numeric) to authenticated;

-- The office marks a case urgent (or not).
create or replace function public.machinery_set_case_urgent(p_id uuid, p_urgent boolean)
returns public.machinery_cases
language plpgsql security definer
set search_path = public
as $$
declare c public.machinery_cases;
begin
  if not coalesce(public.machinery_case_can(p_id, 'edit'), false) then
    raise exception 'You do not have edit access for this company.' using errcode = '42501';
  end if;
  update public.machinery_cases set urgent = coalesce(p_urgent, false) where id = p_id returning * into c;
  if c.id is null then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  return c;
end $$;
revoke all on function public.machinery_set_case_urgent(uuid, boolean) from public, anon;
grant execute on function public.machinery_set_case_urgent(uuid, boolean) to authenticated;

-- A worker sends a case from the app (now: urgent, request_id, in house solved at once).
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
    values (v_request, 'closed', 'Done · recorded by ' || coalesce(me_name, me_email, 'worker') || ' as case #' || c.case_no,
            auth.uid(), me_email);
  end if;
  -- The service is done: it becomes the machine's last service now, so the
  -- next service window starts from this reading.
  if p_type = 'service_done' then
    update public.machinery_machines
       set last_service_smu = v_smu, last_service_date = v_today
     where id = m.id and (last_service_smu is null or last_service_smu < v_smu);
  end if;
  return c;
end $$;
revoke all on function public.machinery_submit_case(uuid, text, jsonb) from public, anon;
grant execute on function public.machinery_submit_case(uuid, text, jsonb) to authenticated;
