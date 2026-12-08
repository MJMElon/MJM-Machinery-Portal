-- Machinery Profile: the same code is allowed with a different car plate
--
-- Two machines of a company may share a code (e.g. FT11) as long as each has its
-- own car plate. A machine without a car plate needs a code no other machine of
-- the company has (with or without a plate). Same code + same plate is never allowed.

drop index if exists public.machinery_machines_name_key;
create unique index if not exists machinery_machines_name_plate_key
  on public.machinery_machines (company_id, lower(trim(name)), lower(trim(coalesce(reg_no, ''))));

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
       and (nullif(trim(coalesce(new.reg_no, '')), '') is null
            or nullif(trim(coalesce(o.reg_no, '')), '') is null
            or lower(trim(o.reg_no)) = lower(trim(new.reg_no)))
  ) then
    raise exception 'Code % is already used. The same code needs a different car plate on each machine.', new.name
      using errcode = '23505';
  end if;
  return new;
end $$;

drop trigger if exists machinery_machines_code_check on public.machinery_machines;
create trigger machinery_machines_code_check
  before insert or update of name, reg_no, company_id on public.machinery_machines
  for each row execute function public.machinery_machines_code_check();
