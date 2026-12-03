-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- Duplicate claim check: a receipt number can be claimed only once.
--   machinery_claim_receipt_dupes(company, receipt numbers, this claim):
--   the receipts with one of those numbers already on another claim of the
--   company (any claimant; rejected claims do not count). Numbers are
--   compared without spaces, dashes or case. Only the claim no., claimant's
--   name, status, date and RM are given back, so the claim form can say
--   "already claimed in claim 005 by …".
-- =====================================================================
create or replace function public.machinery_claim_receipt_dupes(p_company uuid, p_receipts text[], p_claim uuid default null)
returns table (receipt_no text, claim_no integer, claimant text, status text, fill_date date, amount numeric, mine boolean)
language sql stable security definer
set search_path = public
as $$
  with wanted as (
    select distinct regexp_replace(lower(x), '[^a-z0-9]', '', 'g') as k
      from unnest(coalesce(p_receipts, '{}')) x
     where length(regexp_replace(lower(x), '[^a-z0-9]', '', 'g')) >= 4
  )
  select l.receipt_no, c.claim_no::int,
         coalesce((select coalesce(a.full_name, a.email) from public.machinery_portal_admins a where a.user_id = c.claimant_id), 'someone'),
         c.status, l.fill_date, l.amount, c.claimant_id = auth.uid()
    from public.machinery_diesel_claim_lines l
    join public.machinery_diesel_claims c on c.id = l.claim_id
   where c.company_id = p_company
     and auth.uid() is not null
     and public.machinery_can(p_company, 'claims', 'add')
     and c.status <> 'rejected'
     and (p_claim is null or c.id <> p_claim)
     and l.receipt_no is not null
     and regexp_replace(lower(l.receipt_no), '[^a-z0-9]', '', 'g') in (select k from wanted)
   order by c.claim_no;
$$;
revoke all on function public.machinery_claim_receipt_dupes(uuid, text[], uuid) from public, anon;
grant execute on function public.machinery_claim_receipt_dupes(uuid, text[], uuid) to authenticated;

notify pgrst, 'reload schema';

select 'ok' as receipt_duplicate_check;
