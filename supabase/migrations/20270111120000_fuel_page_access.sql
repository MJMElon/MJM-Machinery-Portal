-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp                          <<<
-- Needs 20270103. Safe to run more than once.
-- =====================================================================
-- Fuel Manage → User setting → Pages: which pages each person can see.
--   * perms.fuel_off = ['claims'] turns Fuel Claims (own claims) off for a
--     person, also when the MJM Intranet Fuel icon would give it to them.
--   * fuel_off is part of the Fuel Manage settings, so a Fuel Manage admin
--     can save it (machinery_save_module_perms).
-- The other pages (Estate Fuel Record, Fleet Card Manage, Reports) are the
-- usual rights in perms; nothing else changes in the database.
-- =====================================================================

create or replace function public.machinery_module_sections(p_module text)
returns text[]
language sql immutable
as $$
  select case p_module
    when 'machinery' then array['work', 'machines', 'suppliers']
    when 'fuel'      then array['claims', 'usage', 'cards', 'report', 'fuel_record', 'approve_for', 'topup', 'topup_approve_for', 'fuel_role', 'fuel_limit', 'fuel_off']
    else array[]::text[] end;
$$;

-- The Intranet Fuel icon gives "own claims", unless User setting turned Fuel Claims off
create or replace function public.machinery_icon_perms(p_company uuid, p_user uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (select case when a.intranet_fuel and c.diesel_enabled
                  and not exists (select 1 from public.machinery_user_perms up
                                   where up.company_id = p_company and up.user_id = p_user
                                     and jsonb_typeof(up.perms -> 'fuel_off') = 'array'
                                     and (up.perms -> 'fuel_off') ? 'claims')
                 then '{"claims": ["view", "add", "edit", "delete"]}'::jsonb else '{}'::jsonb end
       from public.machinery_portal_admins a, public.machinery_companies c
      where a.user_id = p_user and c.id = p_company),
    '{}'::jsonb);
$$;
revoke all on function public.machinery_icon_perms(uuid, uuid) from public, anon;
grant execute on function public.machinery_icon_perms(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';

-- check: should be true
select 'fuel_off' = any (public.machinery_module_sections('fuel')) as page_access_ok;
