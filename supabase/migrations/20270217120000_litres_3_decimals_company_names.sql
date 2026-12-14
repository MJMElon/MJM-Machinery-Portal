-- Fuel Manage: (1) litres with 3 decimals everywhere; (2) the name of a "bill to" company for
-- everyone who prints / views a claim or report, also when they have no access to that company.
--
-- (1) Every litre column was numeric(x, 2): a receipt of 29.583 L was kept as 29.58 L. Now 3 decimals
--     (the whole part keeps the same size). Existing figures stay as they are (29.58 = 29.580).
--       machinery_diesel_claim_lines.litres, machinery_diesel_claims.litres, machinery_diesel_card_usage.litres
--                                                                         numeric(8,2)  → numeric(9,3)
--       machinery_diesel_claims.total_litres, machinery_diesel_cards.subsidy_litres, machinery_fuel_records.litres,
--       machinery_fuel_limits.litres, machinery_fuel_estimates.litres     numeric(10,2) → numeric(11,3)
--     Functions that rounded litres to 2 decimals now round to 3:
--       machinery_admin_update_claim_line (as 20270216120000), machinery_driver_month_litres (as 20270128120000)
--     (The fleet card statement import already rounded to 3; the column cut it to 2.)
--
-- (2) The app named a "bill to" company from the companies the person viewing can open; someone with no
--     access to that company saw "another company" (e.g. in the printed report). machinery_company_names()
--     gives the id, name and short name of every company to signed-in people: names only, nothing else.

-- ── (1) litres: 3 decimals ─────────────────────────────────────────────────────────────
alter table public.machinery_diesel_claim_lines alter column litres type numeric(9, 3);
alter table public.machinery_diesel_claims      alter column litres type numeric(9, 3);
alter table public.machinery_diesel_claims      alter column total_litres type numeric(11, 3);
alter table public.machinery_diesel_card_usage  alter column litres type numeric(9, 3);
alter table public.machinery_diesel_cards       alter column subsidy_litres type numeric(11, 3);
alter table public.machinery_fuel_records       alter column litres type numeric(11, 3);
alter table public.machinery_fuel_limits        alter column litres type numeric(11, 3);
alter table public.machinery_fuel_estimates     alter column litres type numeric(11, 3);

create or replace function public.machinery_admin_update_claim_line(
  p_line uuid, p_fill_date date, p_litres numeric, p_amount numeric,
  p_receipt_no text, p_remark text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.machinery_admin_assert(public.machinery_admin_line_company(p_line));
  l record;
  v_litres numeric := round(p_litres, 3);
  v_amount numeric := round(p_amount, 2);
  v_receipt text := nullif(btrim(coalesce(p_receipt_no, '')), '');
  v_remark text := nullif(btrim(coalesce(p_remark, '')), '');
  v_reason text := btrim(coalesce(p_reason, ''));
  v_usage record;
  v_n int;
begin
  if v_reason = '' then
    raise exception 'Give the reason for the change.' using errcode = '23514';
  end if;
  if p_fill_date is null or v_litres is null or v_amount is null then
    raise exception 'Date, litres and RM are all needed.' using errcode = '23514';
  end if;
  if v_litres <= 0 or v_litres >= 5000 or v_amount < 0 then
    raise exception 'Litres must be above 0 and RM 0 or more.' using errcode = '23514';
  end if;
  l := public.machinery_admin_line(p_line);

  insert into public.machinery_claim_line_audit (company_id, claim_id, line_id, action, field, old_value, new_value, reason, changed_by)
  select l.company_id, l.claim_id, l.id, 'edit', f, o, n, v_reason, v_uid
    from (values ('fill_date',  l.fill_date::text,  p_fill_date::text),
                 ('litres',     l.litres::text,     v_litres::numeric(9,3)::text),
                 ('amount',     l.amount::text,     v_amount::numeric(10,2)::text),
                 ('receipt_no', l.receipt_no,       v_receipt),
                 ('remark',     l.remark,           v_remark)) v(f, o, n)
   where o is distinct from n;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('line_id', l.id, 'changed', 0);
  end if;

  -- a row already matched with a fill-up near the new date keeps it; otherwise the pairing
  -- trigger looks for the right fill-up again
  select u.id, u.fill_date into v_usage from public.machinery_diesel_card_usage u where u.claim_line_id = l.id;
  perform set_config('machinery.admin_edit', 'on', true);
  if v_usage.id is not null and abs(v_usage.fill_date - p_fill_date) <= 3 then
    perform set_config('machinery.skip_pair', 'on', true);
  end if;
  update public.machinery_diesel_claim_lines
     set fill_date = p_fill_date,
         litres = v_litres,
         amount = v_amount,
         receipt_no = v_receipt,
         remark = v_remark,
         unit_price = case when v_litres > 0 then round(v_amount / v_litres, 3) else unit_price end
   where id = l.id;
  perform set_config('machinery.skip_pair', 'off', true);
  perform set_config('machinery.admin_edit', 'off', true);

  return jsonb_build_object('line_id', l.id, 'changed', v_n,
    'usage_id', (select u.id from public.machinery_diesel_card_usage u where u.claim_line_id = l.id));
end $$;

revoke all on function public.machinery_admin_update_claim_line(uuid, date, numeric, numeric, text, text, text) from public, anon;
grant execute on function public.machinery_admin_update_claim_line(uuid, date, numeric, numeric, text, text, text) to authenticated;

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
                from (select k, round(sum(coalesce(litres, 0)), 3) as l from fills where k is not null group by k) t
               where t.l > 0), '{}'::jsonb)
  end;
$$;
revoke all on function public.machinery_driver_month_litres(uuid, text) from public, anon;
grant execute on function public.machinery_driver_month_litres(uuid, text) to authenticated;

revoke all on function public.machinery_driver_month_litres(uuid, text) from public, anon;
grant execute on function public.machinery_driver_month_litres(uuid, text) to authenticated;

-- ── (2) company names for "bill to" ─────────────────────────────────────────────────────
create or replace function public.machinery_company_names()
returns table (id uuid, name text, short_name text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, c.short_name
    from public.machinery_companies c
   where auth.uid() is not null
   order by coalesce(c.short_name, c.name);
$$;
revoke all on function public.machinery_company_names() from public, anon;
grant execute on function public.machinery_company_names() to authenticated;

notify pgrst, 'reload schema';
