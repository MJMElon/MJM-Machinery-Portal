-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20261209 (company scope from Intranet). Safe to run more than once.
-- =====================================================================
-- Fuel Manage → User setting lists only the people MJM Intranet opens Fuel
-- for IN THAT COMPANY (the per-company list the Intranet sync keeps in
-- machinery_user_companies, module 'fuel'), not everyone of the Intranet.
--
-- machinery_fuel_company_people(company) →
--   { "scoped": true/false, "users": [user ids] }
--   scoped false: the Intranet has not sent company lists yet (the page then
--   lists people as before).
-- Only a super admin, or someone who has Fuel in that company, may ask.
-- =====================================================================

create or replace function public.machinery_fuel_company_people(p_company uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case
    when not (public.is_machinery_super_admin()
              or exists (select 1 from public.machinery_user_companies
                          where user_id = auth.uid() and company_id = p_company and module = 'fuel'))
      then jsonb_build_object('scoped', public.machinery_scope_on('fuel'), 'users', '[]'::jsonb)
    else jsonb_build_object(
      'scoped', public.machinery_scope_on('fuel'),
      'users', coalesce((select jsonb_agg(uc.user_id)
                           from public.machinery_user_companies uc
                          where uc.company_id = p_company and uc.module = 'fuel'
                            and not exists (select 1 from public.machinery_mantap_workers w where w.user_id = uc.user_id)),
                        '[]'::jsonb))
  end;
$$;
revoke all on function public.machinery_fuel_company_people(uuid) from public, anon;
grant execute on function public.machinery_fuel_company_people(uuid) to authenticated;

notify pgrst, 'reload schema';
