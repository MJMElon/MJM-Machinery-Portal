-- Machinery Manage → Master Setting → Machinery type: the list of machine types, the brands of
-- each type and the models of each brand, kept as one Master Setting value:
--   machine_catalog   [{ type, brands: [{ name, models: [text] }] }]
-- Machinery Profile and the supplier form choose from it (type → its brands → its models).
-- Starts from the types, brands and models already typed on the machines.
-- Run in Supabase (CMMS 2 project) after 20270305120000_master_settings.sql. Safe to run more than once.
alter table public.machinery_master_settings drop constraint if exists machinery_master_settings_key_check;
alter table public.machinery_master_settings
  add constraint machinery_master_settings_key_check check (key in ('case_statuses', 'renewal_due_days', 'machine_catalog'));

insert into public.machinery_master_settings (key, value)
select 'machine_catalog', coalesce(jsonb_agg(jsonb_build_object('type', t.type, 'brands', t.brands) order by t.type), '[]'::jsonb)
  from (
    select ty.type,
           coalesce((select jsonb_agg(jsonb_build_object('name', b.brand, 'models', b.models) order by b.brand)
                       from (select btrim(m.brand) as brand,
                                    coalesce(jsonb_agg(distinct btrim(m.model)) filter (where nullif(btrim(m.model), '') is not null), '[]'::jsonb) as models
                               from public.machinery_machines m
                              where btrim(m.machine_type) = ty.type and nullif(btrim(m.brand), '') is not null
                              group by btrim(m.brand)) b), '[]'::jsonb) as brands
      from (select distinct btrim(machine_type) as type from public.machinery_machines where nullif(btrim(machine_type), '') is not null) ty
  ) t
on conflict (key) do nothing;

notify pgrst, 'reload schema';
select jsonb_array_length(value) as machine_types from public.machinery_master_settings where key = 'machine_catalog';
