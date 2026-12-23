-- Machinery Piece Rate: the work description in two languages, and the list of units.
--   workrecords_piece_rates.name     the English description (as before: the name records keep)
--   workrecords_piece_rates.name_ms  the Malay description
--   machinery_master_settings 'piece_rate_units': the units a piece rate may use (Master Setting)
alter table public.workrecords_piece_rates add column if not exists name_ms text;

alter table public.machinery_master_settings drop constraint if exists machinery_master_settings_key_check;
alter table public.machinery_master_settings
  add constraint machinery_master_settings_key_check
  check (key = any (array['case_statuses', 'renewal_due_days', 'machine_catalog', 'piece_rate_units']));

notify pgrst, 'reload schema';
