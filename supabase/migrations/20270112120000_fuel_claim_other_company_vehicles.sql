-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Fuel claim: vehicle of another company. Safe to run more than once.
-- =====================================================================
-- New fuel claim → Ref No. → typing a vehicle number now also finds the
-- vehicles of OTHER companies, but only companies where the person has
-- Fuel Manage access (Fuel Manage on for that company, and any Fuel
-- Manage right there). The list without typing stays as before: my car and
-- the general cars of the claim's own company.
--  - machinery_fuel_user_in(company): may I use Fuel Manage of that company
--  - machinery_fuel_find_vehicles(claim company, text): search by vehicle no.
--    (spaces / dashes ignored), other companies only, in-use vehicles, max 30
--  - machinery_claim_other_vehicles(company): vehicles of other companies used
--    on this company's claims (so the claim pages can show their number)
--  - the claim line check allows such a vehicle (it used to refuse any
--    vehicle of another company)
-- =====================================================================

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

-- Claim line check: a vehicle of another company is allowed when the person
-- saving the claim has Fuel Manage access to that company.
create or replace function public.machinery_diesel_claim_lines_guard()
returns trigger language plpgsql
set search_path = public
as $$
declare v_company uuid; v_vco uuid;
begin
  select company_id into v_company from public.machinery_diesel_claims where id = new.claim_id;
  if v_company is null then
    raise exception 'claim not found' using errcode = 'P0002';
  end if;
  new.company_id := v_company;
  if new.vehicle_id is not null then
    select v.company_id into v_vco from public.machinery_machines v where v.id = new.vehicle_id;
    if v_vco is distinct from v_company
       and auth.uid() is not null
       and (tg_op = 'INSERT' or new.vehicle_id is distinct from old.vehicle_id)
       and not public.machinery_fuel_user_in(v_vco) then
      raise exception 'The vehicle belongs to another company where you have no Fuel Manage access.' using errcode = '23514';
    end if;
  end if;
  if new.payment = 'fleet_card' and new.vehicle_id is not null and tg_op = 'INSERT' and new.subsidised = false then
    -- default: a fleet-card fill-up on a KPDN subsidy vehicle is subsidised fuel
    select coalesce(m.kpdn_subsidy, false) into new.subsidised from public.machinery_machines m where m.id = new.vehicle_id;
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';

-- check: should list the three functions
select proname from pg_proc
 where proname in ('machinery_fuel_user_in', 'machinery_fuel_find_vehicles', 'machinery_claim_other_vehicles')
 order by proname;
