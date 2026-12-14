-- Diesel Usage Record (MANTAP → Machinery → Diesel Record → History): Edit the litres.
-- Who: whoever has Edit on Fuel Record, or the person who sent the record (Add) for
-- their own records. Only the litres change; the remark keeps what it was before.
create or replace function public.machinery_fuel_record_set_litres(p_id uuid, p_litres numeric)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  select id, company_id, created_by, litres, remark into r from machinery_fuel_records where id = p_id;
  if not found then
    raise exception 'Record not found.' using errcode = 'P0002';
  end if;
  if p_litres is null or p_litres <= 0 or p_litres > 100000 then
    raise exception 'Enter the litres taken.' using errcode = '22023';
  end if;
  if not (machinery_can(r.company_id, 'fuel_record', 'edit')
          or (r.created_by = auth.uid() and machinery_can(r.company_id, 'fuel_record', 'add'))) then
    raise exception 'You cannot change this record.' using errcode = '42501';
  end if;
  p_litres := round(p_litres, 3);
  if p_litres = r.litres then
    return p_litres;
  end if;
  update machinery_fuel_records
     set litres = p_litres,
         remark = concat_ws(' · ', nullif(trim(remark), ''),
                            format('Litres edited %s → %s', trim_scale(r.litres), trim_scale(p_litres))),
         updated_at = now()
   where id = p_id;
  return p_litres;
end;
$$;

revoke all on function public.machinery_fuel_record_set_litres(uuid, numeric) from public, anon;
grant execute on function public.machinery_fuel_record_set_litres(uuid, numeric) to authenticated;
