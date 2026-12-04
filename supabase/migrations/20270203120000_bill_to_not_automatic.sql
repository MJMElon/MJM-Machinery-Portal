-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- Fuel claim receipt rows: "Bill to" is NOT set automatically any more.
--
-- 20270126 filled in Bill to with the vehicle's own company whenever the
-- vehicle belonged to another company than the claim. A driver's trip can be
-- for any company, whatever company the car belongs to, so Bill to is only
-- what the driver picks on the row (empty = the claim's own company).
--
-- Rows saved before keep their Bill to; the driver can change or clear it
-- with Edit while the claim is still draft / pending / recorded.
-- =====================================================================

drop trigger if exists machinery_diesel_claim_lines_zbill_to on public.machinery_diesel_claim_lines;
drop function if exists public.machinery_claim_line_bill_vehicle_company();

notify pgrst, 'reload schema';

-- Check: false = Bill to is no longer filled in automatically
select exists (select 1 from pg_trigger where tgname = 'machinery_diesel_claim_lines_zbill_to') as bill_to_still_automatic;
