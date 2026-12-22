-- =====================================================================
-- MJM Portal · Work Manage: assign a workshop to a case and send the job
-- out from the user's own WhatsApp or e-mail.
--   * workshop e-mail (Supplier Workshop List)
--   * when a workshop was assigned, when and how the job was sent out
-- Target: the SAME Supabase project as MachTrek. Safe to run more than once.
--
-- How to run: Supabase dashboard → SQL Editor → paste this whole file → Run.
-- Run it BEFORE the portal that uses it is deployed.
-- =====================================================================

alter table public.machinery_suppliers
  add column if not exists email text;

alter table public.machinery_cases
  add column if not exists assigned_at timestamptz,  -- when supplier_id was last chosen (null: not recorded)
  add column if not exists sent_out_at timestamptz,  -- time of the send-out behind sent_at
  add column if not exists sent_via    text check (sent_via in ('whatsapp', 'email'));

alter table public.machinery_case_actions
  add column if not exists via text check (via in ('whatsapp', 'email'));  -- kind = 'sent'; null = company WhatsApp number

-- ---------------------------------------------------------------------
-- 1) Assigned time: kept whichever way the workshop is chosen (the list,
--    Edit case, the worker's request, the case-action function).
-- ---------------------------------------------------------------------
create or replace function public.machinery_case_assigned_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.supplier_id is not null then new.assigned_at := now(); end if;
  elsif new.supplier_id is distinct from old.supplier_id then
    new.assigned_at := case when new.supplier_id is null then null else now() end;
  end if;
  return new;
end $$;

drop trigger if exists machinery_cases_assigned_stamp on public.machinery_cases;
create trigger machinery_cases_assigned_stamp
  before insert or update on public.machinery_cases
  for each row execute function public.machinery_case_assigned_stamp();

-- ---------------------------------------------------------------------
-- 2) A delivered send-out sets the case's sent date, time and way. The first
--    one counts (a later message to the workshop does not move the date).
-- ---------------------------------------------------------------------
create or replace function public.machinery_case_sent_stamp()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.kind = 'sent' and new.delivery = 'sent' then
    update public.machinery_cases
       set sent_at     = (new.created_at at time zone 'Asia/Kuala_Lumpur')::date,
           sent_out_at = new.created_at,
           sent_via    = coalesce(new.via, 'whatsapp')
     where id = new.case_id and sent_at is null;
  end if;
  return new;
end $$;
revoke all on function public.machinery_case_sent_stamp() from public, anon, authenticated;

drop trigger if exists machinery_case_actions_sent_stamp on public.machinery_case_actions;
create trigger machinery_case_actions_sent_stamp
  after insert on public.machinery_case_actions
  for each row execute function public.machinery_case_sent_stamp();

-- Cases already sent through the company number: take the time from the log.
update public.machinery_cases c
   set sent_out_at = a.created_at, sent_via = coalesce(a.via, 'whatsapp')
  from (select distinct on (case_id) case_id, created_at, via
          from public.machinery_case_actions
         where kind = 'sent' and delivery = 'sent'
         order by case_id, created_at) a
 where a.case_id = c.id and c.sent_out_at is null
   and c.sent_at = (a.created_at at time zone 'Asia/Kuala_Lumpur')::date;

-- ---------------------------------------------------------------------
-- 3) Assign (or change) the workshop of a pending case. Another workshop
--    has not got the job yet, so the case is "not sent" again.
-- ---------------------------------------------------------------------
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
  if not exists (select 1 from public.machinery_suppliers s
                  where s.id = p_supplier and s.company_id = public.machinery_company_of_number(c.wa_from)) then
    raise exception 'This workshop is not in the company''s Supplier Workshop List.' using errcode = '22023';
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

-- ---------------------------------------------------------------------
-- 4) The user sent the job from their own WhatsApp / e-mail: log it on the
--    case (the trigger above sets the sent date).
-- ---------------------------------------------------------------------
create or replace function public.machinery_mark_case_sent(p_id uuid, p_via text, p_body text)
returns public.machinery_cases
language plpgsql security definer
set search_path = public
as $$
declare
  c public.machinery_cases;
  s public.machinery_suppliers;
begin
  if not coalesce(public.machinery_case_can(p_id, 'edit'), false) then
    raise exception 'You do not have edit access for this company.' using errcode = '42501';
  end if;
  if p_via is null or p_via not in ('whatsapp', 'email') then
    raise exception 'Choose WhatsApp or e-mail.' using errcode = '22023';
  end if;
  select * into c from public.machinery_cases where id = p_id for update;
  if c.status <> 'pending' then
    raise exception 'This case is already solved.' using errcode = '22023';
  end if;
  if c.case_type = 'service_request' and c.approved_at is null then
    raise exception 'Approve this service request first.' using errcode = '22023';
  end if;
  select * into s from public.machinery_suppliers where id = c.supplier_id;
  if s.id is null then
    raise exception 'Assign a workshop first.' using errcode = '22023';
  end if;
  insert into public.machinery_case_actions
    (case_id, kind, body, supplier_id, supplier_name, to_phone, delivery, via, created_by, created_by_email)
  values
    (p_id, 'sent', nullif(trim(coalesce(p_body, '')), ''), s.id, s.name,
     case when p_via = 'whatsapp' then s.phone end, 'sent', p_via,
     auth.uid(), (select email from auth.users where id = auth.uid()));
  select * into c from public.machinery_cases where id = p_id;
  return c;
end $$;
revoke all on function public.machinery_mark_case_sent(uuid, text, text) from public, anon;
grant execute on function public.machinery_mark_case_sent(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';

select 'case assign and send: ready' as check,
       to_regprocedure('public.machinery_assign_case(uuid,uuid)') is not null
   and to_regprocedure('public.machinery_mark_case_sent(uuid,text,text)') is not null as ok;
