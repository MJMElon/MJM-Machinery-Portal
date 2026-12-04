-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Includes what 20270112 (fuel claim: vehicle of another company) adds, so
-- it runs without it. Safe to run more than once.
-- =====================================================================
-- New fuel claim → Ref No.: my own car and shared general cars of OTHER
-- companies.
--
-- A person's car belongs to one company (e.g. Mega Jutamas) while their
-- fleet card is of another (Estet Seri Mawar), so the claim is made under
-- Estet Seri Mawar. The Ref No. list there showed only that company's
-- vehicles; a vehicle of another company was found only by people with Fuel
-- Manage access to that company. Now:
--   * My car: every vehicle I am a driver of (Machinery Profile → Driver),
--     whichever company it belongs to.
--   * General car: a general-use car of another company whose new setting
--     "Also for fuel claims of" lists the claim's company.
--     (machinery_machines.general_company_ids; set in Machinery Profile next
--     to the General-use car tick.)
--   * The claim checks allow these vehicles. "Bill to" is still set to the
--     vehicle's own company automatically (20270126).
--   * Fix: a claim whose FIRST row was a vehicle of another company could
--     not be saved at all ("The vehicle belongs to another company").
-- Only what the claim page needs of such a vehicle is given out (number,
-- name, status, drivers, subsidy), not the rest of its Machinery Profile.
-- =====================================================================

-- 0) From 20270112: may I use Fuel Manage of that company; search other companies'
--    vehicles by vehicle no.; vehicles of other companies already on this company's claims
create or replace function public.machinery_fuel_user_in(p_company uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.machinery_companies c where c.id = p_company and c.diesel_enabled)
     and (public.is_machinery_super_admin()
          or exists (select 1 from jsonb_each(public.machinery_my_perms(p_company)) e
                      where e.key in ('claims', 'usage', 'cards', 'report', 'fuel_record', 'topup')
                        and jsonb_typeof(e.value) = 'array' and jsonb_array_length(e.value) > 0));
$$;
revoke all on function public.machinery_fuel_user_in(uuid) from public, anon;
grant execute on function public.machinery_fuel_user_in(uuid) to authenticated;

create or replace function public.machinery_fuel_find_vehicles(p_company uuid, p_term text)
returns setof jsonb
language sql stable security definer
set search_path = public
as $$
  with t as (select regexp_replace(lower(coalesce(p_term, '')), '[^a-z0-9]', '', 'g') as q),
  co as materialized (
    select c.id, coalesce(nullif(trim(c.short_name), ''), c.name) as label
      from public.machinery_companies c, t
     where length(t.q) >= 2 and c.id is distinct from p_company and public.machinery_fuel_user_in(c.id)
  )
  select to_jsonb(m) || jsonb_build_object('company_name', co.label, 'other_company', true)
    from public.machinery_machines m
    join co on co.id = m.company_id
    cross join t
   where coalesce(m.reg_no, '') <> ''
     and regexp_replace(lower(m.reg_no), '[^a-z0-9]', '', 'g') like '%' || t.q || '%'
     and coalesce(m.status, case when m.is_active is false then 'inactive' else 'active' end) <> 'inactive'
   order by co.label, m.reg_no
   limit 30;
$$;
revoke all on function public.machinery_fuel_find_vehicles(uuid, text) from public, anon;
grant execute on function public.machinery_fuel_find_vehicles(uuid, text) to authenticated;

create or replace function public.machinery_claim_other_vehicles(p_company uuid)
returns setof jsonb
language sql stable security definer
set search_path = public
as $$
  select distinct on (m.id)
         to_jsonb(m) || jsonb_build_object('company_name', coalesce(nullif(trim(c.short_name), ''), c.name), 'other_company', true)
    from public.machinery_diesel_claim_lines l
    join public.machinery_machines m on m.id = l.vehicle_id
    join public.machinery_companies c on c.id = m.company_id
   where l.company_id = p_company
     and m.company_id <> p_company
     and public.machinery_fuel_user_in(p_company)
   order by m.id;
$$;
revoke all on function public.machinery_claim_other_vehicles(uuid) from public, anon;
grant execute on function public.machinery_claim_other_vehicles(uuid) to authenticated;

alter table public.machinery_machines
  add column if not exists general_company_ids uuid[] not null default '{}';
comment on column public.machinery_machines.general_company_ids is
  'A general-use car: the OTHER companies whose fuel claims may also use it';

-- 1) May the signed-in person put this vehicle on a fuel claim of p_company
--    although it belongs to another company?
create or replace function public.machinery_claim_vehicle_shared(p_vehicle uuid, p_company uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.machinery_machines m
     where m.id = p_vehicle
       and (auth.uid() = any (coalesce(m.driver_ids, '{}'::uuid[]))
            or m.driver_id = auth.uid()
            or (coalesce(m.general_use, false) and p_company = any (coalesce(m.general_company_ids, '{}'::uuid[])))));
$$;
revoke all on function public.machinery_claim_vehicle_shared(uuid, uuid) from public, anon;
grant execute on function public.machinery_claim_vehicle_shared(uuid, uuid) to authenticated;

-- 2) The list for the claim page: my cars and the shared general cars of other companies
create or replace function public.machinery_claim_shared_vehicles(p_company uuid)
returns setof jsonb
language sql stable security definer
set search_path = public
as $$
  select (select jsonb_object_agg(e.key, e.value)
            from jsonb_each(to_jsonb(m)) e
           where e.key in ('id', 'company_id', 'code', 'name', 'reg_no', 'status', 'is_active', 'kpdn_subsidy', 'fuel_type',
                           'general_use', 'general_company_ids', 'hq_vehicle', 'driver_id', 'driver_ids'))
         || jsonb_build_object('company_name', coalesce(nullif(trim(c.short_name), ''), c.name), 'other_company', true)
    from public.machinery_machines m
    join public.machinery_companies c on c.id = m.company_id
   where m.company_id <> p_company
     and public.machinery_fuel_user_in(p_company)
     and coalesce(m.status, case when m.is_active is false then 'inactive' else 'active' end) <> 'inactive'
     and (auth.uid() = any (coalesce(m.driver_ids, '{}'::uuid[]))
          or m.driver_id = auth.uid()
          or (coalesce(m.general_use, false) and p_company = any (coalesce(m.general_company_ids, '{}'::uuid[]))))
   order by c.name, m.reg_no, m.name;
$$;
revoke all on function public.machinery_claim_shared_vehicles(uuid) from public, anon;
grant execute on function public.machinery_claim_shared_vehicles(uuid) to authenticated;

-- 3) One rule for "may this vehicle be on a fuel claim of this company":
--    its own company; or a company where I have Fuel Manage access (as
--    before); or my own car; or a general car shared with the claim's company.
create or replace function public.machinery_claim_vehicle_ok(p_vehicle uuid, p_company uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select m.company_id = p_company or public.machinery_fuel_user_in(m.company_id)
                     from public.machinery_machines m where m.id = p_vehicle), false)
      or public.machinery_claim_vehicle_shared(p_vehicle, p_company);
$$;
revoke all on function public.machinery_claim_vehicle_ok(uuid, uuid) from public, anon;
grant execute on function public.machinery_claim_vehicle_ok(uuid, uuid) to authenticated;

-- 3a) Claim line check
create or replace function public.machinery_diesel_claim_lines_guard()
returns trigger language plpgsql
set search_path = public
as $$
declare v_company uuid;
begin
  select company_id into v_company from public.machinery_diesel_claims where id = new.claim_id;
  if v_company is null then
    raise exception 'claim not found' using errcode = 'P0002';
  end if;
  new.company_id := v_company;
  if new.vehicle_id is not null
     and auth.uid() is not null
     and (tg_op = 'INSERT' or new.vehicle_id is distinct from old.vehicle_id)
     and not public.machinery_claim_vehicle_ok(new.vehicle_id, v_company) then
    raise exception 'The vehicle belongs to another company. Use your own car, a general car shared with this company, or a vehicle of a company where you have Fuel Manage access.' using errcode = '23514';
  end if;
  if new.payment = 'fleet_card' and new.vehicle_id is not null and tg_op = 'INSERT' and new.subsidised = false then
    -- default: a fleet-card fill-up on a KPDN subsidy vehicle is subsidised fuel
    select coalesce(m.kpdn_subsidy, false) into new.subsidised from public.machinery_machines m where m.id = new.vehicle_id;
  end if;
  return new;
end $$;

-- 3b) The claim itself keeps the vehicle of its first row. Its own check still
--     refused every vehicle of another company, so a claim whose FIRST row was
--     such a vehicle could not be saved. The same rule now, changed in the
--     function as it is in the database (nothing else in it is touched).
do $$
declare
  v_def text := pg_get_functiondef('public.machinery_diesel_claims_guard()'::regprocedure);
  v_new text;
begin
  if position('machinery_claim_vehicle_ok' in v_def) > 0 then
    raise notice 'Already done: the claim accepts a shared vehicle of another company.';
    return;
  end if;
  v_new := regexp_replace(
    v_def,
    'new\.company_id <> \(select v\.company_id from public\.machinery_machines v where v\.id = new\.vehicle_id\)',
    'not public.machinery_claim_vehicle_ok(new.vehicle_id, new.company_id)',
    'g');
  if v_new = v_def then
    raise exception 'The vehicle rule was not found in machinery_diesel_claims_guard(): nothing changed. Send this message to the developer.';
  end if;
  execute v_new;
end $$;

notify pgrst, 'reload schema';

-- Check: true = the setting and the list are there
select exists (select 1 from information_schema.columns where table_schema = 'public'
                 and table_name = 'machinery_machines' and column_name = 'general_company_ids')
       and to_regprocedure('public.machinery_claim_shared_vehicles(uuid)') is not null
       and position('machinery_claim_vehicle_ok' in pg_get_functiondef('public.machinery_diesel_claims_guard()'::regprocedure)) > 0 as shared_vehicles_ok;
