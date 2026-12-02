-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20261218 (top-up request → claim). Safe to run more than once.
-- =====================================================================
-- A completed fleet card top-up that Accounts reopen ("Undo paid" on the
-- claim page: Completed → Receipt pending verification) takes its top-up
-- request back with it: Completed → in progress. Before, the request stayed
-- "Completed" in the top up request list while its claim was open again.

create or replace function public.machinery_topup_claim_paid()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.topup_request_id is null then return new; end if;
  if new.status = 'paid' and old.status is distinct from 'paid' then
    update public.machinery_fleet_topup_requests
       set status = 'topped_up',
           topped_up_on = (now() at time zone 'Asia/Kuala_Lumpur')::date,
           topped_up_by = auth.uid()
     where id = new.topup_request_id and status = 'approved';
  elsif old.status = 'paid' and new.status is distinct from 'paid' then
    update public.machinery_fleet_topup_requests
       set status = 'approved', topped_up_on = null, topped_up_by = null
     where id = new.topup_request_id and status = 'topped_up';
  end if;
  return new;
end $$;

-- Requests left "Completed" while their claim is open again: back in progress
update public.machinery_fleet_topup_requests r
   set status = 'approved', topped_up_on = null, topped_up_by = null
 where r.status = 'topped_up'
   and exists (select 1 from public.machinery_diesel_claims c
                where c.topup_request_id = r.id and c.status in ('draft', 'approved') and c.cancelled_at is null);

notify pgrst, 'reload schema';

select status, count(*) as requests from public.machinery_fleet_topup_requests group by status order by status;
