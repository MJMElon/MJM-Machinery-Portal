-- Company Settings → Blocks come from Plantation Operation (PORT) → Estate Info.
-- The Edge Function sync-port-blocks copies every estate's current blocks here, each under
-- its CMMS 2 company and location; MachTrek's area list is these blocks. Blocks are changed
-- in Plantation Operation only: rows with source = 'port' are replaced at every sync.
-- Blocks typed here before (source = 'manual') are kept as they are.
-- Run in Supabase (CMMS 2 project). Safe to run more than once.
alter table public.machinery_company_blocks
  add column if not exists location_id  uuid references public.machinery_company_locations (id) on delete set null,
  add column if not exists estate       text,                    -- the estate's name in Plantation Operation
  add column if not exists division     text not null default '',
  add column if not exists phase        text not null default '',
  add column if not exists palm_count   integer,
  add column if not exists year_planted integer,
  add column if not exists sort_order   integer not null default 0,
  add column if not exists source       text not null default 'manual',
  add column if not exists port_id      bigint;                  -- port_estate_blocks.id
do $$ begin
  alter table public.machinery_company_blocks add constraint machinery_company_blocks_source_check check (source in ('manual', 'port'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.machinery_company_blocks add constraint machinery_company_blocks_port_id_key unique (port_id);
exception when duplicate_object or duplicate_table then null; end $$;
-- A block name is unique only among the blocks typed here: two estates of one company may both have "A1".
drop index if exists public.machinery_company_blocks_name_key;
create unique index if not exists machinery_company_blocks_manual_name_key
  on public.machinery_company_blocks (company_id, lower(name)) where source = 'manual';
create index if not exists machinery_company_blocks_location_idx on public.machinery_company_blocks (location_id);

notify pgrst, 'reload schema';
select count(*) filter (where column_name in ('location_id', 'source', 'port_id')) as new_columns
  from information_schema.columns where table_name = 'machinery_company_blocks';
