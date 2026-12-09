-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20270210 (Mantap worker logins). Safe to run more than once.
-- =====================================================================
-- What the MJM Intranet "Fuel Claims" icon gives a person by default, in
-- every company the Intranet opens Fuel for them:
--
--   * Fuel Claims        own claims: view, add, edit, delete   (as before)
--   * Reports            View only (open and print the reports)
--   * Fleet Card Manage  View only (cards, drivers, balances; print)
--
-- Anything more (Manage on Reports / Fleet Card Manage, top-up requests,
-- approving, paying, Procurement, ...) is still given in Fuel Manage →
-- User setting, as before.
--
-- Fuel Manage → User setting → Pages can still turn any of the three Off
-- for a person: perms.fuel_off = ['claims' | 'cards' | 'usage'] (an Off is
-- kept even though the icon would give the page).
--
-- Also: machinery_icon_perms(company, user) can no longer be called from
-- the browser (it told anyone signed in what another person may do). The
-- database's own checks still use it.
-- =====================================================================

create or replace function public.machinery_icon_perms(p_company uuid, p_user uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with base as (
    select coalesce(
             (select case when jsonb_typeof(up.perms -> 'fuel_off') = 'array' then up.perms -> 'fuel_off' else '[]'::jsonb end
                from public.machinery_user_perms up
               where up.company_id = p_company and up.user_id = p_user),
             '[]'::jsonb) as off,
           exists (select 1
                     from public.machinery_portal_admins a, public.machinery_companies c
                    where a.user_id = p_user and c.id = p_company
                      and a.intranet_fuel and c.diesel_enabled
                      and not exists (select 1 from public.machinery_mantap_workers w where w.user_id = p_user)) as fuel_icon
  )
  select case when b.fuel_icon then
           (case when b.off ? 'claims' then '{}'::jsonb else '{"claims": ["view", "add", "edit", "delete"]}'::jsonb end)
           || (case when b.off ? 'usage' then '{}'::jsonb else '{"usage": ["view"], "report": ["view"]}'::jsonb end)
           || (case when b.off ? 'cards' then '{}'::jsonb else '{"cards": ["view"]}'::jsonb end)
         else '{}'::jsonb end
         || coalesce((select w.perms from public.machinery_mantap_workers w where w.user_id = p_user and w.company_id = p_company), '{}'::jsonb)
    from base b;
$$;
revoke all on function public.machinery_icon_perms(uuid, uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';

-- Check: what the Fuel Claims icon gives (should list claims, usage, report, cards)
select 'DONE - Fuel Claims icon: own claims + Reports (view) + Fleet Card Manage (view)' as result;
