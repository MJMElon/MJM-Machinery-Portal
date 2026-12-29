-- Fuel Claims: change whose claim it is (the claimant), e.g. a claim keyed under the wrong person.
-- Allowed with the User Access tick "Change claimant" (Fuel Claims → claimant), and always for
-- super admins (machinery_can). The new claimant must be one of the company's Fuel Manage people.
create or replace function public.machinery_set_claim_claimant(p_claim uuid, p_user uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path to 'public' as $function$
declare
  c public.machinery_diesel_claims;
begin
  select * into c from public.machinery_diesel_claims where id = p_claim;
  if c.id is null then
    raise exception 'Claim not found.' using errcode = '22023';
  end if;
  if not public.machinery_can(c.company_id, 'claims', 'claimant') then
    raise exception 'You may not change the claimant. Ask your admin for "Change claimant" in User Access.' using errcode = '42501';
  end if;
  if p_user is null then
    raise exception 'Choose the person.' using errcode = '22023';
  end if;
  if c.claimant_id is not distinct from p_user then
    return;
  end if;
  if not exists (select 1 from public.machinery_diesel_people(c.company_id) p where p.user_id = p_user) then
    raise exception 'This person is not one of the company''s Fuel Manage users.' using errcode = '22023';
  end if;
  update public.machinery_diesel_claims set claimant_id = p_user, updated_at = now() where id = p_claim;
end $function$;

revoke all on function public.machinery_set_claim_claimant(uuid, uuid, text) from public;
grant execute on function public.machinery_set_claim_claimant(uuid, uuid, text) to authenticated;

select 'change claimant' as check,
       to_regprocedure('public.machinery_set_claim_claimant(uuid,uuid,text)') is not null as ok;
