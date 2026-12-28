-- Fix: SMU readings and tank dippings could not be saved at all
-- ("record new has no field tank_id / machine_id"). The shared guard
-- referenced both tables' columns in one expression; plpgsql resolves
-- every field in it, so each table failed on the other's column.
create or replace function public.machinery_record_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  if tg_table_name = 'machinery_meter_readings' then
    if new.company_id is distinct from (select m.company_id from public.machinery_machines m where m.id = (to_jsonb(new)->>'machine_id')::uuid) then
      raise exception 'The machine belongs to another company' using errcode = '22023';
    end if;
  elsif tg_table_name = 'machinery_dip_records' then
    if new.company_id is distinct from (select t.company_id from public.machinery_diesel_tanks t where t.id = (to_jsonb(new)->>'tank_id')::uuid) then
      raise exception 'The tank belongs to another company' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
