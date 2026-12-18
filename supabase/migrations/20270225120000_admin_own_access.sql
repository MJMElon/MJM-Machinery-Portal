-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- User Access: a module admin may also change their OWN access in the module
-- they are admin of (before, only another admin or a super admin could).
-- Still only inside their own module: a Fuel Manage admin cannot give
-- themselves Machinery Manage rights, and nobody can make themselves super admin.

create or replace function public.machinery_save_module_perms(p_company uuid, p_user uuid, p_module text, p_perms jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  cur jsonb;
  k text;
  admins jsonb;
  secs text[] := public.machinery_module_sections(p_module);
begin
  if array_length(secs, 1) is null then
    raise exception 'Unknown module %', p_module using errcode = '22023';
  end if;
  if not public.machinery_module_admin(p_company, p_module) then
    raise exception 'Only an admin of this module can change its user access.' using errcode = '42501';
  end if;
  select perms into cur from public.machinery_user_perms where company_id = p_company and user_id = p_user;
  cur := coalesce(cur, '{}'::jsonb);
  foreach k in array secs loop
    cur := cur - k;
    if jsonb_typeof(p_perms -> k) = 'array' and (jsonb_array_length(p_perms -> k) > 0 or k = 'approve_for') then
      cur := cur || jsonb_build_object(k, p_perms -> k);
    end if;
  end loop;
  if p_module = 'fuel' and not coalesce((cur -> 'claims') ? 'approve', false) then
    cur := cur - 'approve_for';
  end if;
  if p_module = 'fuel' and not coalesce((cur -> 'topup') ? 'approve', false) then
    cur := cur - 'topup_approve_for';
  end if;
  -- the admin flag of this module
  admins := coalesce((select jsonb_agg(x) from jsonb_array_elements_text(coalesce(cur -> 'admin', '[]'::jsonb)) x where x <> p_module), '[]'::jsonb);
  if coalesce((p_perms -> 'admin') ? p_module, false) then
    admins := admins || to_jsonb(p_module);
  end if;
  cur := cur - 'admin';
  if jsonb_array_length(admins) > 0 then
    cur := cur || jsonb_build_object('admin', admins);
  end if;
  insert into public.machinery_user_perms (company_id, user_id, perms)
  values (p_company, p_user, cur)
  on conflict (company_id, user_id) do update set perms = excluded.perms;
  return cur;
end $function$;
