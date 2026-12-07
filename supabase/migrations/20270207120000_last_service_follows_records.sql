-- Machinery Profile "Last service" follows the service records
--
-- The machine's last service (reading + date) is now worked out from its records
-- instead of only ever moving forward: the newest of
--   * the value typed in the Machinery Profile (kept as base_service_*), and
--   * each service record: a service done (in house, or the worker's record of a
--     request), or a service request closed by the office without a record.
-- Delete the newest record (or reopen it) and it goes back to the one before,
-- down to the value typed in the profile. Typing a value in the profile is the
-- newest step, so it wins until a later service is recorded.

alter table public.machinery_machines
  add column if not exists base_service_smu  numeric(12, 1),
  add column if not exists base_service_date date,
  add column if not exists base_set_at       timestamptz;

-- Today's values become the typed-in base (no service record exists yet). They
-- count as older than any record.
update public.machinery_machines
   set base_service_smu = last_service_smu, base_service_date = last_service_date, base_set_at = '-infinity'
 where base_set_at is null;

-- Work out one machine's last service from its base and its records.
create or replace function public.machinery_recompute_last_service(p_machine uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_smu numeric;
  v_date date;
begin
  if p_machine is null then
    return;
  end if;
  select x.smu, x.d into v_smu, v_date from (
    select m.base_service_smu as smu, m.base_service_date as d, coalesce(m.base_set_at, '-infinity') as at
      from public.machinery_machines m
     where m.id = p_machine and m.base_service_smu is not null
    union all
    select c.smu, (c.opened_at at time zone 'Asia/Kuala_Lumpur')::date, c.opened_at
      from public.machinery_cases c
     where c.machine_id = p_machine and c.case_type = 'service_done' and c.smu is not null
    union all
    select c.smu, (coalesce(c.solved_at, c.opened_at) at time zone 'Asia/Kuala_Lumpur')::date, coalesce(c.solved_at, c.opened_at)
      from public.machinery_cases c
     where c.machine_id = p_machine and c.case_type = 'service_request' and c.status = 'solved' and c.smu is not null
       and not exists (select 1 from public.machinery_cases d where d.request_id = c.id and d.case_type = 'service_done')
  ) x
  order by x.at desc
  limit 1;
  perform set_config('machinery.svc_recompute', '1', true);
  update public.machinery_machines
     set last_service_smu = v_smu, last_service_date = v_date
   where id = p_machine
     and (last_service_smu is distinct from v_smu or last_service_date is distinct from v_date);
  perform set_config('machinery.svc_recompute', '', true);
end $$;
revoke all on function public.machinery_recompute_last_service(uuid) from public, anon, authenticated;

-- A value typed in the Machinery Profile becomes the base (not when it is the
-- recompute above writing).
create or replace function public.machinery_machines_base_service()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(current_setting('machinery.svc_recompute', true), '') <> '1'
     and (tg_op = 'INSERT'
          or new.last_service_smu is distinct from old.last_service_smu
          or new.last_service_date is distinct from old.last_service_date) then
    new.base_service_smu := new.last_service_smu;
    new.base_service_date := new.last_service_date;
    new.base_set_at := now();
  end if;
  return new;
end $$;
drop trigger if exists machinery_machines_base_service on public.machinery_machines;
create trigger machinery_machines_base_service
  before insert or update of last_service_smu, last_service_date on public.machinery_machines
  for each row execute function public.machinery_machines_base_service();

-- Any change to a service case (new, deleted, solved, reopened, reading
-- edited, moved to another machine) works the machine's last service out again.
create or replace function public.machinery_cases_last_service()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.case_type in ('service_request', 'service_done') then
    perform public.machinery_recompute_last_service(old.machine_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.case_type in ('service_request', 'service_done')
     and (tg_op = 'INSERT' or new.machine_id is distinct from old.machine_id or old.case_type not in ('service_request', 'service_done')) then
    perform public.machinery_recompute_last_service(new.machine_id);
  end if;
  return null;
end $$;
drop trigger if exists machinery_cases_last_service on public.machinery_cases;
create trigger machinery_cases_last_service
  after insert or delete or update of status, smu, machine_id, case_type, solved_at, opened_at, request_id on public.machinery_cases
  for each row execute function public.machinery_cases_last_service();

-- The two functions that used to push the last service forward themselves now
-- leave it to the trigger (otherwise their write would count as typed in).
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
  -- The machine's last service follows by itself (trigger machinery_cases_last_service).
  return c;
end $$;
revoke all on function public.machinery_submit_case(uuid, text, jsonb) from public, anon;
grant execute on function public.machinery_submit_case(uuid, text, jsonb) to authenticated;

create or replace function public.machinery_solve_case(p_id uuid, p_cost numeric, p_remark text)
returns public.machinery_cases
language plpgsql security definer
set search_path = public
as $$
declare
  c public.machinery_cases;
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  if p_cost is not null and p_cost < 0 then
    raise exception 'The cost cannot be negative.' using errcode = '22023';
  end if;
  c := public.machinery_close_case(p_id, true, p_remark);   -- checks solve access, logs the milestone
  update public.machinery_cases
     set cost = coalesce(p_cost, cost),
         fixed_on = case when machine_stopped and fixed_on is null then v_today else fixed_on end
   where id = p_id
  returning * into c;
  -- The machine's last service follows by itself (trigger machinery_cases_last_service).
  return c;
end $$;
revoke all on function public.machinery_solve_case(uuid, numeric, text) from public, anon;
grant execute on function public.machinery_solve_case(uuid, numeric, text) to authenticated;
