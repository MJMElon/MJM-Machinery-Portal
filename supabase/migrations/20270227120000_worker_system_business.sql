-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- Worker CMMS: each system is for its own business.
--   Mantap  → Plantation   (estates: Suai, Ulu Niah Estate, MJM Plantation 1-3, …)
--   Nursery → Nursery      (Batu Niah Nursery, Ulu Niah Nursery No.1 / No.2)
--   CMMS 2  → every business
-- Opened from a system, Worker CMMS offers only the companies and locations of
-- its businesses, and only machines there (machines with no location stay).
-- Set in CMMS 2 → Worker CMMS → System setting. Empty = every business.

alter table public.machinery_worker_systems
  add column if not exists businesses text[] not null default '{}';

update public.machinery_worker_systems set businesses = array['Plantation']
 where key = 'mantap' and businesses = '{}';
update public.machinery_worker_systems set businesses = array['Nursery']
 where key = 'nursery' and businesses = '{}';

-- ---------------------------------------------------------------------
-- The Intranet moved the nurseries (BNN, UNN 1, UNN 2) of Mega Jutamas from
-- business Plantation to business Nursery: the sync made new Nursery
-- locations and turned the old ones off, but machines and Tank C still
-- point at the old ones. Move them to the location now in use: same
-- company, same short name, the old one off and exactly one in use.
with pairs as (
  select o.id as old_id, n.id as new_id
    from public.machinery_company_locations o
    join public.machinery_company_locations n
      on n.company_id = o.company_id
     and lower(trim(n.short_name)) = lower(trim(o.short_name))
     and n.id <> o.id
   where o.is_active = false
     and n.is_active is distinct from false
     and coalesce(trim(o.short_name), '') <> ''
     and (select count(*) from public.machinery_company_locations x
           where x.company_id = o.company_id and x.is_active is distinct from false
             and lower(trim(x.short_name)) = lower(trim(o.short_name))) = 1
)
update public.machinery_machines m
   set location_id = p.new_id
  from pairs p
 where m.location_id = p.old_id;

with pairs as (
  select o.id as old_id, n.id as new_id
    from public.machinery_company_locations o
    join public.machinery_company_locations n
      on n.company_id = o.company_id
     and lower(trim(n.short_name)) = lower(trim(o.short_name))
     and n.id <> o.id
   where o.is_active = false
     and n.is_active is distinct from false
     and coalesce(trim(o.short_name), '') <> ''
     and (select count(*) from public.machinery_company_locations x
           where x.company_id = o.company_id and x.is_active is distinct from false
             and lower(trim(x.short_name)) = lower(trim(o.short_name))) = 1
)
update public.machinery_diesel_tanks t
   set location_ids = (
     select array_agg(distinct coalesce(p.new_id, l))
       from unnest(t.location_ids) as l
       left join pairs p on p.old_id = l)
 where t.location_ids && (select coalesce(array_agg(old_id), '{}') from pairs);

notify pgrst, 'reload schema';
