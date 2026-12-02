-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Needs 20270120 (claim status bar). Safe to run more than once.
-- =====================================================================
-- Status bar of a fleet card top-up claim: "Receipt attached" shows the date
-- and time the reload receipt was uploaded (the time the receipt file itself
-- was saved), also for top-ups completed before the status bar existed.

-- The steps of a claim, with names, for whoever may read the claim
create or replace function public.machinery_claim_timeline(p_claim uuid)
returns jsonb
language sql stable security definer
set search_path = public, storage
as $$
  with nm as (
    select a.user_id, coalesce(a.full_name, a.email) as name from public.machinery_portal_admins a
  )
  select jsonb_build_object(
           'topup', c.topup_request_id is not null,
           'status', c.status,
           'claimant_name', (select name from nm where user_id = c.claimant_id),
           'submitted_at', c.submitted_at,
           'approved_at', c.approved_at,
           'approved_by_name', (select name from nm where user_id = c.approved_by),
           'paid_at', c.paid_at,
           'paid_by_name', (select name from nm where user_id = c.paid_by),
           'reviewed_at', c.reviewed_at,
           'reviewed_by_name', (select name from nm where user_id = c.reviewed_by),
           'review_note', c.review_note,
           'cancelled_at', c.cancelled_at,
           'cancelled_by_name', (select name from nm where user_id = c.cancelled_by),
           -- when the receipt file of a top-up's reload row was uploaded
           'receipt_at', (select max(o.created_at)
                            from public.machinery_diesel_claim_lines l
                            join storage.objects o on o.bucket_id = 'machinery_diesel_receipts' and o.name = l.receipt_path
                           where l.claim_id = c.id and l.line_kind = 'reload' and l.receipt_path is not null),
           'voucher_at', v.created_at,
           'voucher_by_name', (select name from nm where user_id = v.uploaded_by),
           'request', case when r.id is not null then jsonb_build_object(
                        'request_no', r.request_no,
                        'requested_at', r.requested_at,
                        'requested_by_name', (select name from nm where user_id = r.requested_by),
                        'decided_at', r.decided_at,
                        'decided_by_name', (select name from nm where user_id = r.decided_by)) end)
    from public.machinery_diesel_claims c
    left join public.machinery_fleet_topup_requests r on r.id = c.topup_request_id
    left join lateral (select d.created_at, d.uploaded_by from public.machinery_claim_payment_docs d
                        where d.claim_id = c.id order by d.created_at limit 1) v on true
   where c.id = p_claim
     and ((c.claimant_id = auth.uid() and public.machinery_can(c.company_id, 'claims', 'view'))
          or public.is_machinery_super_admin()
          or (c.status <> 'draft'
              and (public.machinery_can(c.company_id, 'claims', 'view_all')
                   or public.machinery_can(c.company_id, 'report', 'view')
                   or public.machinery_claim_reviewable(c.company_id, c.claimant_id)))
          or (c.status = 'draft' and c.topup_request_id is not null and public.machinery_can(c.company_id, 'claims', 'pay')));
$$;
revoke all on function public.machinery_claim_timeline(uuid) from public, anon;
grant execute on function public.machinery_claim_timeline(uuid) to authenticated;

notify pgrst, 'reload schema';

select 'done' as result;
