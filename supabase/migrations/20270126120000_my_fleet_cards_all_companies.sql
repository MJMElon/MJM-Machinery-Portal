-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20261212 and 20261229. Safe to run more than once.
-- =====================================================================
-- 1) machinery_my_fleet_cards_all(): "My fleet card" on the Fuel Manage main
--    page lists the signed-in driver's fleet cards of EVERY company (not
--    only the company chosen at the top), each with its company name, this
--    month's use against the quota and the latest purchases. Same figures as
--    machinery_my_fleet_cards(company).
-- 2) A fuel claim receipt for a vehicle of another company is charged to
--    that company: "Bill to" is filled in with the vehicle's company when it
--    is empty (it can still be changed on the claim).
-- =====================================================================

create or replace function public.machinery_my_fleet_cards_all()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with today as (
    select (now() at time zone 'Asia/Kuala_Lumpur')::date as d
  ), mine as (
    select c.id, c.company_id, c.card_no, c.provider, c.status, c.subsidy_litres, c.vehicle_id
      from public.machinery_diesel_cards c
      join public.machinery_companies co on co.id = c.company_id
     where auth.uid() = any (c.driver_ids)
       and co.diesel_enabled
       and c.card_no is not null
       and c.status not in ('cancelled', 'application')
  ), fills as (
    select l.card_id, l.fill_date, l.litres, l.amount, l.vehicle_id, cl.claimant_id as driver_id, null::text as driver_name, l.created_at
      from public.machinery_diesel_claim_lines l
      join public.machinery_diesel_claims cl on cl.id = l.claim_id
     where l.card_id in (select id from mine)
       and l.payment = 'fleet_card' and l.line_kind = 'fill'
       and cl.status not in ('rejected', 'draft')
    union all
    select u.card_id, u.fill_date, u.litres, u.amount, u.vehicle_id, u.driver_id, u.driver_name, coalesce(u.fill_at, u.created_at)
      from public.machinery_diesel_card_usage u
     where u.card_id in (select id from mine) and public.machinery_usage_counted(u.claim_line_id)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id,
           'company_id', m.company_id,
           'company_name', (select co.name from public.machinery_companies co where co.id = m.company_id),
           'card_no', m.card_no,
           'provider', m.provider,
           'status', m.status,
           'vehicle', (select coalesce(v.reg_no, v.name) from public.machinery_machines v where v.id = m.vehicle_id),
           'quota_litres', m.subsidy_litres,
           'month', to_char((select d from today), 'YYYY-MM'),
           'used_litres', coalesce((select sum(f.litres) from fills f
                                     where f.card_id = m.id
                                       and f.fill_date >= date_trunc('month', (select d from today))::date
                                       and f.fill_date <= (select d from today)), 0),
           'recent', coalesce((select jsonb_agg(r order by r.fill_date desc, r.created_at desc)
                                 from (select f.fill_date, f.litres, f.amount, f.created_at,
                                              coalesce((select coalesce(a.full_name, a.email) from public.machinery_portal_admins a where a.user_id = f.driver_id), f.driver_name) as driver,
                                              (select coalesce(v.reg_no, v.name) from public.machinery_machines v where v.id = f.vehicle_id) as vehicle
                                         from fills f where f.card_id = m.id
                                        order by f.fill_date desc, f.created_at desc
                                        limit 5) r), '[]'::jsonb)
         ) order by (select co.name from public.machinery_companies co where co.id = m.company_id), m.card_no), '[]'::jsonb)
    from mine m;
$$;
revoke all on function public.machinery_my_fleet_cards_all() from public, anon;
grant execute on function public.machinery_my_fleet_cards_all() to authenticated;

-- 2) "Bill to" the vehicle's company when the vehicle is of another company
create or replace function public.machinery_claim_line_bill_vehicle_company()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare v_co uuid;
begin
  if new.bill_to_company_id is null and new.vehicle_id is not null then
    select m.company_id into v_co from public.machinery_machines m where m.id = new.vehicle_id;
    if v_co is not null and v_co <> new.company_id then
      new.bill_to_company_id := v_co;
    end if;
  end if;
  return new;
end $$;
-- after the lines guard (it sets company_id): names fire in A–Z order
drop trigger if exists machinery_diesel_claim_lines_zbill_to on public.machinery_diesel_claim_lines;
create trigger machinery_diesel_claim_lines_zbill_to
  before insert or update of vehicle_id, bill_to_company_id on public.machinery_diesel_claim_lines
  for each row execute function public.machinery_claim_line_bill_vehicle_company();

notify pgrst, 'reload schema';

select jsonb_array_length(public.machinery_my_fleet_cards_all()) as my_cards_from_sql_editor_is_0;
