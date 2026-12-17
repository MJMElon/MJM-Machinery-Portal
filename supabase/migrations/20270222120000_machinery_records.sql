-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- Machinery Manage → Machinery Record: machine meter readings (SMU / hour
-- meter / km) and diesel tank dipping records, kept in the portal. Access is
-- section "records" with view / add / edit / delete (CMMS 2 User Access).

-- "records" belongs to Machinery Manage (cmms), as work / machines / suppliers.
create or replace function public.machinery_section_module(p_section text)
 returns text
 language sql
 immutable
as $function$
  select case
    when p_section in ('work', 'machines', 'suppliers', 'records') then 'cmms'
    when p_section in ('claims', 'usage', 'cards', 'report', 'fuel_record', 'topup') then 'fuel'
    else null end;
$function$;

-- ---- meter readings ---------------------------------------------------------
create table if not exists public.machinery_meter_readings (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.machinery_companies (id) on delete cascade,
  machine_id    uuid not null references public.machinery_machines (id) on delete cascade,
  reading_date  date not null default current_date,
  reading       numeric(12, 1) not null check (reading >= 0),
  note          text check (char_length(note) <= 400),
  source        text not null default 'portal' check (char_length(source) <= 40),
  created_by    uuid default auth.uid() references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists machinery_meter_readings_company_date on public.machinery_meter_readings (company_id, reading_date);
create index if not exists machinery_meter_readings_machine on public.machinery_meter_readings (machine_id, reading_date);

-- ---- tank dipping -------------------------------------------------------------
create table if not exists public.machinery_dip_records (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.machinery_companies (id) on delete cascade,
  tank_id     uuid not null references public.machinery_diesel_tanks (id) on delete cascade,
  dip_date    date not null default current_date,
  height_cm   numeric(10, 2) not null check (height_cm >= 0),
  litres      numeric(12, 2) check (litres is null or litres >= 0),
  dipped_by   text check (char_length(dipped_by) <= 120),
  note        text check (char_length(note) <= 400),
  created_by  uuid default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists machinery_dip_records_company_date on public.machinery_dip_records (company_id, dip_date);
create index if not exists machinery_dip_records_tank on public.machinery_dip_records (tank_id, dip_date);

-- The machine / tank must belong to the record's company; company and creator never change.
create or replace function public.machinery_record_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  if tg_table_name = 'machinery_meter_readings'
     and new.company_id is distinct from (select m.company_id from public.machinery_machines m where m.id = new.machine_id) then
    raise exception 'The machine belongs to another company' using errcode = '22023';
  end if;
  if tg_table_name = 'machinery_dip_records'
     and new.company_id is distinct from (select t.company_id from public.machinery_diesel_tanks t where t.id = new.tank_id) then
    raise exception 'The tank belongs to another company' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists machinery_meter_readings_guard on public.machinery_meter_readings;
create trigger machinery_meter_readings_guard before insert or update on public.machinery_meter_readings
  for each row execute function public.machinery_record_guard();
drop trigger if exists machinery_dip_records_guard on public.machinery_dip_records;
create trigger machinery_dip_records_guard before insert or update on public.machinery_dip_records
  for each row execute function public.machinery_record_guard();

-- ---- access: section "records" ---------------------------------------------------
alter table public.machinery_meter_readings enable row level security;
alter table public.machinery_dip_records enable row level security;
revoke all on public.machinery_meter_readings from anon, authenticated;
revoke all on public.machinery_dip_records from anon, authenticated;
grant select, insert, update, delete on public.machinery_meter_readings to authenticated;
grant select, insert, update, delete on public.machinery_dip_records to authenticated;

drop policy if exists "meter_readings_read" on public.machinery_meter_readings;
create policy "meter_readings_read" on public.machinery_meter_readings for select to authenticated
  using (public.machinery_can(company_id, 'records', 'view'));
drop policy if exists "meter_readings_add" on public.machinery_meter_readings;
create policy "meter_readings_add" on public.machinery_meter_readings for insert to authenticated
  with check (public.machinery_can(company_id, 'records', 'add'));
drop policy if exists "meter_readings_edit" on public.machinery_meter_readings;
create policy "meter_readings_edit" on public.machinery_meter_readings for update to authenticated
  using (public.machinery_can(company_id, 'records', 'edit'))
  with check (public.machinery_can(company_id, 'records', 'edit'));
drop policy if exists "meter_readings_del" on public.machinery_meter_readings;
create policy "meter_readings_del" on public.machinery_meter_readings for delete to authenticated
  using (public.machinery_can(company_id, 'records', 'delete'));

drop policy if exists "dip_records_read" on public.machinery_dip_records;
create policy "dip_records_read" on public.machinery_dip_records for select to authenticated
  using (public.machinery_can(company_id, 'records', 'view'));
drop policy if exists "dip_records_add" on public.machinery_dip_records;
create policy "dip_records_add" on public.machinery_dip_records for insert to authenticated
  with check (public.machinery_can(company_id, 'records', 'add'));
drop policy if exists "dip_records_edit" on public.machinery_dip_records;
create policy "dip_records_edit" on public.machinery_dip_records for update to authenticated
  using (public.machinery_can(company_id, 'records', 'edit'))
  with check (public.machinery_can(company_id, 'records', 'edit'));
drop policy if exists "dip_records_del" on public.machinery_dip_records;
create policy "dip_records_del" on public.machinery_dip_records for delete to authenticated
  using (public.machinery_can(company_id, 'records', 'delete'));

notify pgrst, 'reload schema';

-- Check: 2 tables, 8 policies, records in cmms
select (select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('machinery_meter_readings', 'machinery_dip_records')) as tables,
       (select count(*) from pg_policies where tablename in ('machinery_meter_readings', 'machinery_dip_records')) as policies,
       public.machinery_section_module('records') as records_module;
