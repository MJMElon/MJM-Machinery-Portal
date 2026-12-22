-- Machinery Manage → Master setting → Benchmark: the standard time for each kind of work
-- (e.g. Service Request 48 h, Minor repair 72 h, Major repair 168 h). Kinds can be added,
-- renamed or removed. Each case is measured against one benchmark:
--   * the one chosen on the case (Work Manage → case → Benchmark), or else
--   * the first benchmark (lowest sort) set as the default for the case's type.
-- The Machinery Manage status dashboard shows the time a job has taken against it.
-- One list for all companies. Super admins and Machinery Manage admins (any company) may change it.
-- Run in Supabase (CMMS 2 project) → SQL Editor. Safe to run more than once.

create table if not exists public.machinery_benchmarks (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(btrim(name)) between 1 and 60),
  target_hours  numeric(8, 1) not null check (target_hours > 0),
  applies_to    text check (applies_to in ('service_request', 'repair_request')),  -- default for this case type
  sort          int not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists machinery_benchmarks_name_idx on public.machinery_benchmarks (lower(btrim(name)));

alter table public.machinery_benchmarks enable row level security;
revoke all on public.machinery_benchmarks from public, anon, authenticated;
grant select on public.machinery_benchmarks to authenticated;
drop policy if exists "benchmarks_read" on public.machinery_benchmarks;
create policy "benchmarks_read" on public.machinery_benchmarks for select to authenticated using (true);

alter table public.machinery_cases
  add column if not exists benchmark_id uuid references public.machinery_benchmarks (id) on delete set null;

-- May the caller change the benchmark list?
create or replace function public.machinery_benchmark_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.is_machinery_super_admin() or exists (
    select 1 from public.machinery_user_perms up
     where up.user_id = auth.uid()
       and jsonb_typeof(up.perms -> 'admin') = 'array'
       and (up.perms -> 'admin') ? 'machinery');
$$;
revoke all on function public.machinery_benchmark_admin() from public, anon;
grant execute on function public.machinery_benchmark_admin() to authenticated;

-- Save the whole list at once: p_rows = [{ id?, name, target_hours, applies_to? }] in the order shown.
-- Rows not in the list are removed (their cases fall back to the default of their type).
create or replace function public.machinery_save_benchmarks(p_rows jsonb)
returns setof public.machinery_benchmarks
language plpgsql security definer
set search_path = public
as $$
declare
  r jsonb;
  i int := 0;
  keep uuid[] := '{}';
  v_id uuid;
begin
  if not public.machinery_benchmark_admin() then
    raise exception 'Only a super admin or a Machinery Manage admin can change the benchmarks.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'bad list' using errcode = '22023';
  end if;
  -- ids in the list that are kept
  select coalesce(array_agg((x ->> 'id')::uuid), '{}') into keep
    from jsonb_array_elements(p_rows) x where nullif(x ->> 'id', '') is not null;
  delete from public.machinery_benchmarks where not (id = any (keep));
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_id := nullif(r ->> 'id', '')::uuid;
    if v_id is null then
      insert into public.machinery_benchmarks (name, target_hours, applies_to, sort)
      values (btrim(r ->> 'name'), (r ->> 'target_hours')::numeric, nullif(r ->> 'applies_to', ''), i);
    else
      update public.machinery_benchmarks
         set name = btrim(r ->> 'name'), target_hours = (r ->> 'target_hours')::numeric,
             applies_to = nullif(r ->> 'applies_to', ''), sort = i, updated_at = now()
       where id = v_id;
    end if;
  end loop;
  return query select * from public.machinery_benchmarks order by sort, name;
end $$;
revoke all on function public.machinery_save_benchmarks(jsonb) from public, anon;
grant execute on function public.machinery_save_benchmarks(jsonb) to authenticated;

-- Choose the benchmark of a case (null = the default of its type). Needs Work Manage edit access.
create or replace function public.machinery_set_case_benchmark(p_id uuid, p_benchmark uuid)
returns public.machinery_cases
language plpgsql security definer
set search_path = public
as $$
declare c public.machinery_cases;
begin
  if not coalesce(public.machinery_case_can(p_id, 'edit'), false) then
    raise exception 'You do not have edit access for this company.' using errcode = '42501';
  end if;
  update public.machinery_cases set benchmark_id = p_benchmark where id = p_id returning * into c;
  if c.id is null then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  return c;
end $$;
revoke all on function public.machinery_set_case_benchmark(uuid, uuid) from public, anon;
grant execute on function public.machinery_set_case_benchmark(uuid, uuid) to authenticated;

-- A first list to start from (only when there is none yet); change the hours in Master setting.
insert into public.machinery_benchmarks (name, target_hours, applies_to, sort)
select * from (values ('Service Request', 48.0, 'service_request', 1),
                      ('Minor repair',    72.0, 'repair_request',  2),
                      ('Major repair',   168.0, null,              3)) v(name, target_hours, applies_to, sort)
 where not exists (select 1 from public.machinery_benchmarks);

notify pgrst, 'reload schema';

select 'DONE - Benchmarks are ready (Machinery Manage → Master setting)' as result;
