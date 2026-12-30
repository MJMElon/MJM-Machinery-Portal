-- Fuel Claims: the accountant may move a claim on from the signed paper form.
-- The digital approval stays as it is (the claimant's approver: Pending → Approved). Beside it,
-- an accountant (Fuel Claims → Pay) may now move a submitted claim Pending → Approved
-- ("Pending for reimbursement") without the approver, giving the day the signed hard copy was
-- received (paper_approved_on), and may move such a claim back to Pending. Paid works as before.
-- Nobody does this for their own claim (super admins excepted), as with approving and paying.
-- Run in Supabase (CMMS 2 project). Safe to run more than once. The last line must say true.
alter table public.machinery_diesel_claims
  add column if not exists paper_approved_on date;   -- the day the signed form was received; null = approved in the system

do $patch$
declare
  src text := pg_get_functiondef('public.machinery_diesel_claims_guard()'::regprocedure);
  -- 1) the paper date is one of the fields a reviewer may set on someone else's (or a locked) claim
  old1 text := E'array[''status'', ''review_note'', ''reviewed_by'', ''reviewed_at'', ''updated_at'']';
  new1 text := E'array[''status'', ''review_note'', ''reviewed_by'', ''reviewed_at'', ''updated_at'', ''paper_approved_on'']';
  -- 2) approve / back to pending: the approver, or the accountant on the signed form
  old2 text := E'      if not public.machinery_claim_approver(old.company_id, old.claimant_id) then\n        raise exception ''You are not an approver for this person''''s claims.'' using errcode = ''42501'';\n      end if;';
  new2 text := E'      -- claim_paper_approval: or the accountant, on the signed paper form (with the day it was received), and back\n'
    || E'      if not (public.machinery_claim_approver(old.company_id, old.claimant_id)\n'
    || E'              or (public.machinery_can(old.company_id, ''claims'', ''pay'')\n'
    || E'                  and ((old.status = ''pending'' and new.status = ''approved'' and new.paper_approved_on is not null)\n'
    || E'                       or (old.status = ''approved'' and new.status = ''pending'' and old.paper_approved_on is not null)))) then\n'
    || E'        raise exception ''You are not an approver for this person''''s claims.'' using errcode = ''42501'';\n'
    || E'      end if;\n'
    || E'      if new.status <> ''approved'' then new.paper_approved_on := null; end if;';
  -- 3) the paper date changes only together with the status
  old3 text := E'  if not public.machinery_claim_reviewable(old.company_id, old.claimant_id)\n     and (new.reviewed_by is distinct from old.reviewed_by';
  new3 text := E'  new.paper_approved_on := old.paper_approved_on;\n' || old3;
begin
  if position('claim_paper_approval' in src) > 0 then
    return; -- already patched
  end if;
  if position(old1 in src) = 0 or position(old2 in src) = 0 or position(old3 in src) = 0 then
    raise exception 'machinery_diesel_claims_guard is not as expected; nothing changed.';
  end if;
  execute replace(replace(replace(src, old1, new1), old2, new2), old3, new3);
end $patch$;

notify pgrst, 'reload schema';
select position('claim_paper_approval' in pg_get_functiondef('public.machinery_diesel_claims_guard()'::regprocedure)) > 0
       and exists (select 1 from information_schema.columns where table_name = 'machinery_diesel_claims' and column_name = 'paper_approved_on') as claim_paper_approval_ready;
