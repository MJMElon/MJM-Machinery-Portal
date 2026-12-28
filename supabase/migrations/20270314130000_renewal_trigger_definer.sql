-- Renewals could not be saved from the screen: "permission denied for function machinery_apply_renewal".
--
-- machinery_apply_renewal (copies the latest renewal onto the machine profile) is callable only by
-- postgres / service_role. The renewal triggers ran as the signed-in user, so their call to it was
-- refused and the whole save failed. The triggers now run as their owner (security definer); who may
-- add, change or delete a renewal is still decided by the renewals table's own row-level security,
-- and machinery_apply_renewal itself stays closed to direct calls.

alter function public.machinery_renewal_after() security definer set search_path = public;
alter function public.machinery_renewal_changed() security definer set search_path = public;
revoke all on function public.machinery_renewal_after() from public, anon, authenticated;
revoke all on function public.machinery_renewal_changed() from public, anon, authenticated;
