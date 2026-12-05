-- Machinery Profile: a nickname per machine, set in CMMS 2 (Machinery Profile → Edit).
-- Mantap → Daily update → Machinery breakdown shows the nickname instead of the code.
-- Run in Supabase (CMMS 2 project qcvbzzdbbqmnrljfnxjp) → SQL Editor. Safe to run more than once.

alter table public.machinery_machines
  add column if not exists nickname text;

notify pgrst, 'reload schema';

select 'DONE - each machine can now have a nickname' as result;
