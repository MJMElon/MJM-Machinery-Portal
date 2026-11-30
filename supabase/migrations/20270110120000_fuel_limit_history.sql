-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Fuel limit (Litre / month) history. Safe to run more than once.
-- =====================================================================
-- Fuel Manage → User setting keeps one number per person: the fuel limit
-- in litres PER MONTH (perms.fuel_limit = [litres]). A report of an older
-- month must show the limit that applied in THAT month, not today's.
--  - machinery_fuel_limits: one row per person per month the limit changed
--    (from_month = the 1st of that month; litres null = no limit from then).
--    The limit of a month = the newest row dated on or before that month.
--  - Filled by a trigger whenever the limit in User setting changes: the new
--    number counts from the month of the change; earlier months keep theirs.
--  - Limits already set today are taken as "always" (no older history exists).

create table if not exists public.machinery_fuel_limits (
  company_id uuid not null references public.machinery_companies (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  from_month date not null check (from_month = date_trunc('month', from_month)::date),
  litres     numeric(10, 2) check (litres is null or litres >= 0),
  set_by     uuid,
  set_at     timestamptz not null default now(),
  primary key (company_id, user_id, from_month)
);

alter table public.machinery_fuel_limits enable row level security;
revoke all on public.machinery_fuel_limits from public, anon, authenticated;
grant select on public.machinery_fuel_limits to authenticated; -- written only by the trigger below
drop policy if exists "fuel_limits_read" on public.machinery_fuel_limits;
create policy "fuel_limits_read" on public.machinery_fuel_limits
  for select to authenticated
  using (user_id = (select auth.uid())
         or public.is_machinery_super_admin()
         or public.machinery_can(company_id, 'usage', 'view')
         or public.machinery_can(company_id, 'report', 'view'));

-- The number in perms.fuel_limit (null when there is none / it is not a number)
create or replace function public.machinery_perms_fuel_limit(p_perms jsonb)
returns numeric
language sql immutable
as $$
  select case when (p_perms -> 'fuel_limit' ->> 0) ~ '^\d+(\.\d+)?$' then round((p_perms -> 'fuel_limit' ->> 0)::numeric, 2) end;
$$;

create or replace function public.machinery_fuel_limit_log()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old numeric := case when tg_op = 'UPDATE' then public.machinery_perms_fuel_limit(old.perms) end;
  v_new numeric := case when tg_op = 'DELETE' then null else public.machinery_perms_fuel_limit(new.perms) end;
  r     record  := case when tg_op = 'DELETE' then old else new end;
begin
  if tg_op = 'DELETE' then v_old := public.machinery_perms_fuel_limit(old.perms); end if;
  if v_new is distinct from v_old
     -- the person's rows go with the company / the user: nothing to write then
     and exists (select 1 from public.machinery_companies c where c.id = r.company_id)
     and exists (select 1 from auth.users u where u.id = r.user_id) then
    insert into public.machinery_fuel_limits (company_id, user_id, from_month, litres, set_by)
    values (r.company_id, r.user_id, date_trunc('month', now() at time zone 'Asia/Kuala_Lumpur')::date, v_new, auth.uid())
    on conflict (company_id, user_id, from_month)
      do update set litres = excluded.litres, set_by = excluded.set_by, set_at = now();
  end if;
  return null;
end $$;
revoke all on function public.machinery_fuel_limit_log() from public, anon, authenticated;

drop trigger if exists machinery_user_perms_fuel_limit on public.machinery_user_perms;
create trigger machinery_user_perms_fuel_limit
  after insert or update of perms or delete on public.machinery_user_perms
  for each row execute function public.machinery_fuel_limit_log();

-- Limits already set: taken as always in force (only for people with no history yet)
insert into public.machinery_fuel_limits (company_id, user_id, from_month, litres)
select up.company_id, up.user_id, date '2000-01-01', public.machinery_perms_fuel_limit(up.perms)
  from public.machinery_user_perms up
 where public.machinery_perms_fuel_limit(up.perms) is not null
   and not exists (select 1 from public.machinery_fuel_limits f where f.company_id = up.company_id and f.user_id = up.user_id);

notify pgrst, 'reload schema';

-- Check: one row per person with a limit
select count(distinct (company_id, user_id)) as people_with_a_limit, count(*) filter (where from_month > date '2000-01-01') as changes_since_then
  from public.machinery_fuel_limits;
