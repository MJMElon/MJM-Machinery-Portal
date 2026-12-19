-- Worker CMMS: a person with NO answer kept yet for a system (machinery_worker_rights has
-- no row for them and that system) gets the modules the system opens, not nothing.
-- The rows are written when the person comes through that system's own link (mantap-login,
-- worker-cmms-check). Somebody already signed in to Worker CMMS from another system (the
-- phone keeps one CMMS 2 sign-in) had no row for this one, and Diesel read "No access"
-- although the system had it switched on. An answer that WAS kept (on or off) still decides.
create or replace function public.machinery_worker_access(p_company uuid, p_system text default 'cmms')
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare
  w_company uuid; w_perms jsonb; v_own boolean := false; v_fuel boolean; v_service boolean;
begin
  if auth.uid() is null then
    return jsonb_build_object('access', false);
  end if;
  if public.is_machinery_super_admin() then
    return jsonb_build_object('access', true, 'fuel', true, 'service', true, 'by', 'super');
  end if;
  select company_id, perms into w_company, w_perms from public.machinery_mantap_workers where user_id = auth.uid();
  if found then
    return jsonb_build_object('access', w_company = p_company,
      'fuel', coalesce((w_perms -> 'fuel_record') ? 'add', false),
      'service', coalesce((w_perms -> 'work') ? 'add', false), 'by', 'mantap');
  end if;
  if not (public.machinery_in_company(p_company) and exists (
      select 1 from public.machinery_user_perms up
       where up.user_id = auth.uid() and up.company_id = p_company and (up.perms -> 'worker') ? 'view')) then
    return jsonb_build_object('access', false);
  end if;
  select s.user_setting into v_own from public.machinery_worker_systems s where s.key = p_system;
  if coalesce(v_own, false) then
    select r.fuel, r.service into v_fuel, v_service from public.machinery_worker_rights r where r.user_id = auth.uid() and r.system = p_system;
    if not found then
      return jsonb_build_object('access', true, 'fuel', true, 'service', true, 'by', p_system || ':unasked');
    end if;
    return jsonb_build_object('access', true, 'fuel', coalesce(v_fuel, false), 'service', coalesce(v_service, false), 'by', p_system);
  end if;
  return jsonb_build_object('access', true, 'fuel', true, 'service', true, 'by', 'system');
end $function$;

select 'worker access: no kept answer reads as open' as check,
       position('unasked' in pg_get_functiondef('public.machinery_worker_access(uuid,text)'::regprocedure)) > 0 as ok;
