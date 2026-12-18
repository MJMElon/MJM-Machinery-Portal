-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- Worker CMMS setting goes into CMMS 2 User Access: section "worker_setting"
-- (view / edit) under Machinery Manage. Super admins and Machinery Manage
-- admins can give it to a person; that person (and super admins) can then
-- change which system opens which Worker CMMS module.
-- The setting is ONE for every company, so having the tick in any company
-- is enough to change it.

-- 1. User Access can save the new section (the Machinery Manage list).
create or replace function public.machinery_module_sections(p_module text)
 returns text[]
 language sql
 immutable
as $function$
  select case p_module
    when 'machinery' then array['work', 'machines', 'suppliers', 'records', 'worker_setting']
    when 'fuel'      then array['claims', 'usage', 'cards', 'report', 'fuel_record', 'approve_for', 'topup', 'topup_approve_for', 'fuel_role', 'fuel_limit', 'fuel_off']
    else array[]::text[] end;
$function$;

-- 2. It belongs to Machinery Manage (cmms), as work / machines / suppliers / records.
create or replace function public.machinery_section_module(p_section text)
 returns text
 language sql
 immutable
as $function$
  select case
    when p_section in ('work', 'machines', 'suppliers', 'records', 'worker_setting') then 'cmms'
    when p_section in ('claims', 'usage', 'cards', 'report', 'fuel_record', 'topup') then 'fuel'
    else null end;
$function$;

-- 3. A person's own rights: not shown where they have no Machinery Manage.
create or replace function public.machinery_my_perms(p_company uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v jsonb := '{}'::jsonb; k text; icon jsonb; cmms_ok boolean; fuel_ok boolean;
begin
  select up.perms into v from public.machinery_user_perms up where up.company_id = p_company and up.user_id = auth.uid();
  v := coalesce(v, '{}'::jsonb);
  icon := public.machinery_icon_perms(p_company, auth.uid());
  for k in select jsonb_object_keys(icon) loop
    v := jsonb_set(v, array[k], (select coalesce(jsonb_agg(distinct x), '[]'::jsonb)
                                   from (select jsonb_array_elements(coalesce(v -> k, '[]'::jsonb) || (icon -> k)) x) s));
  end loop;
  if public.is_machinery_super_admin() then
    return v;
  end if;
  cmms_ok := public.machinery_in_company(p_company, 'cmms');
  fuel_ok := public.machinery_in_company(p_company, 'fuel');
  if not cmms_ok then
    v := v - 'work' - 'machines' - 'suppliers' - 'records' - 'worker_setting';
    v := jsonb_set(v, '{admin}', coalesce((select jsonb_agg(x) from jsonb_array_elements_text(coalesce(v -> 'admin', '[]'::jsonb)) x where x <> 'machinery'), '[]'::jsonb));
  end if;
  if not fuel_ok then
    v := v - 'claims' - 'usage' - 'cards' - 'report' - 'fuel_record' - 'topup' - 'approve_for' - 'topup_approve_for';
    v := jsonb_set(v, '{admin}', coalesce((select jsonb_agg(x) from jsonb_array_elements_text(coalesce(v -> 'admin', '[]'::jsonb)) x where x <> 'fuel'), '[]'::jsonb));
  end if;
  if jsonb_array_length(coalesce(v -> 'admin', '[]'::jsonb)) = 0 then
    v := v - 'admin';
  end if;
  return v;
end $function$;

-- 4. Who may change the setting: super admins, and anyone with the tick in a company of theirs.
create or replace function public.machinery_worker_setting_admin()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select public.is_machinery_super_admin()
      or exists (select 1 from public.machinery_user_perms up
                  where up.user_id = auth.uid()
                    and (up.perms -> 'worker_setting') ? 'edit'
                    and public.machinery_can(up.company_id, 'worker_setting', 'edit'));
$function$;
grant execute on function public.machinery_worker_setting_admin() to authenticated;

drop policy if exists machinery_worker_systems_write on public.machinery_worker_systems;
create policy machinery_worker_systems_write on public.machinery_worker_systems
  for all to authenticated
  using (public.machinery_worker_setting_admin())
  with check (public.machinery_worker_setting_admin());

notify pgrst, 'reload schema';
