-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- Fuel claim: a receipt row can carry MORE THAN ONE FILE (up to 5).
-- E.g. an approved fleet card top-up of RM 2,000 reloaded in two goes:
-- two reload receipts on the one reload row of the top-up claim.
--
--   machinery_diesel_claim_lines.more_receipts   the 2nd, 3rd, ... files
--                                                 (receipt_path stays the 1st)
--
-- The people who may see a row may open its more files too (same as the
-- first file), and the files of an approved / paid / recorded claim cannot
-- be deleted (same as the first file).
-- =====================================================================

alter table public.machinery_diesel_claim_lines
  add column if not exists more_receipts text[] not null default '{}';

alter table public.machinery_diesel_claim_lines
  drop constraint if exists machinery_claim_lines_more_receipts_max;
alter table public.machinery_diesel_claim_lines
  add constraint machinery_claim_lines_more_receipts_max check (cardinality(more_receipts) <= 4);

-- Reading a receipt file: also one of a row's more files
drop policy if exists "machinery diesel receipts read" on storage.objects;
create policy "machinery diesel receipts read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'machinery_diesel_receipts'
    and (
      (storage.foldername(name))[2] = (select auth.uid())::text
      or public.machinery_diesel_can(((storage.foldername(name))[1])::uuid, 'report')
      or exists (select 1 from public.machinery_diesel_claim_lines l where l.receipt_path = objects.name)
      or exists (select 1 from public.machinery_diesel_claim_lines l where objects.name = any (l.more_receipts))
      or exists (select 1 from public.machinery_diesel_claims c where c.receipt_path = objects.name)
    )
  );

-- A file of an approved / paid / recorded claim cannot be deleted: the more files too
create or replace function public.machinery_receipt_locked(p_path text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.machinery_diesel_claim_lines l
      join public.machinery_diesel_claims c on c.id = l.claim_id
     where (l.receipt_path = p_path or p_path = any (l.more_receipts))
       and c.status in ('approved', 'paid', 'recorded'))
  or exists (
    select 1 from public.machinery_diesel_claims c
     where c.receipt_path = p_path and c.status in ('approved', 'paid', 'recorded'));
$$;

notify pgrst, 'reload schema';
