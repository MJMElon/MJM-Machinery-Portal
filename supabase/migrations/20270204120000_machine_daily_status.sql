-- Machinery Profile: which machines the estate reports on every day in Mantap
-- (Mantap home → Daily update → Machinery breakdown lists only these).
-- Run in Supabase (CMMS 2 project qcvbzzdbbqmnrljfnxjp) → SQL Editor. Safe to run more than once.

alter table public.machinery_machines
  add column if not exists daily_status boolean not null default false;

notify pgrst, 'reload schema';

select 'DONE - Daily status update can now be ticked on each machine' as result;
