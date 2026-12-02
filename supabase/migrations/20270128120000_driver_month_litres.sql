-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20270107 (name-only drivers). Safe to run more than once.
-- =====================================================================
-- Fleet Card Manage: the estimated monthly usage beside each driver starts
-- from what the driver really used on fleet cards in a month (last month):
--   * fleet-card receipts on their fuel claims (not rejected, not draft), and
--   * the cards' own records that no claim covers yet (typed by hand or from
--     the fuel station), under the driver they were recorded for.
-- Counted on the cards of this company, whichever card the driver used.
-- Returns { driver key: litres }; the key is the user's id, or 'named:<id>'
-- for a name-only driver. For whoever sees the fleet cards.

create or replace function public.machinery_driver_month_litres(p_company uuid, p_month text)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with ok as (
    select coalesce(public.machinery_can(p_company, 'cards', 'view') or public.machinery_can(p_company, 'report', 'view'), false) as yes
  ), span as (
    select to_date(p_month || '-01', 'YYYY-MM-DD') as d1,
           (to_date(p_month || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date as d2
  ), fills as (
    select c.claimant_id::text as k, l.litres
      from public.machinery_diesel_claim_lines l
      join public.machinery_diesel_claims c on c.id = l.claim_id
     where l.payment = 'fleet_card' and l.line_kind = 'fill'
       and c.status not in ('rejected', 'draft')
       and l.fill_date between (select d1 from span) and (select d2 from span)
       -- on a card of this company (a receipt saved before cards were written on it: the claim's company)
       and coalesce((select cd.company_id from public.machinery_diesel_cards cd where cd.id = l.card_id), l.company_id) = p_company
    union all
    select coalesce(u.driver_id::text, case when u.named_driver_id is not null then 'named:' || u.named_driver_id::text end), u.litres
      from public.machinery_diesel_card_usage u
     where u.company_id = p_company
       and public.machinery_usage_counted(u.claim_line_id)
       and u.fill_date between (select d1 from span) and (select d2 from span)
  )
  select case when (select yes from ok) then
    coalesce((select jsonb_object_agg(t.k, t.l)
                from (select k, round(sum(coalesce(litres, 0)), 2) as l from fills where k is not null group by k) t
               where t.l > 0), '{}'::jsonb)
  end;
$$;
revoke all on function public.machinery_driver_month_litres(uuid, text) from public, anon;
grant execute on function public.machinery_driver_month_litres(uuid, text) to authenticated;

notify pgrst, 'reload schema';

select 'done' as result;
