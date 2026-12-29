-- Fuel Claims: an admin submits a claim FOR another person, e.g. for a driver who is not there.
-- The New fuel claim form shows the user's own name first; a super admin, or a Fuel Manage admin
-- when Fuel Manage → System setting → "Admins may submit claims for another person" is on, can
-- choose another person. The claim is saved as the admin's draft with its receipts, then handed
-- over (machinery_claim_hand_over): it becomes that person's claim (and is submitted).

alter table public.machinery_companies add column if not exists diesel_claim_for_others boolean not null default false;

-- System setting switch (Fuel Manage admins of the company, super admins)
create or replace function public.machinery_set_claim_for_others(p_company uuid, p_on boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.machinery_module_admin(p_company, 'fuel') then
    raise exception 'Only a Fuel Manage admin can change this setting.' using errcode = '42501';
  end if;
  update public.machinery_companies set diesel_claim_for_others = coalesce(p_on, false) where id = p_company;
end $function$;
revoke all on function public.machinery_set_claim_for_others(uuid, boolean) from public, anon;
grant execute on function public.machinery_set_claim_for_others(uuid, boolean) to authenticated;

-- The claim guard lets the hand-over (and only it) change the claimant of a draft.
do $patch$
declare
  src text := pg_get_functiondef('public.machinery_diesel_claims_guard()'::regprocedure);
  old_part text := E'  if new.claimant_id <> old.claimant_id or new.company_id <> old.company_id then\n    raise exception ''The claimant and company of a claim cannot be changed.''';
  new_part text := E'  -- machinery_claim_hand_over: an admin\'s draft becomes another person\'s claim\n'
    || E'  if current_setting(''machinery.claim_handover'', true) = ''on'' and new.company_id = old.company_id and old.status = ''draft'' then\n'
    || E'    return new;\n  end if;\n' || old_part;
begin
  if position('machinery.claim_handover' in src) > 0 then
    return; -- already patched
  end if;
  if position(old_part in src) = 0 then
    raise exception 'machinery_diesel_claims_guard is not as expected; nothing changed.';
  end if;
  execute replace(src, old_part, new_part);
end $patch$;

-- Hand a new claim over to the person it is for, and submit it (p_submit) or leave it their draft.
create or replace function public.machinery_claim_hand_over(p_claim uuid, p_user uuid, p_submit boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare
  c public.machinery_diesel_claims;
begin
  select * into c from public.machinery_diesel_claims where id = p_claim;
  if c.id is null or c.claimant_id is distinct from auth.uid() or c.status <> 'draft' then
    raise exception 'Only your own new claim can be submitted for another person.' using errcode = '42501';
  end if;
  if not (public.is_machinery_super_admin()
          or (public.machinery_module_admin(c.company_id, 'fuel')
              and (select diesel_claim_for_others from public.machinery_companies where id = c.company_id))) then
    raise exception 'You may not submit claims for another person (Fuel Manage → System setting).' using errcode = '42501';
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
revoke all on function public.machinery_claim_hand_over(uuid, uuid, boolean) from public, anon;
grant execute on function public.machinery_claim_hand_over(uuid, uuid, boolean) to authenticated;

select 'claim for another person' as check,
       to_regprocedure('public.machinery_claim_hand_over(uuid,uuid,boolean)') is not null
       and position('machinery.claim_handover' in pg_get_functiondef('public.machinery_diesel_claims_guard()'::regprocedure)) > 0
       and exists (select 1 from information_schema.columns where table_name = 'machinery_companies' and column_name = 'diesel_claim_for_others') as ok;
