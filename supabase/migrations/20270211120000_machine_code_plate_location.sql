-- Machinery Profile: the same code is allowed with a different car plate or at a different location
--
-- Two machines of a company may share a code (e.g. GENSET1) when they are at
-- different locations, or when each has its own car plate. At the same
-- location, a machine without a car plate needs a code no other machine there
-- has; same code + same plate at the same location is never allowed.

drop index if exists public.machinery_machines_name_plate_key;
create unique index if not exists machinery_machines_name_plate_loc_key
  on public.machinery_machines (company_id, lower(trim(name)), lower(trim(coalesce(reg_no, ''))),
                                coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid));

create or replace function public.machinery_machines_code_check()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (
    select 1 from public.machinery_machines o
     where o.company_id = new.company_id
       and o.id <> new.id
       and lower(trim(o.name)) = lower(trim(new.name))
       and o.location_id is not distinct from new.location_id
       and (nullif(trim(coalesce(new.reg_no, '')), '') is null
            or nullif(trim(coalesce(o.reg_no, '')), '') is null
            or lower(trim(o.reg_no)) = lower(trim(new.reg_no)))
  ) then
    raise exception 'Code % is already used at this location. The same code needs a different car plate or a different location.', new.name
      using errcode = '23505';
  end if;
  return new;
end $$;

drop trigger if exists machinery_machines_code_check on public.machinery_machines;
create trigger machinery_machines_code_check
  before insert or update of name, reg_no, company_id, location_id on public.machinery_machines
  for each row execute function public.machinery_machines_code_check();
