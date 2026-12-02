-- =====================================================================
-- >>> RUN THIS IN THE **MACHINERY PORTAL** DATABASE <<<
-- >>> Supabase project qcvbzzdbbqmnrljfnxjp (shared with MachTrek)   <<<
-- >>> NOT the MJM Intranet database (briqzyxfxsvulyizzbiu)            <<<
-- Safe to run more than once.
-- =====================================================================
-- Worker CMMS → Diesel Usage Record takes three photos: the machine's QR
-- label, the pump meter at 0000, and the meter after filling. photo_path keeps
-- the "after" photo (the litres); the other two get their own columns. All
-- three live in the machinery_fuel_record_photos bucket.
alter table public.machinery_fuel_records
  add column if not exists qr_photo_path   text check (char_length(qr_photo_path) <= 300),
  add column if not exists zero_photo_path text check (char_length(zero_photo_path) <= 300);

select count(*) as fuel_records, count(qr_photo_path) as with_qr_photo, count(zero_photo_path) as with_zero_photo
  from public.machinery_fuel_records;
