-- Case numbers carry on from the highest case still there
--
-- A new case gets (highest case number now) + 1, so deleting the newest cases
-- frees their numbers: delete #1–#4 and the next case is #1 again. A gap in the
-- middle (delete #2 of #1–#4) is not filled — the next is #5 — so a number never
-- belongs to two cases at once and the other cases keep theirs.
-- (case_no stays an identity column; this trigger sets the number in its place.)

create or replace function public.machinery_cases_next_no()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  -- one new case at a time, so two at once never get the same number
  perform pg_advisory_xact_lock(hashtext('machinery_cases_case_no'));
  select coalesce(max(case_no), 0) + 1 into new.case_no from public.machinery_cases;
  return new;
end $$;

drop trigger if exists machinery_cases_next_no on public.machinery_cases;
create trigger machinery_cases_next_no
  before insert on public.machinery_cases
  for each row execute function public.machinery_cases_next_no();
