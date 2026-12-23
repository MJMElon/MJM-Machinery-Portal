-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- Supplier List: ONE list for every company that has CMMS 2 (before: one per
-- company), with the supplier's address, company reg. no. and what it services
-- (machine types and brands from Master Setting → Machinery type).
-- company_id stays on the row: the company the supplier was added from.

alter table public.machinery_suppliers add column if not exists address text;
alter table public.machinery_suppliers add column if not exists reg_no text;
alter table public.machinery_suppliers add column if not exists machine_types text[] not null default '{}';
alter table public.machinery_suppliers add column if not exists brands text[] not null default '{}';

-- A CMMS 2 user of any company / someone with this right in any company
create or replace function public.machinery_any_cmms()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.machinery_companies c where public.machinery_in_company(c.id, 'cmms'))
$$;
create or replace function public.machinery_any_company_can(p_section text, p_action text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.machinery_companies c where public.machinery_can(c.id, p_section, p_action))
$$;
revoke all on function public.machinery_any_cmms() from public, anon;
revoke all on function public.machinery_any_company_can(text, text) from public, anon;
grant execute on function public.machinery_any_cmms() to authenticated;
grant execute on function public.machinery_any_company_can(text, text) to authenticated;

drop policy if exists machinery_suppliers_read on public.machinery_suppliers;
create policy machinery_suppliers_read on public.machinery_suppliers
  for select to authenticated using (public.machinery_any_cmms());
drop policy if exists machinery_suppliers_add on public.machinery_suppliers;
create policy machinery_suppliers_add on public.machinery_suppliers
  for insert to authenticated with check (public.machinery_can(company_id, 'suppliers', 'add'));
drop policy if exists machinery_suppliers_edit on public.machinery_suppliers;
create policy machinery_suppliers_edit on public.machinery_suppliers
  for update to authenticated
  using (public.machinery_any_company_can('suppliers', 'edit'))
  with check (public.machinery_any_company_can('suppliers', 'edit'));
drop policy if exists machinery_suppliers_del on public.machinery_suppliers;
create policy machinery_suppliers_del on public.machinery_suppliers
  for delete to authenticated using (public.machinery_any_company_can('suppliers', 'delete'));

-- Assign a workshop: any supplier of the shared list (before: only the case's own company's)
create or replace function public.machinery_assign_case(p_id uuid, p_supplier uuid)
returns public.machinery_cases
language plpgsql security definer
set search_path = public
as $$
declare
  c public.machinery_cases;
begin
  if not coalesce(public.machinery_case_can(p_id, 'edit'), false) then
    raise exception 'You do not have edit access for this company.' using errcode = '42501';
  end if;
  select * into c from public.machinery_cases where id = p_id for update;
  if c.status <> 'pending' then
    raise exception 'This case is solved. Reopen it to change the workshop.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.machinery_suppliers s where s.id = p_supplier) then
    raise exception 'This workshop is not in the Supplier List.' using errcode = '22023';
  end if;
  if c.supplier_id is distinct from p_supplier then
    update public.machinery_cases
       set supplier_id = p_supplier, sent_at = null, sent_out_at = null, sent_via = null
     where id = p_id
    returning * into c;
  end if;
  return c;
end $$;
revoke all on function public.machinery_assign_case(uuid, uuid) from public, anon;
grant execute on function public.machinery_assign_case(uuid, uuid) to authenticated;
