-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- A SUPER ADMIN may approve / reject their own fuel claim.
--
-- Until now nobody could approve their own claim, super admins included, so
-- a super admin's claim waited for another approver. Super admins already
-- may mark their own claim paid and approve their own top-up request; this
-- makes claim approval the same. Everybody else still cannot approve their
-- own claim.
--
-- The rule lives in machinery_diesel_claims_guard(). Only that one condition
-- is changed, in the function as it is in the database now (so nothing else
-- in it is touched).
-- =====================================================================

do $$
declare
  v_def text := pg_get_functiondef('public.machinery_diesel_claims_guard()'::regprocedure);
  v_new text;
begin
  if v_def ~ 'old\.claimant_id = auth\.uid\(\) and not public\.is_machinery_super_admin\(\) then\s+raise exception ''You cannot approve or reject your own claim' then
    raise notice 'Already done: a super admin may approve their own claim.';
    return;
  end if;
  v_new := regexp_replace(
    v_def,
    'if old\.claimant_id = auth\.uid\(\) then(\s+raise exception ''You cannot approve or reject your own claim)',
    'if old.claimant_id = auth.uid() and not public.is_machinery_super_admin() then\1');
  if v_new = v_def then
    raise exception 'The own-claim rule was not found in machinery_diesel_claims_guard(): nothing changed. Send this message to the developer.';
  end if;
  execute v_new;
end $$;

notify pgrst, 'reload schema';

-- Check: true = a super admin may now approve their own claim
select pg_get_functiondef('public.machinery_diesel_claims_guard()'::regprocedure)
       ~ 'old\.claimant_id = auth\.uid\(\) and not public\.is_machinery_super_admin\(\) then\s+raise exception ''You cannot approve or reject your own claim' as super_admin_may_approve_own_claim;
