-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs all earlier migrations. Safe to run more than once.
-- =====================================================================
-- Records sent from MANTAP (the worker mobile app, github.com/MJMElon/Mantap).
--
-- MANTAP is the phone screen for site workers; CMMS 2 keeps the records.
-- A MANTAP worker has no login in this project, so nothing here is opened to
-- them directly: the mantap-worker Edge Function checks who they are with
-- MANTAP, then writes with the service role. This file only adds what that
-- function needs. No existing table rule, function or policy is changed.
--
--   * machinery_fuel_records.mantap_user / machinery_cases.mantap_user: the
--     MANTAP account that sent the record (created_by stays empty for these,
--     there is no login here to point at).
--   * machinery_submit_case_mantap(): the same checks and insert as
--     machinery_submit_case() (migration 20261202120000), for a MANTAP worker.
--     KEEP THE TWO IN STEP when one of them changes.

alter table public.machinery_fuel_records
  add column if not exists mantap_user text check (char_length(mantap_user) <= 200);
create index if not exists machinery_fuel_records_mantap_idx
  on public.machinery_fuel_records (company_id, mantap_user, record_date desc)
  where mantap_user is not null;

alter table public.machinery_cases
  add column if not exists mantap_user text check (char_length(mantap_user) <= 200);
create index if not exists machinery_cases_mantap_idx
  on public.machinery_cases (mantap_user, opened_at desc)
  where mantap_user is not null;

-- A case from MANTAP. Only the mantap-worker Edge Function may call it (service
-- role); it has already checked that the worker may send for this company.
create or replace function public.machinery_submit_case_mantap(
  p_company uuid, p_type text, p_data jsonb, p_name text, p_mantap_user text)
returns public.machinery_cases
language plpgsql security definer
set search_path = public
as $$
declare
  c public.machinery_cases;
  m public.machinery_machines;
  v_smu numeric := nullif(p_data ->> 'smu', '')::numeric;
  v_due numeric;
  v_window numeric;
  v_supplier uuid;
  v_stopped boolean := coalesce((p_data ->> 'machine_stopped')::boolean, false);
  v_from date := nullif(p_data ->> 'stopped_from', '')::date;
  v_fixed date := nullif(p_data ->> 'fixed_on', '')::date;
begin
  if coalesce(trim(p_mantap_user), '') = '' then
    raise exception 'The MANTAP account is missing.' using errcode = '22023';
  end if;
  if p_type not in ('repair_request', 'repair_done', 'service_request') then
    raise exception 'Unknown request type' using errcode = '22023';
  end if;
  select * into m from public.machinery_machines where id = (p_data ->> 'machine_id')::uuid and company_id = p_company;
  if m.id is null then
    raise exception 'Choose a machine of this company.' using errcode = '22023';
  end if;
  if v_smu is not null and v_smu < 0 then
    raise exception 'The meter reading cannot be negative.' using errcode = '22023';
  end if;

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
  if p_type = 'repair_request' and v_stopped and v_from is null then
    v_from := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  end if;
  if v_fixed is not null and v_from is not null and v_fixed < v_from then
    raise exception '"Fixed on" cannot be before "From".' using errcode = '22023';
  end if;

  insert into public.machinery_cases (
    wa_from, sender_name, machine_id, machine_name, problem, status, case_type, source, created_by, mantap_user,
    category, machine_stopped, stopped_from, fixed_on, smu, action_done, parts, attachments,
    service_interval, service_due, preferred_date, supplier_id)
  values (
    'app:' || p_company::text, nullif(trim(coalesce(p_name, '')), ''), m.id, m.name,
    nullif(trim(coalesce(p_data ->> 'problem', '')), ''), 'pending',
    p_type, 'app', null, trim(p_mantap_user),
    nullif(trim(coalesce(p_data ->> 'category', '')), ''),
    case when p_type = 'repair_request' then v_stopped when p_type = 'repair_done' then v_from is not null end,
    v_from, v_fixed, v_smu,
    nullif(trim(coalesce(p_data ->> 'action_done', '')), ''),
    coalesce(p_data -> 'parts', '[]'::jsonb), coalesce(p_data -> 'attachments', '[]'::jsonb),
    case when p_type = 'service_request' then m.service_interval end, v_due,
    nullif(p_data ->> 'preferred_date', '')::date, v_supplier)
  returning * into c;
  return c;
end $$;
revoke all on function public.machinery_submit_case_mantap(uuid, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.machinery_submit_case_mantap(uuid, text, jsonb, text, text) to service_role;

-- Check: records that came from MANTAP so far
select 'fuel records' as what, count(*) as from_mantap from public.machinery_fuel_records where mantap_user is not null
union all
select 'cases', count(*) from public.machinery_cases where mantap_user is not null;
