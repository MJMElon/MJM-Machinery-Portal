-- Case numbers run per COMPANY, with the company's short name in front: MJ-1, MJ-2, MPSB-1 …
-- They ran as one series across every company, so a company saw #1, #4, #7.
--   company_id   the company of the case (app:<company> or the WhatsApp number's company)
--   case_no      the running number within that company (records of done work keep none)
--   case_ref     what is shown and what WhatsApp finds: "MJ-2"
-- Existing cases are renumbered within their company, in the order they were opened.

alter table public.machinery_cases add column if not exists company_id uuid;
alter table public.machinery_cases add column if not exists case_ref text;

-- The prefix of a company: its short name, else its code.
create or replace function public.machinery_case_prefix(p_company uuid)
returns text language sql stable security definer set search_path to 'public' as $function$
  select coalesce(nullif(btrim(c.short_name), ''), nullif(btrim(c.code), ''), 'C')
    from public.machinery_companies c where c.id = p_company;
$function$;

-- One series per company: the unique number is (company, number), not the number alone.
alter table public.machinery_cases drop constraint if exists machinery_cases_case_no_key;
drop index if exists public.machinery_cases_case_no_key;

update public.machinery_cases set company_id = public.machinery_company_of_number(wa_from) where company_id is null;

-- Renumber what is there, per company, in the order the cases were opened.
with n as (
  select id, row_number() over (partition by company_id order by opened_at, created_at, id) as no
    from public.machinery_cases where request_id is null
)
update public.machinery_cases k set case_no = n.no from n where n.id = k.id;
update public.machinery_cases k
   set case_ref = case when k.case_no is null then null else public.machinery_case_prefix(k.company_id) || '-' || k.case_no end;

create unique index if not exists machinery_cases_company_no on public.machinery_cases (company_id, case_no) where case_no is not null;
create index if not exists machinery_cases_ref_idx on public.machinery_cases (upper(case_ref));

-- New cases: the company, the next number of that company, and the reference.
create or replace function public.machinery_cases_next_no()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.company_id is null then
    new.company_id := public.machinery_company_of_number(new.wa_from);
  end if;
  if new.request_id is not null then
    new.case_no := null;
    new.case_ref := null;
  elsif tg_op = 'INSERT' or new.case_no is null then
    perform pg_advisory_xact_lock(hashtext('machinery_cases_case_no:' || coalesce(new.company_id::text, '')));
    select coalesce(max(case_no), 0) + 1 into new.case_no
      from public.machinery_cases where company_id is not distinct from new.company_id;
  end if;
  if new.case_no is not null and (tg_op = 'INSERT' or new.case_ref is null) then
    new.case_ref := public.machinery_case_prefix(new.company_id) || '-' || new.case_no;
  end if;
  return new;
end $function$;

-- Work Manage → Add case: the office adds a service or repair request by hand. Allowed with
-- "Send requests from the mobile app" (as before) or with edit rights on cases.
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
  -- Worker CMMS (Send requests) or the office adding a case in Work Manage (edit cases)
  if not (public.machinery_can(p_company, 'work', 'add') or public.machinery_can(p_company, 'work', 'edit')) then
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

select 'case numbers per company' as check,
       (select count(*) from public.machinery_cases where case_no is not null and case_ref is null) = 0
       and to_regclass('public.machinery_cases_company_no') is not null as ok,
       (select string_agg(case_ref, ', ' order by company_id, case_no) from public.machinery_cases where case_ref is not null) as cases;
