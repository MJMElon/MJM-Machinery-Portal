-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20261212 (fleet card statement import). Safe to run more than once.
-- =====================================================================
-- Fuel Manage main page → "Fleet card usage": for a Fuel Manage admin
-- (CMMS 2 user access: admin of Fuel Manage) and super admins, EVERY fleet
-- card of the company with this month's figures, counted the same way as
-- "My fleet card" (machinery_my_fleet_cards):
--   quota (litres), litres and RM used this month (fleet-card receipts on
--   fuel claims, not rejected or draft, plus the card's own records no claim
--   covers yet), and the latest purchases.
-- Everybody else gets nothing from it (they keep their own cards only).

create or replace function public.machinery_fleet_cards_overview(p_company uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with ok as (
    select coalesce(public.machinery_module_admin(p_company, 'fuel'), false) as yes
  ), today as (
    select (now() at time zone 'Asia/Kuala_Lumpur')::date as d
  ), cards as (
    select c.id, c.card_no, c.provider, c.status, c.subsidy_litres, c.vehicle_id, c.driver_ids
      from public.machinery_diesel_cards c
     where c.company_id = p_company
       and (select yes from ok)
       and c.card_no is not null
       and c.status not in ('cancelled', 'application')
  ), fills as (
    select l.card_id, l.fill_date, l.litres, l.amount, l.vehicle_id, cl.claimant_id as driver_id, null::text as driver_name, l.created_at
      from public.machinery_diesel_claim_lines l
      join public.machinery_diesel_claims cl on cl.id = l.claim_id
     where l.card_id in (select id from cards)
       and l.payment = 'fleet_card' and l.line_kind = 'fill'
       and cl.status not in ('rejected', 'draft')
    union all
    select u.card_id, u.fill_date, u.litres, u.amount, u.vehicle_id, u.driver_id, u.driver_name, coalesce(u.fill_at, u.created_at)
      from public.machinery_diesel_card_usage u
     where u.card_id in (select id from cards) and public.machinery_usage_counted(u.claim_line_id)
  ), month as (
    select f.card_id, sum(f.litres) as litres, sum(f.amount) as amount, count(*) as fills, max(f.fill_date) as last_fill
      from fills f
     where f.fill_date >= date_trunc('month', (select d from today))::date
       and f.fill_date <= (select d from today)
     group by f.card_id
  )
  select case when (select yes from ok) then coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', c.id,
             'card_no', c.card_no,
             'provider', c.provider,
             'status', c.status,
             'vehicle', (select coalesce(v.reg_no, v.name) from public.machinery_machines v where v.id = c.vehicle_id),
             'mine', coalesce(auth.uid() = any (c.driver_ids), false),
             'drivers', coalesce(array_length(c.driver_ids, 1), 0),
             'quota_litres', c.subsidy_litres,
             'month', to_char((select d from today), 'YYYY-MM'),
             'used_litres', coalesce(m.litres, 0),
             'used_amount', coalesce(m.amount, 0),
             'fills', coalesce(m.fills, 0),
             'last_fill', m.last_fill,
             'recent', coalesce((select jsonb_agg(r order by r.fill_date desc, r.created_at desc)
                                   from (select f.fill_date, f.litres, f.amount, f.created_at,
                                                coalesce((select coalesce(a.full_name, a.email) from public.machinery_portal_admins a where a.user_id = f.driver_id), f.driver_name) as driver,
                                                (select coalesce(v.reg_no, v.name) from public.machinery_machines v where v.id = f.vehicle_id) as vehicle
                                           from fills f where f.card_id = c.id
                                          order by f.fill_date desc, f.created_at desc
                                          limit 5) r), '[]'::jsonb)
           ) order by c.card_no)
      from cards c left join month m on m.card_id = c.id), '[]'::jsonb)
  else null end;
$$;
revoke all on function public.machinery_fleet_cards_overview(uuid) from public, anon;
grant execute on function public.machinery_fleet_cards_overview(uuid) to authenticated;

notify pgrst, 'reload schema';

-- Check: fleet cards (with a card number, in use) per company
select co.name as company, count(c.id) as fleet_cards
  from public.machinery_companies co
  join public.machinery_diesel_cards c on c.company_id = co.id and c.card_no is not null and c.status not in ('cancelled', 'application')
 group by co.name order by co.name;
