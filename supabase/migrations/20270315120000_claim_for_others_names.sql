-- Fuel claims for another person, limited to named people: User Access → Fuel Claims →
-- "Submit claims for another person" + the names ticked under it (perms.for_others_for).
-- No names ticked = anyone of the company. Super admins: anyone.

-- Fuel Manage admins save the list with the rest of the module (machinery_save_module_perms)
create or replace function public.machinery_module_sections(p_module text)
 returns text[]
 language sql
 immutable
as $function$
  select case p_module
    when 'machinery' then array['work', 'machines', 'suppliers', 'records', 'worker_setting', 'worker', 'machtrek', 'piece_rate']
    when 'fuel'      then array['claims', 'usage', 'cards', 'report', 'fuel_record', 'approve_for', 'topup', 'topup_approve_for', 'fuel_role', 'fuel_limit', 'fuel_off', 'for_others_for']
    else array[]::text[] end;
$function$;

create or replace function public.machinery_claim_hand_over(p_claim uuid, p_user uuid, p_submit boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare
  c public.machinery_diesel_claims;
  v_only jsonb;
begin
  select * into c from public.machinery_diesel_claims where id = p_claim;
  if c.id is null or c.claimant_id is distinct from auth.uid() or c.status <> 'draft' then
    raise exception 'Only your own new claim can be submitted for another person.' using errcode = '42501';
  end if;
  if not public.machinery_can(c.company_id, 'claims', 'for_others') then
    raise exception 'You may not submit claims for another person. Ask your admin for "Submit claims for another person" in User Access.' using errcode = '42501';
  end if;
  if p_user is null or p_user = auth.uid() then
    return;
  end if;
  if not public.is_machinery_super_admin() then
    select up.perms -> 'for_others_for' into v_only
      from public.machinery_user_perms up where up.company_id = c.company_id and up.user_id = auth.uid();
    if jsonb_typeof(v_only) = 'array' and jsonb_array_length(v_only) > 0 and not (v_only ? p_user::text) then
      raise exception 'You may submit claims only for the people named for you in User Access.' using errcode = '42501';
    end if;
  end if;
  if not exists (select 1 from public.machinery_diesel_people(c.company_id) p where p.user_id = p_user) then
    raise exception 'This person is not one of the company''s Fuel Manage users.' using errcode = '22023';
  end if;
  perform set_config('machinery.claim_handover', 'on', true);
  update public.machinery_diesel_claims
     set claimant_id = p_user, status = case when p_submit then 'pending' else status end
   where id = p_claim;
  perform set_config('machinery.claim_handover', 'off', true);
end $function$;

select 'claim for named people' as check,
       'for_others_for' = any (public.machinery_module_sections('fuel'))
       and position('for_others_for' in pg_get_functiondef('public.machinery_claim_hand_over(uuid,uuid,boolean)'::regprocedure)) > 0 as ok;
