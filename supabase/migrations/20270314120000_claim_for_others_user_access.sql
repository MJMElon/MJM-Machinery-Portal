-- Fuel claims for another person: allowed by CMMS 2 User Access → Fuel Manage → Fuel Claims →
-- "Submit claims for another person" (claims: for_others), and always for super admins
-- (machinery_can). It replaces the Fuel Manage → System setting switch (its column is left unused).
create or replace function public.machinery_claim_hand_over(p_claim uuid, p_user uuid, p_submit boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare
  c public.machinery_diesel_claims;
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
  if not exists (select 1 from public.machinery_diesel_people(c.company_id) p where p.user_id = p_user) then
    raise exception 'This person is not one of the company''s Fuel Manage users.' using errcode = '22023';
  end if;
  perform set_config('machinery.claim_handover', 'on', true);
  update public.machinery_diesel_claims
     set claimant_id = p_user, status = case when p_submit then 'pending' else status end
   where id = p_claim;
  perform set_config('machinery.claim_handover', 'off', true);
end $function$;

select 'claim for others in user access' as check,
       position('for_others' in pg_get_functiondef('public.machinery_claim_hand_over(uuid,uuid,boolean)'::regprocedure)) > 0 as ok;
