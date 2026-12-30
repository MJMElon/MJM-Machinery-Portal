-- Fuel claims for another person, also when EDITING one's own claim (draft, pending or recorded):
-- the Name list moves the claim to the chosen person; its status stays. Same rights as for a new
-- claim (User Access → Fuel Claims → Submit claims for another person, and its names).

-- The claim guard: the hand-over may move a draft, pending or recorded claim (was: drafts only).
do $patch$
declare
  src text := pg_get_functiondef('public.machinery_diesel_claims_guard()'::regprocedure);
  old_part text := E'and new.company_id = old.company_id and old.status = ''draft'' then';
  new_part text := E'and new.company_id = old.company_id and old.status in (''draft'', ''pending'', ''recorded'') then';
begin
  if position(new_part in src) > 0 then
    return; -- already done
  end if;
  if position(old_part in src) = 0 then
    raise exception 'machinery_diesel_claims_guard is not as expected; nothing changed.';
  end if;
  execute replace(src, old_part, new_part);
end $patch$;

create or replace function public.machinery_claim_hand_over(p_claim uuid, p_user uuid, p_submit boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare
  c public.machinery_diesel_claims;
  v_only jsonb;
begin
  select * into c from public.machinery_diesel_claims where id = p_claim;
  if c.id is null or c.claimant_id is distinct from auth.uid() or c.status not in ('draft', 'pending', 'recorded') or c.cancelled_at is not null then
    raise exception 'Only your own draft, pending or recorded claim can be moved to another person.' using errcode = '42501';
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

select 'move claim to another person on edit' as check,
       position('''pending'', ''recorded''' in pg_get_functiondef('public.machinery_diesel_claims_guard()'::regprocedure)) > 0
       and position('''pending'', ''recorded''' in pg_get_functiondef('public.machinery_claim_hand_over(uuid,uuid,boolean)'::regprocedure)) > 0 as ok;
