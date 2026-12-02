-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp                          <<<
-- Needs 20270108. Safe to run more than once.
-- =====================================================================
-- A person moved to another company keeps their name on this company's
-- past records. machinery_diesel_people(company) also lists people who
-- are no longer in the company but appear in its records (fleet card
-- drivers, fuel claims, fleet card fill-ups), with has_access = false,
-- so the pages show their name instead of "Unknown user". They are not
-- offered as new drivers (only has_access people are).
-- =====================================================================
create or replace function public.machinery_diesel_people(p_company uuid)
returns table (user_id uuid, email text, full_name text, is_super_admin boolean, has_access boolean, is_admin boolean, can_claim boolean, can_report boolean)
language sql
stable
security definer
set search_path = public
as $$
  select a.user_id, a.email, a.full_name, a.is_super_admin,
         in_co and ((up.user_id is not null and jsonb_array_length(coalesce(up.perms -> 'claims', '[]'::jsonb)) > 0)
           or jsonb_array_length(coalesce(public.machinery_icon_perms(p_company, a.user_id) -> 'claims', '[]'::jsonb)) > 0) as has_access,
         in_co and coalesce((up.perms -> 'claims') ? 'approve', false),
         in_co and (coalesce((up.perms -> 'claims') ? 'add', false) or coalesce((public.machinery_icon_perms(p_company, a.user_id) -> 'claims') ? 'add', false)),
         in_co and coalesce((up.perms -> 'report') ? 'view', false)
    from public.machinery_portal_admins a
    left join public.machinery_user_perms up on up.user_id = a.user_id and up.company_id = p_company
    cross join lateral (
      select (not public.machinery_scope_on('fuel')
              or exists (select 1 from public.machinery_user_companies uc
                          where uc.user_id = a.user_id and uc.company_id = p_company and uc.module = 'fuel')) as in_co
    ) s
   where (public.machinery_diesel_can(p_company, 'report') or public.machinery_diesel_can(p_company, 'admin')
          or public.machinery_can(p_company, 'usage', 'view') or public.machinery_can(p_company, 'cards', 'view'))
     and (in_co
          -- no longer in the company, but on its records
          or exists (select 1 from public.machinery_diesel_cards c
                      where c.company_id = p_company and (c.driver_id = a.user_id or a.user_id = any (coalesce(c.driver_ids, '{}'))))
          or exists (select 1 from public.machinery_diesel_claims cl where cl.company_id = p_company and cl.claimant_id = a.user_id)
          or exists (select 1 from public.machinery_diesel_card_usage u where u.company_id = p_company and u.driver_id = a.user_id))
   order by coalesce(a.full_name, a.email);
$$;

notify pgrst, 'reload schema';

select count(*) as people_listed from public.machinery_portal_admins;
