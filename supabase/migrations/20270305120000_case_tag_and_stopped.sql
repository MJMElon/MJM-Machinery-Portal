-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- Work Manage, case window: a tag per case (Service / Minor / Major), and
-- "Machine stopped? Yes / No" changed from the window.

alter table public.machinery_cases add column if not exists work_tag text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'machinery_cases_work_tag_check') then
    alter table public.machinery_cases add constraint machinery_cases_work_tag_check check (work_tag in ('service', 'minor', 'major'));
  end if;
end $$;

create or replace function public.machinery_set_case_tag(p_id uuid, p_tag text)
returns public.machinery_cases
language plpgsql security definer
set search_path = public
as $$
declare c public.machinery_cases;
begin
  if not coalesce(public.machinery_case_can(p_id, 'edit'), false) then
    raise exception 'You do not have edit access for this company.' using errcode = '42501';
  end if;
  if p_tag is not null and p_tag not in ('service', 'minor', 'major') then
    raise exception 'The tag is Service, Minor or Major.' using errcode = '22023';
  end if;
  update public.machinery_cases set work_tag = p_tag where id = p_id returning * into c;
  if c.id is null then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  return c;
end $$;
revoke all on function public.machinery_set_case_tag(uuid, text) from public, anon;
grant execute on function public.machinery_set_case_tag(uuid, text) to authenticated;

-- Yes: the machine counts as down from the day it was reported (unless a day is already there).
create or replace function public.machinery_set_case_stopped(p_id uuid, p_stopped boolean)
returns public.machinery_cases
language plpgsql security definer
set search_path = public
as $$
declare c public.machinery_cases;
begin
  if not coalesce(public.machinery_case_can(p_id, 'edit'), false) then
    raise exception 'You do not have edit access for this company.' using errcode = '42501';
  end if;
  update public.machinery_cases
     set machine_stopped = coalesce(p_stopped, false),
         stopped_from = case when coalesce(p_stopped, false) then coalesce(stopped_from, (opened_at at time zone 'Asia/Kuala_Lumpur')::date) else stopped_from end
   where id = p_id returning * into c;
  if c.id is null then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  return c;
end $$;
revoke all on function public.machinery_set_case_stopped(uuid, boolean) from public, anon;
grant execute on function public.machinery_set_case_stopped(uuid, boolean) to authenticated;
