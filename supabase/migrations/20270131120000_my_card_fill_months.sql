-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20261212 (fleet card fill-ups with their driver). Safe to run
-- more than once.
-- =====================================================================
-- Back-dated fuel claims go to the company whose fleet card was used THEN.
--
-- A driver is moved from a fleet card of one company to a card of another
-- (e.g. November on Mega Jutamas' card, now on Estet Seri Mawar's). A
-- November receipt still belongs to Mega Jutamas. The new claim page checks
-- a fleet card receipt against the company of the claim; it used to go by
-- the card the driver is on TODAY. Now it goes by the receipt's month:
--
--   machinery_my_card_fill_months(): for the signed-in person, every month
--   and fleet card they have fill-ups on in Fuel Records (their own, as the
--   driver of the fill-up), with the card's company. Read only; nothing else
--   about the cards is given out.
-- =====================================================================

create or replace function public.machinery_my_card_fill_months()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'month', r.month,
           'card_id', r.card_id,
           'card_no', r.card_no,
           'company_id', r.company_id,
           'company_name', r.company_name,
           'fills', r.fills
         ) order by r.month desc, r.company_name), '[]'::jsonb)
    from (
      select to_char(u.fill_date, 'YYYY-MM') as month, c.id as card_id, c.card_no, c.company_id,
             co.name as company_name, count(*) as fills
        from public.machinery_diesel_card_usage u
        join public.machinery_diesel_cards c on c.id = u.card_id
        join public.machinery_companies co on co.id = c.company_id
       where u.driver_id = auth.uid()
       group by 1, c.id, c.card_no, c.company_id, co.name
    ) r;
$$;
revoke all on function public.machinery_my_card_fill_months() from public, anon;
grant execute on function public.machinery_my_card_fill_months() to authenticated;

notify pgrst, 'reload schema';

-- check: from the SQL editor nobody is signed in, so this is 0 (it only has to run)
select jsonb_array_length(public.machinery_my_card_fill_months()) as my_fill_months_from_sql_editor_is_0;
