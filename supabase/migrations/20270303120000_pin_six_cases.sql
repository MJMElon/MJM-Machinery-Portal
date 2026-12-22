-- =====================================================================
-- MJM Portal · Work Manage: up to 6 pinned cases per company (was 3).
-- Safe to run more than once.
-- How to run: Supabase dashboard → SQL Editor → paste this whole file → Run.
-- =====================================================================
create or replace function public.machinery_set_case_pinned(p_id uuid, p_pinned boolean)
returns public.machinery_cases
language plpgsql security definer
set search_path = public
as $$
declare
  c public.machinery_cases;
  co uuid;
  n int;
begin
  select * into c from public.machinery_cases where id = p_id;
  if c.id is null then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  co := public.machinery_company_of_number(c.wa_from);
  if not public.machinery_cmms_can(co, 'edit') then
    raise exception 'You do not have edit access for this company.' using errcode = '42501';
  end if;
  if p_pinned and c.pinned_at is null then
    select count(*) into n from public.machinery_cases x
     where x.pinned_at is not null and x.status = 'pending'
       and public.machinery_company_of_number(x.wa_from) is not distinct from co;
    if n >= 6 then
      raise exception 'Only 6 cases can be pinned. Unpin one first.' using errcode = '22023';
    end if;
  end if;
  update public.machinery_cases
     set pinned_at = case when p_pinned then coalesce(pinned_at, now()) else null end
   where id = p_id
  returning * into c;
  return c;
end $$;
revoke all on function public.machinery_set_case_pinned(uuid, boolean) from public, anon;
grant execute on function public.machinery_set_case_pinned(uuid, boolean) to authenticated;

select 'pin six cases' as check, position('n >= 6' in pg_get_functiondef('public.machinery_set_case_pinned(uuid,boolean)'::regprocedure)) > 0 as ok;
