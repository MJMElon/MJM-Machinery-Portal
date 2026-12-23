import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'

// Worker CMMS preferences, kept on the phone: language (English / Bahasa
// Melayu) and bright / dark mode. Text is written in English in the pages and
// looked up here: t('Send') gives 'Hantar' in Malay. {name} parts are filled
// from the second argument. What is saved to the database (problem, part,
// what was done) stays in English, so the office sees one language.

const MS = {
  // ---- header, start screen
  'Worker CMMS': 'CMMS Pekerja',
  Machinery: 'Jentera',
  Language: 'Bahasa',
  'Machinery breakdown': 'Kerosakan jentera',
  'MachTrek is not open for you yet. Ask the office.': 'MachTrek belum dibuka untuk anda. Sila tanya pejabat.',
  Records: 'Rekod',
  'Which machine broke down?': 'Jentera mana yang rosak?',
  'Tap the machine that broke down': 'Tekan jentera yang rosak',
  'No machine': 'Tiada jentera',
  'No machine is set for daily update yet. The office ticks them in CMMS 2 → Machinery Profile.': 'Belum ada jentera untuk kemas kini harian. Pejabat akan tandakan di CMMS 2 → Profil Jentera.',
  'You cannot send machine requests. Ask the office.': 'Anda tidak boleh hantar permintaan jentera. Tanya pejabat.',
  'Excavator': 'Jengkaut',
  'Tractor': 'Traktor',
  'Generator': 'Genset',
  'Lorry': 'Lori',
  'Light vehicle': 'Kenderaan ringan',
  'Pickup': 'Pikap',
  'Van': 'Van',
  'Bus': 'Bas',
  'Bulldozer': 'Jentolak',
  'Wheel loader': 'Jentera pemuat',
  'Backhoe': 'Backhoe',
  'Forklift': 'Forklift',
  'Crane': 'Kren',
  'Compressor': 'Pemampat',
  'Other': 'Lain-lain',
  Menu: 'Menu',
  Close: 'Tutup',
  Home: 'Laman utama',
  Location: 'Lokasi',
  'Nothing is open here for this system. Ask the office.': 'Tiada modul dibuka di sini untuk sistem ini. Tanya pejabat.',
  'Back to CMMS 2 main page': 'Kembali ke halaman utama CMMS 2',
  'Back to Worker CMMS': 'Kembali ke CMMS Pekerja',
  'Back to Machine Service & Maintenance': 'Kembali ke Servis & Penyelenggaraan Mesin',
  'Log out': 'Log keluar',
  'Change language': 'Tukar bahasa',
  'Dark mode': 'Mod gelap',
  'Bright mode': 'Mod cerah',
  Company: 'Syarikat',
  'Your location': 'Lokasi anda',
  'All locations': 'Semua lokasi',
  'Diesel Usage Record': 'Rekod Penggunaan Diesel',
  'Machine Service & Maintenance': 'Servis & Penyelenggaraan Mesin',
  'No access': 'Tiada akses',
  'No company': 'Tiada syarikat',
  'No company is set up for this app yet. Ask the office.': 'Belum ada syarikat untuk aplikasi ini. Sila tanya pejabat.',
  'Not available': 'Tidak tersedia',
  'Fuel Manage is not enabled for this company.': 'Fuel Manage belum dibuka untuk syarikat ini.',
  'Machinery Manage is not enabled for this company.': 'Machinery Manage belum dibuka untuk syarikat ini.',
  'No access yet': 'Belum ada akses',
  'You cannot send requests for {company}. Ask your admin.': 'Anda tidak boleh menghantar permohonan untuk {company}. Tanya admin anda.',
  'You cannot add fuel records for {company}. Ask your admin.': 'Anda tidak boleh menambah rekod diesel untuk {company}. Tanya admin anda.',
  'Worker CMMS is not open for you in {company}. Ask the office to tick Worker CMMS for you in CMMS 2 User Access.':
    'Worker CMMS belum dibuka untuk anda di {company}. Minta pejabat tandakan Worker CMMS untuk anda dalam CMMS 2 User Access.',
  'You cannot add fuel records for {company}. Ask your admin to tick “Add records” for you (Estate Fuel Record).':
    'Anda tidak boleh menambah rekod diesel untuk {company}. Minta admin tandakan “Add records” (Estate Fuel Record) untuk anda.',
  'Could not load.': 'Tidak dapat memuatkan.',
  'Could not send. Please try again.': 'Tidak dapat dihantar. Sila cuba lagi.',

  // ---- machine service & maintenance: start
  'What do you want to record?': 'Apa yang anda mahu rekod?',
  'Need a mechanic': 'Perlukan mekanik',
  'Repair request · machine has a problem': 'Permohonan baiki · mesin ada masalah',
  'I fixed something': 'Saya sudah baiki',
  'Corrective · e.g. changed a tyre, hose, battery': 'Pembaikan · cth. tukar tayar, hos, bateri',
  'Request a service': 'Mohon servis',
  'Preventive · when the machine is due': 'Pencegahan · apabila mesin sampai masa servis',
  'Your requests': 'Permohonan anda',
  'Open requests': 'Permohonan terbuka',
  'By {name}': 'Oleh {name}',
  'Sent by': 'Dihantar oleh',
  'Nothing sent yet.': 'Belum ada yang dihantar.',
  Case: 'Kes',
  Machine: 'Mesin',
  Request: 'Permohonan',
  Done: 'Selesai',
  'Sent to supplier': 'Dihantar ke pembekal',
  Approved: 'Diluluskan',
  'Waiting approval': 'Menunggu kelulusan',
  Recorded: 'Direkodkan',
  'At workshop': 'Di bengkel',
  Pending: 'Belum selesai',

  // ---- shared by the forms
  Back: 'Kembali',
  Location: 'Lokasi',
  'Choose…': 'Pilih…',
  'No machine in this location.': 'Tiada mesin di lokasi ini.',
  Video: 'Video',
  Remove: 'Buang',
  'Photo of the meter': 'Gambar meter',
  'Meter reading': 'Bacaan meter',
  'Sending…': 'Menghantar…',
  Send: 'Hantar',
  'Choose the machine.': 'Pilih mesin.',
  'Sent · Case {no}': 'Dihantar · Kes {no}',
  'The office has it now. You can still add photos by WhatsApp with “{no}” in the caption.':
    'Pejabat sudah menerimanya. Anda masih boleh tambah gambar melalui WhatsApp dengan “{no}” dalam kapsyen.',
  'Last reading: {smu} {unit} on {date}': 'Bacaan terakhir: {smu} {unit} pada {date}',
  'The reading is lower than the last one ({smu} {unit}). Send anyway?': 'Bacaan lebih rendah daripada yang terakhir ({smu} {unit}). Hantar juga?',

  // ---- need a mechanic
  'Repair request': 'Permohonan baiki',
  'What is the problem?': 'Apa masalahnya?',
  "Won't start": 'Tidak boleh hidup',
  Leaking: 'Bocor',
  Noise: 'Bunyi bising',
  Overheat: 'Terlalu panas',
  'Tyre / track': 'Tayar / trek',
  Electrical: 'Elektrik',
  Others: 'Lain-lain',
  'Tell us more (optional)': 'Terangkan lagi (pilihan)',
  'e.g. Hydraulic leak at boom cylinder': 'cth. Hidraulik bocor di silinder boom',
  'Can the machine still work?': 'Mesin masih boleh bekerja?',
  'Yes, still working': 'Ya, masih boleh',
  'No, stopped': 'Tidak, berhenti',
  '“Stopped” counts as a breakdown from today until the case is solved.': '“Berhenti” dikira sebagai kerosakan dari hari ini sehingga kes selesai.',
  'Photos or video': 'Gambar atau video',
  'Hour meter (SMU) · optional': 'Meter jam (SMU) · pilihan',
  'Send to office': 'Hantar ke pejabat',
  'A case number is made (e.g. #8). The office picks the mechanic or workshop. You can still add photos by WhatsApp with “#8”.':
    'Nombor kes akan diberi (cth. #8). Pejabat akan pilih mekanik atau bengkel. Anda masih boleh tambah gambar melalui WhatsApp dengan “#8”.',
  'Say what the problem is.': 'Nyatakan masalahnya.',
  'Can the machine still work? Choose Yes or No.': 'Mesin masih boleh bekerja? Pilih Ya atau Tidak.',

  // ---- I fixed something
  Corrective: 'Pembaikan',
  'Record a repair': 'Rekod pembaikan',
  'Hour meter (SMU)': 'Meter jam (SMU)',
  'What part?': 'Bahagian mana?',
  Tyre: 'Tayar',
  Battery: 'Bateri',
  'Hydraulic hose': 'Hos hidraulik',
  Engine: 'Enjin',
  Brake: 'Brek',
  'What was done?': 'Apa yang dibuat?',
  Changed: 'Tukar',
  Repaired: 'Baiki',
  Adjusted: 'Laras',
  'Note (optional)': 'Catatan (pilihan)',
  'e.g. Front left tyre burst': 'cth. Tayar depan kiri pecah',
  'Parts used (optional)': 'Alat ganti digunakan (pilihan)',
  'e.g. Tyre 12.5/80-18': 'cth. Tayar 12.5/80-18',
  Part: 'Alat ganti',
  Quantity: 'Kuantiti',
  '+ Another part': '+ Alat ganti lain',
  Photos: 'Gambar',
  '+ Before': '+ Sebelum',
  '+ After': '+ Selepas',
  before: 'sebelum',
  after: 'selepas',
  meter: 'meter',
  'Machine stopped': 'Mesin berhenti',
  From: 'Dari',
  'Fixed on': 'Dibaiki pada',
  'Machine did not stop? Leave both empty. Not fixed yet? Leave “Fixed on” empty — the job stays Open.':
    'Mesin tidak berhenti? Biarkan kedua-duanya kosong. Belum dibaiki? Biarkan “Dibaiki pada” kosong — kerja kekal Terbuka.',
  'Choose the part.': 'Pilih bahagian.',
  'Choose what was done.': 'Pilih apa yang dibuat.',
  'Fill in “From” as well, or clear “Fixed on”.': 'Isi “Dari” juga, atau kosongkan “Dibaiki pada”.',
  '“Fixed on” cannot be before “From”.': '“Dibaiki pada” tidak boleh sebelum “Dari”.',

  // ---- request a service
  Preventive: 'Pencegahan',
  'Hour meter (SMU) now': 'Meter jam (SMU) sekarang',
  'Enter the meter reading.': 'Masukkan bacaan meter.',
  'Too early. You can request from {from} {unit}.': 'Terlalu awal. Anda boleh mohon mulai {from} {unit}.',
  'No service schedule is set for this machine yet, so it cannot be checked here. You can still send; the office will check it.':
    'Jadual servis belum ditetapkan untuk mesin ini, jadi tidak dapat disemak di sini. Anda masih boleh hantar; pejabat akan semak.',
  'Last service': 'Servis terakhir',
  'This service': 'Servis kali ini',
  '{interval} {unit} service at {due} {unit}': 'Servis {interval} {unit} pada {due} {unit}',
  'In the service window ({gap}). You can send.': 'Dalam tempoh servis ({gap}). Anda boleh hantar.',
  'due now': 'sampai masa sekarang',
  '{n} {unit} early': 'awal {n} {unit}',
  '{n} {unit} over': 'lebih {n} {unit}',
  'Too early. {more} {unit} more — you can request from {from} {unit}.': 'Terlalu awal. {more} {unit} lagi — anda boleh mohon mulai {from} {unit}.',
  'Late by {n} {unit}. Send the request now.': 'Lewat {n} {unit}. Hantar permohonan sekarang.',
  'Preferred date': 'Tarikh pilihan',
  'Will be sent to:': 'Akan dihantar kepada:',
  'the office (it picks the workshop)': 'pejabat (pejabat pilih bengkel)',
  ' · after the office approves': ' · selepas pejabat luluskan',
  'Send request': 'Hantar permohonan',
  'Meter reading wrong? Retake the photo and fix the number.': 'Bacaan meter salah? Ambil gambar semula dan betulkan nombor.',

  // ---- request service & repair / in house
  'Request service & repair': 'Mohon servis & baiki',
  'In house service & repair': 'Servis & baiki sendiri',
  'Service when due · repair when the machine has a problem': 'Servis bila tiba masa · baiki bila mesin ada masalah',
  'Done by our own people': 'Dibuat oleh pekerja kita sendiri',
  'Choose Service or Repair.': 'Pilih Servis atau Baiki.',
  'Could not read the meter. Type the reading.': 'Meter tidak dapat dibaca. Taip bacaan.',
  'Choose the machine to see its service window.': 'Pilih mesin untuk lihat tempoh servis.',
  'Enter the hour meter to check the service window.': 'Masukkan meter jam untuk semak tempoh servis.',
  'Send Request': 'Hantar Permohonan',
  Service: 'Servis',
  Repair: 'Baiki',

  'Tell us more — write it, or record a voice message': 'Ceritakan lagi — tulis, atau rakam mesej suara',
  'Record voice message': 'Rakam mesej suara',
  'Recording {time} — tap to stop': 'Merakam {time} — tekan untuk berhenti',
  'Delete voice message': 'Padam mesej suara',
  Delete: 'Padam',
  'Nothing was recorded. Try again.': 'Tiada apa yang dirakam. Cuba lagi.',
  'The microphone could not be used. Allow the microphone for this app and try again.': 'Mikrofon tidak dapat digunakan. Benarkan mikrofon untuk aplikasi ini dan cuba lagi.',
  'Choose what the problem is.': 'Pilih apa masalahnya.',
  'Tick what the problem is.': 'Tandakan apa masalahnya.',
  'Others: write the problem or record a voice message.': 'Lain-lain: tulis masalah atau rakam mesej suara.',
  'Take at least 1 photo or video.': 'Ambil sekurang-kurangnya 1 gambar atau video.',
  'Photo / video': 'Gambar / video',
  'Add more': 'Tambah lagi',
  voice: 'suara',

  // ---- pending requests, status, record done, urgent
  'Pending requests': 'Permohonan belum selesai',
  'Your request': 'Permohonan anda',
  'Service request': 'Permohonan servis',
  Problem: 'Masalah',
  'Status updates': 'Status terkini',
  'Request sent': 'Permohonan dihantar',
  'Approved by the office': 'Diluluskan oleh pejabat',
  'Update from HQ': 'Makluman dari HQ',
  'Sent to workshop {name}': 'Dihantar ke bengkel {name}',
  Reopened: 'Dibuka semula',
  'No update from HQ yet.': 'Belum ada makluman dari HQ.',
  'Record service done': 'Rekod servis siap',
  'Record repair done': 'Rekod pembaikan siap',
  'When the work is finished, record it here. The request then closes.': 'Apabila kerja siap, rekod di sini. Permohonan akan ditutup.',
  'This request was not found.': 'Permohonan ini tidak dijumpai.',
  'Request closed': 'Permohonan ditutup',
  'This request is already done or closed. Nothing more to record.': 'Permohonan ini sudah siap atau ditutup. Tiada lagi untuk direkod.',
  'Request {no}': 'Permohonan {no}',
  'Recorded · Case {no}': 'Direkod · Kes {no}',
  'The request is closed. The office sees the work done.': 'Permohonan ditutup. Pejabat nampak kerja yang siap.',
  'Saved as done. The office sees it under Solved.': 'Disimpan sebagai siap. Pejabat nampak di bawah Selesai.',
  Urgent: 'Segera',
  'Urgent ✓': 'Segera ✓',
  'The office sees this request at the top, as urgent.': 'Pejabat akan nampak permohonan ini di atas, sebagai segera.',

  // ---- in house service & repair
  'Maintenance Section': 'Bahagian Penyelenggaraan',
  'Photo of service': 'Gambar servis',
  'Photo of repair': 'Gambar pembaikan',
  'Take at least 1 photo.': 'Ambil sekurang-kurangnya 1 gambar.',
  'Tick at least 1 part of the Maintenance Section.': 'Tandakan sekurang-kurangnya 1 bahagian penyelenggaraan.',
  'Early by {n} {unit}.': 'Awal {n} {unit}.',
  'Late by {n} {unit}.': 'Lewat {n} {unit}.',
  'No service schedule is set for this machine yet.': 'Jadual servis belum ditetapkan untuk mesin ini.',
  'Take a photo of the hour meter.': 'Ambil gambar meter jam.',
  'Air conditioner': 'Penghawa dingin',
  'Air intake & exhaust system': 'Sistem masukan udara & ekzos',
  Axle: 'Gandar',
  'Brake system': 'Sistem brek',
  'Bucket / trailer': 'Baldi / treler',
  'Electric & wiring system': 'Sistem elektrik & pendawaian',
  'Fuel system': 'Sistem bahan api',
  'Hydraulic system': 'Sistem hidraulik',
  'Radiator & cooling system': 'Sistem radiator & penyejukan',
  'Spring & absorber': 'Spring & penyerap hentakan',
  'Steering system': 'Sistem stereng',
  'Transmission & clutch system': 'Sistem transmisi & klac',
  'Tyre, tube & rim': 'Tayar, tiub & rim',
  Undercarriage: 'Bahagian bawah (undercarriage)',

  // ---- diesel usage record
  '✓ Before (meter at 0000)': '✓ Sebelum (meter pada 0000)',
  Before: 'Sebelum',
  '✓ {n} litres': '✓ {n} liter',
  'Still not read? Keep the last photo as:': 'Masih tidak dibaca? Simpan gambar terakhir sebagai:',
  'It is marked unchecked; you choose the machine or type the litres on the next screen.': 'Ia ditanda tidak disemak; anda pilih mesin atau taip liter di skrin seterusnya.',
  'It is marked unchecked; you type the litres on the next screen.': 'Ia ditanda tidak disemak; anda taip liter di skrin seterusnya.',
  'Tap to take it again': 'Tekan untuk ambil semula',
  'Tap a photo to take it again.': 'Tekan gambar untuk ambil semula.',
  'After': 'Selepas',
  Retake: 'Ambil semula',
  'Use the phone camera': 'Guna kamera telefon',
  'Proceed to save': 'Teruskan simpan',
  'Save this photo as:': 'Simpan gambar ini sebagai:',
  'Tap to open the camera': 'Tekan untuk buka kamera',
  'Several machines match — choose on the next screen.': 'Beberapa mesin sepadan — pilih di skrin seterusnya.',
  '“{text}” is not a machine of {company}. Take the plate or the number label again.': '“{text}” bukan mesin {company}. Ambil semula gambar plat atau label nombor.',
  'Plate, number label or meter not clear — please take it again.': 'Plat, label nombor atau meter tidak jelas — sila ambil semula.',
  'The plate / label was not read — choose the machine above.': 'Plat / label tidak dibaca — pilih mesin di atas.',
  'Several machines match the photo — choose the right one above.': 'Beberapa mesin sepadan dengan gambar — pilih yang betul di atas.',
  'Checking the photo…': 'Menyemak gambar…',
  '{machine} is inactive or takes no fuel.': '{machine} tidak aktif atau tidak guna bahan api.',
  'Could not read the meter — please take it again.': 'Meter tidak dapat dibaca — sila ambil semula.',
  'Meter not reset — it shows {n}, not 0000.': 'Meter belum disifarkan — ia menunjukkan {n}, bukan 0000.',
  'Start again': 'Mula semula',
  Cancel: 'Batal',
  'Plate / machine': 'No. plat / mesin',
  'The meter was not read — type the litres.': 'Meter tidak dibaca — taip liter.',
  Time: 'Masa',
  'Recorded by': 'Direkod oleh',
  'Photos — tap one to take it again': 'Gambar — tekan untuk ambil semula',
  unchecked: 'tidak disemak',
  Submit: 'Hantar',
  'Please take a photo.': 'Sila ambil gambar.',
  'Read from the photo. Check the number.': 'Dibaca daripada gambar. Semak nombor.',
  'Could not read the meter. Type the litres.': 'Meter tidak dapat dibaca. Taip jumlah liter.',
  'Take a photo of the meter first.': 'Ambil gambar meter dahulu.',
  'Choose the machine or vehicle.': 'Pilih mesin atau kenderaan.',
  'Enter the litres taken.': 'Masukkan liter yang diambil.',
  Sent: 'Dihantar',
  'Add another': 'Tambah lagi',
  'Saved on this phone': 'Disimpan dalam telefon ini',
  'No signal. It is sent by itself when the signal is back — keep the app installed.': 'Tiada isyarat. Ia dihantar sendiri apabila ada isyarat — jangan buang aplikasi ini.',
  'No signal — showing the last saved data.': 'Tiada isyarat — menunjukkan data terakhir yang disimpan.',
  '{n} waiting to send. Sent by itself when the signal is back.': '{n} menunggu untuk dihantar. Dihantar sendiri apabila ada isyarat.',
  'Send now': 'Hantar sekarang',
  'Not sent': 'Tidak dihantar',
  'Try again': 'Cuba lagi',
  'Remove': 'Buang',
  'Remove this from the phone? It will not be sent.': 'Buang ini dari telefon? Ia tidak akan dihantar.',
  'Take again': 'Ambil semula',
  'Take photo': 'Ambil gambar',
  'Machine / vehicle': 'Mesin / kenderaan',
  'Machine or vehicle': 'Mesin atau kenderaan',
  'Diesel taken (litres)': 'Diesel diambil (liter)',
  Litres: 'Liter',
  'Reading the photo…': 'Membaca gambar…',
  'Reading the meter from the photo…': 'Membaca meter daripada gambar…',
  'More than the tank ({tank} L). Check the number.': 'Lebih daripada tangki ({tank} L). Semak nombor.',
  Date: 'Tarikh',
  'Sent by you today': 'Dihantar oleh anda hari ini',
  'Diesel tank': 'Tangki diesel',
  'Which diesel tank?': 'Tangki diesel yang mana?',
  '{place} has more than one tank. Choose the one you are taking diesel from.': '{place} ada lebih daripada satu tangki. Pilih tangki yang anda ambil diesel.',
  'Choose the tank you are taking diesel from.': 'Pilih tangki yang anda ambil diesel.',
  'Choose the diesel tank.': 'Pilih tangki diesel.',
  'Choose the tank the diesel came out of.': 'Pilih tangki diesel yang digunakan.',
  'Choose the diesel tank…': 'Pilih tangki diesel…',
  'All months': 'Semua bulan',
  'All machines': 'Semua jentera',
  'Month': 'Bulan',
  'Service & repair history': 'Sejarah servis & pembaikan',
  'No open case.': 'Tiada kes terbuka.',
  '{n} closed': '{n} ditutup',
  'Closed cases': 'Kes ditutup',
  'No closed case yet.': 'Belum ada kes ditutup.',
  'Closed {date}': 'Ditutup {date}',
  'All': 'Semua',
  'History': 'Sejarah',
  'Diesel history': 'Sejarah diesel',
  '{n} records': '{n} rekod',
  '1 record': '1 rekod',
  'No records yet.': 'Belum ada rekod.',
  'Show more': 'Tunjuk lagi',
  'Refresh': 'Muat semula',
  'No photo': 'Tiada gambar',
  'Could not open the photos.': 'Tidak dapat buka gambar.',
  'Before (meter at 0000)': 'Sebelum (meter pada 0000)',
  'After (litres)': 'Selepas (liter)',
  'Machine (plate / label)': 'Mesin (plat / label)',
  'Meter reader': 'Pembaca meter',
  'Edit': 'Ubah',
  'Save': 'Simpan',
  'Cancel': 'Batal',
  'Litres': 'Liter',
  'Saving…': 'Menyimpan…',
  'Could not save.': 'Tidak dapat simpan.'
}

const LANG_KEY = 'opp_lang' // Mantap's language setting (EN / BM in the user menu)
const THEME_KEY = 'mjm-worker-theme'
const read = (key, allowed, fallback) => {
  try {
    const v = localStorage.getItem(key)
    return allowed.includes(v) ? v : fallback
  } catch {
    return fallback
  }
}
const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s)
const english = (s, vars) => fill(s, vars)

const Prefs = createContext({ lang: 'en', theme: 'light', t: english, setLang() {}, setTheme() {} })

export function WorkerPrefs({ children }) {
  const [lang, setLangState] = useState(() => {
    // BM is the default for everyone (once per device, put back BM; then the person's own choice stays)
    try { if (!localStorage.getItem('opp_lang_bm1')) { localStorage.setItem(LANG_KEY, 'ms'); localStorage.setItem('opp_lang_bm1', '1') } } catch { /* private mode */ }
    return read(LANG_KEY, ['en', 'ms'], 'ms')
  })
  const [theme, setThemeState] = useState(() => read(THEME_KEY, ['light', 'dark'], 'light'))
  const save = (key, v) => {
    try {
      localStorage.setItem(key, v)
    } catch {
      // private mode: just not remembered
    }
  }
  const setLang = useCallback((v) => {
    setLangState(v)
    save(LANG_KEY, v)
  }, [])
  const setTheme = useCallback((v) => {
    setThemeState(v)
    save(THEME_KEY, v)
  }, [])
  // The page behind the app (seen when scrolling past the ends) follows the mode too.
  useEffect(() => {
    document.body.classList.toggle('wk-dark-body', theme === 'dark')
    return () => document.body.classList.remove('wk-dark-body')
  }, [theme])
  const t = useCallback((s, vars) => fill(lang === 'ms' ? MS[s] ?? s : s, vars), [lang])
  const value = useMemo(() => ({ lang, theme, t, setLang, setTheme }), [lang, theme, t, setLang, setTheme])
  return <Prefs.Provider value={value}>{children}</Prefs.Provider>
}

export const usePrefs = () => useContext(Prefs)
/** t('English text', { vars }) → the text in the chosen language. */
export const useT = () => useContext(Prefs).t
