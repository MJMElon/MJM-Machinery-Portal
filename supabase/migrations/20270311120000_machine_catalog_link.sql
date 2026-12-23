-- Master Setting → Machinery type is linked to Machinery Profile.
--   machinery_catalog_fill()   adds to the catalog every type / brand / model the machines
--                              already carry (nothing is removed). Run once here, and by the
--                              "Fill from Machinery Profile" button.
--   machinery_save_machine_catalog(p_value, p_renames)
--                              saves the catalog and carries each rename over to the machines
--                              of every company (and to the types / brands ticked on suppliers
--                              and insurance companies). p_renames, in this order: models,
--                              brands, types, each with the names as they were before:
--                              [{ level: 'model', type, brand, from, to },
--                               { level: 'brand', type, from, to },
--                               { level: 'type', from, to }]
-- Super admins and Machinery Manage admins only. Run in Supabase (CMMS 2 project) after
-- 20270306120000_machine_catalog.sql. Safe to run more than once.
create or replace function public.machinery_catalog_fill()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if auth.uid() is not null and not public.machinery_benchmark_admin() then
    raise exception 'Only a super admin or a Machinery Manage admin can change the machinery types.' using errcode = '42501';
  end if;
  with cat as (
    select t ->> 'type' as type, b ->> 'name' as brand, mo as model, 0 as src
      from public.machinery_master_settings s, jsonb_array_elements(s.value) t
      left join lateral jsonb_array_elements(coalesce(t -> 'brands', '[]')) b on true
      left join lateral jsonb_array_elements_text(coalesce(b -> 'models', '[]')) mo on true
     where s.key = 'machine_catalog'
    union all
    select btrim(machine_type), nullif(btrim(brand), ''), case when nullif(btrim(brand), '') is null then null else nullif(btrim(model), '') end, 1
      from public.machinery_machines where nullif(btrim(machine_type), '') is not null
  ), types as (   -- one spelling per name: the catalog's own first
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
  insert into public.machinery_master_settings (key, value) values ('machine_catalog', v)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return v;
end $$;
revoke all on function public.machinery_catalog_fill() from public, anon;
grant execute on function public.machinery_catalog_fill() to authenticated;

create or replace function public.machinery_save_machine_catalog(p_value jsonb, p_renames jsonb default '[]')
returns integer language plpgsql security definer set search_path = public as $$
declare
  r jsonb; n integer; total integer := 0;
  k text; f text; t text; ty text; br text;
begin
  if not public.machinery_benchmark_admin() then
    raise exception 'Only a super admin or a Machinery Manage admin can change the machinery types.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_value) <> 'array' or jsonb_typeof(coalesce(p_renames, '[]')) <> 'array' then
    raise exception 'bad list' using errcode = '22023';
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_renames, '[]')) loop
    k := r ->> 'level'; f := lower(btrim(r ->> 'from')); t := btrim(r ->> 'to');
    ty := lower(btrim(r ->> 'type')); br := lower(btrim(r ->> 'brand'));
    if coalesce(f, '') = '' or coalesce(t, '') = '' or f = lower(t) and (r ->> 'from') = t then continue; end if;
    if k = 'model' then
      update public.machinery_machines set model = t, updated_at = now()
       where lower(btrim(model)) = f and lower(btrim(machine_type)) = ty and lower(btrim(brand)) = br;
    elsif k = 'brand' then
      update public.machinery_machines set brand = t, updated_at = now()
       where lower(btrim(brand)) = f and lower(btrim(machine_type)) = ty;
      update public.machinery_suppliers s set brands = (select array_agg(distinct case when lower(x) = f then t else x end) from unnest(s.brands) x)
       where exists (select 1 from unnest(s.brands) x where lower(x) = f)
         -- only when no other type in the new list still has a brand of the old name
         and not exists (select 1 from jsonb_array_elements(p_value) c, jsonb_array_elements(coalesce(c -> 'brands', '[]')) b where lower(b ->> 'name') = f);
    elsif k = 'type' then
      update public.machinery_machines set machine_type = t, updated_at = now() where lower(btrim(machine_type)) = f;
      update public.machinery_suppliers s set machine_types = (select array_agg(distinct case when lower(x) = f then t else x end) from unnest(s.machine_types) x)
       where exists (select 1 from unnest(s.machine_types) x where lower(x) = f);
      update public.machinery_insurers s set machine_types = (select array_agg(distinct case when lower(x) = f then t else x end) from unnest(s.machine_types) x)
       where exists (select 1 from unnest(s.machine_types) x where lower(x) = f);
    else
      continue;
    end if;
    if k in ('model', 'brand', 'type') then
      get diagnostics n = row_count;
    end if;
  end loop;
  insert into public.machinery_master_settings (key, value) values ('machine_catalog', p_value)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  select count(*) into total from jsonb_array_elements(coalesce(p_renames, '[]'));
  return total;
end $$;
revoke all on function public.machinery_save_machine_catalog(jsonb, jsonb) from public, anon;
grant execute on function public.machinery_save_machine_catalog(jsonb, jsonb) to authenticated;

select public.machinery_catalog_fill() is not null as filled;
notify pgrst, 'reload schema';
