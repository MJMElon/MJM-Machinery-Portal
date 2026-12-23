-- Master Setting → Machinery type is kept per company: each company has its own list of
-- types, brands and models (they differ from company to company), filled from that company's
-- own machines. A rename is carried over to that company's machines only.
--   machinery_machine_catalogs            one row per company: [{ type, brands: [{ name, models: [] }] }]
--   machinery_catalog_fill(p_company)     adds what the company's machines already carry (nothing removed)
--   machinery_save_machine_catalog(p_company, p_value, p_renames)
-- Read: anyone in the company. Change: super admins and Machinery Manage admins who are in it.
-- The earlier shared list (machinery_master_settings 'machine_catalog') is no longer read.
-- Run in Supabase (CMMS 2 project). Safe to run more than once.
create table if not exists public.machinery_machine_catalogs (
  company_id uuid primary key references public.machinery_companies (id) on delete cascade,
  value      jsonb not null default '[]',
  updated_at timestamptz not null default now()
);
alter table public.machinery_machine_catalogs enable row level security;
revoke all on public.machinery_machine_catalogs from public, anon, authenticated;
grant select on public.machinery_machine_catalogs to authenticated;
drop policy if exists "machine_catalogs_read" on public.machinery_machine_catalogs;
create policy "machine_catalogs_read" on public.machinery_machine_catalogs for select to authenticated
  using (public.machinery_in_company(company_id));

drop function if exists public.machinery_catalog_fill();
drop function if exists public.machinery_save_machine_catalog(jsonb, jsonb);

create or replace function public.machinery_catalog_fill(p_company uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if auth.uid() is not null and not (public.machinery_benchmark_admin() and public.machinery_in_company(p_company)) then
    raise exception 'Only a super admin or a Machinery Manage admin can change the machinery types.' using errcode = '42501';
  end if;
  with cat as (
    select t ->> 'type' as type, b ->> 'name' as brand, mo as model, 0 as src
      from public.machinery_machine_catalogs s, jsonb_array_elements(s.value) t
      left join lateral jsonb_array_elements(coalesce(t -> 'brands', '[]')) b on true
      left join lateral jsonb_array_elements_text(coalesce(b -> 'models', '[]')) mo on true
     where s.company_id = p_company
    union all
    select btrim(machine_type), nullif(btrim(brand), ''), case when nullif(btrim(brand), '') is null then null else nullif(btrim(model), '') end, 1
      from public.machinery_machines where company_id = p_company and nullif(btrim(machine_type), '') is not null
  ), types as (
    select distinct on (lower(type)) type from cat where nullif(btrim(type), '') is not null order by lower(type), src
  ), brands as (
    select distinct on (lower(type), lower(brand)) lower(type) as tk, brand from cat where brand is not null order by lower(type), lower(brand), src
  ), models as (
    select distinct on (lower(type), lower(brand), lower(model)) lower(type) as tk, lower(brand) as bk, model from cat where model is not null order by lower(type), lower(brand), lower(model), src
  )
  select coalesce(jsonb_agg(jsonb_build_object('type', t.type, 'brands',
           coalesce((select jsonb_agg(jsonb_build_object('name', b.brand, 'models',
                       coalesce((select jsonb_agg(m.model order by m.model) from models m where m.tk = b.tk and m.bk = lower(b.brand)), '[]'::jsonb)) order by b.brand)
                       from brands b where b.tk = lower(t.type)), '[]'::jsonb)) order by t.type), '[]'::jsonb)
    into v from types t;
  insert into public.machinery_machine_catalogs (company_id, value) values (p_company, v)
  on conflict (company_id) do update set value = excluded.value, updated_at = now();
  return v;
end $$;
revoke all on function public.machinery_catalog_fill(uuid) from public, anon;
grant execute on function public.machinery_catalog_fill(uuid) to authenticated;

create or replace function public.machinery_save_machine_catalog(p_company uuid, p_value jsonb, p_renames jsonb default '[]')
returns integer language plpgsql security definer set search_path = public as $$
declare
  r jsonb; k text; f text; t text; ty text; br text;
begin
  if not (public.machinery_benchmark_admin() and public.machinery_in_company(p_company)) then
    raise exception 'Only a super admin or a Machinery Manage admin can change the machinery types.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_value) <> 'array' or jsonb_typeof(coalesce(p_renames, '[]')) <> 'array' then
    raise exception 'bad list' using errcode = '22023';
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_renames, '[]')) loop
    k := r ->> 'level'; f := lower(btrim(r ->> 'from')); t := btrim(r ->> 'to');
    ty := lower(btrim(r ->> 'type')); br := lower(btrim(r ->> 'brand'));
    if coalesce(f, '') = '' or coalesce(t, '') = '' or (r ->> 'from') = t then continue; end if;
    if k = 'model' then
      update public.machinery_machines set model = t, updated_at = now()
       where company_id = p_company and lower(btrim(model)) = f and lower(btrim(machine_type)) = ty and lower(btrim(brand)) = br;
    elsif k = 'brand' then
      update public.machinery_machines set brand = t, updated_at = now()
       where company_id = p_company and lower(btrim(brand)) = f and lower(btrim(machine_type)) = ty;
    elsif k = 'type' then
      update public.machinery_machines set machine_type = t, updated_at = now()
       where company_id = p_company and lower(btrim(machine_type)) = f;
    end if;
  end loop;
  insert into public.machinery_machine_catalogs (company_id, value) values (p_company, p_value)
  on conflict (company_id) do update set value = excluded.value, updated_at = now();
  return jsonb_array_length(coalesce(p_renames, '[]'));
end $$;
revoke all on function public.machinery_save_machine_catalog(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.machinery_save_machine_catalog(uuid, jsonb, jsonb) to authenticated;

-- Each company's list, from its own machines. MJMPOM's machines were test entries: its list starts empty.
select count(public.machinery_catalog_fill(c.id)) as companies_filled
  from public.machinery_companies c
 where not exists (select 1 from public.machinery_machine_catalogs x where x.company_id = c.id)
   and exists (select 1 from public.machinery_machines m where m.company_id = c.id and nullif(btrim(m.machine_type), '') is not null)
   and upper(coalesce(c.short_name, '') || ' ' || coalesce(c.code, '') || ' ' || c.name) not like '%MJMPOM%';
notify pgrst, 'reload schema';
