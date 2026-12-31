-- A fuel claim moved to another person (machinery_claim_hand_over) is matched with Fuel Records
-- again: the matching goes by the claimant's fleet card and fill-ups, so a claim keyed under the
-- helper and then moved stayed unmatched ("New record"; orange in Fuel Records).
create or replace function public.machinery_claim_hand_over(p_claim uuid, p_user uuid, p_submit boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare
  c public.machinery_diesel_claims;
  v_only jsonb;
  r record;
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
  -- match its fleet card rows with Fuel Records again, now by the new claimant's card / fill-ups
  update public.machinery_diesel_card_usage u set claim_line_id = null
   where u.claim_line_id in (select l.id from public.machinery_diesel_claim_lines l where l.claim_id = p_claim);
  for r in select l.id from public.machinery_diesel_claim_lines l where l.claim_id = p_claim order by l.line_no loop
    perform public.machinery_pair_line(r.id);
  end loop;
end $function$;

-- Claims already moved: match their unmatched fleet card rows now (same matching as a new claim;
-- a Fuel Records row already matched to another claim is left as it is).
do $repair$
declare r record;
begin
  for r in
    select l.id from public.machinery_diesel_claim_lines l
      join public.machinery_diesel_claims c on c.id = l.claim_id
     where l.payment = 'fleet_card' and l.line_kind = 'fill' and c.status not in ('draft', 'rejected')
       and not exists (select 1 from public.machinery_diesel_card_usage u where u.claim_line_id = l.id)
     order by c.created_at, l.line_no
  loop
    perform public.machinery_pair_line(r.id);
  end loop;
end $repair$;

select 'claim matched after a move' as check,
       position('machinery_pair_line' in pg_get_functiondef('public.machinery_claim_hand_over(uuid,uuid,boolean)'::regprocedure)) > 0 as ok,
       (select count(*) from public.machinery_diesel_claim_lines l join public.machinery_diesel_claims c on c.id = l.claim_id
         where c.claim_no = 16 and c.company_id = 'e776f9de-5f0e-4951-8609-2590d06a6b49'
           and exists (select 1 from public.machinery_diesel_card_usage u where u.claim_line_id = l.id)) as claim_016_rows_matched;
