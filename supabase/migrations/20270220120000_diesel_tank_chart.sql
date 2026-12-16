-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- Safe to run more than once.
-- =====================================================================
-- Tank chart (dip chart) of a diesel tank: the size of the tank (a lying
-- cylinder: length and diameter, in cm) and its rows of dip height (cm) →
-- litres in the tank. The portal works the litres out with
--   V = L · ( r² · acos((r − h) / r) − (r − h) · √(2rh − h²) )
-- and keeps the rows here, as edited: [{ "h": 1, "v": 9 }, …].

alter table public.machinery_diesel_tanks
  add column if not exists length_cm   numeric(10, 2) check (length_cm is null or length_cm > 0),
  add column if not exists diameter_cm numeric(10, 2) check (diameter_cm is null or diameter_cm > 0),
  add column if not exists chart       jsonb not null default '[]'::jsonb;

notify pgrst, 'reload schema';

-- Check: 3
select count(*) as new_columns from information_schema.columns
 where table_schema = 'public' and table_name = 'machinery_diesel_tanks'
   and column_name in ('length_cm', 'diameter_cm', 'chart');
