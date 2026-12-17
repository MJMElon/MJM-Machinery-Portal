-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- Machinery Manage → Machinery Record: its own access ("records": view).
-- 1. User Access can save it (a module's sections list).
-- 2. It goes with the company's Machinery Manage (like work / machines / suppliers).
-- 3. Everyone who may view Machinery Profile may view Machinery Record.

create or replace function public.machinery_module_sections(p_module text)
 returns text[]
 language sql
 immutable
as $function$
  select case p_module
    when 'machinery' then array['work', 'machines', 'suppliers', 'records']
    when 'fuel'      then array['claims', 'usage', 'cards', 'report', 'fuel_record', 'approve_for', 'topup', 'topup_approve_for', 'fuel_role', 'fuel_limit', 'fuel_off']
    else array[]::text[] end;
$function$;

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
    v := v - 'work' - 'machines' - 'suppliers' - 'records';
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

update public.machinery_user_perms
   set perms = perms || '{"records": ["view"]}'::jsonb
 where coalesce(perms -> 'machines', '[]'::jsonb) ? 'view'
   and not coalesce(perms -> 'records', '[]'::jsonb) ? 'view';

notify pgrst, 'reload schema';

-- Check: people who may now view Machinery Record
select count(*) as records_viewers from public.machinery_user_perms where perms -> 'records' ? 'view';
