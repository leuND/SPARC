# Code Walkthrough & Perbandingan

Dokumen ini ada dua bagian: (A) perbandingan template dosen (`iot-local`, PHP + XAMPP + MySQL lokal) dengan SPARC saat ini (FastAPI + TiDB Cloud), dan (B) penjelasan kode `sparc-backend/` dan `sparc-dashboard/` file demi file, fungsi demi fungsi. Sisi firmware sengaja tidak dibahas dan tidak dibaca (Aturan Keras 1). Tidak ada kredensial atau isi `.env` di dokumen ini (Aturan Keras 4); yang disebut hanya nama variabel.

Dibuat dari pembacaan kode tanpa mengubah satu file sumber pun. Nomor baris mengacu ke kondisi repo saat dokumen ini ditulis dan bisa bergeser.

---

# BAGIAN A. Perbandingan template dosen vs SPARC

Perbedaan transport (HTTP POST di template vs MQTT di SPARC) sengaja dilewati. Fokus ke arsitektur dan implementasi.

## A.0 Isi template dosen (`iot-local`)

- `api/config.php`: array PHP berisi host, port, nama database, user, password.
- `api/data.php`: GET, membaca data dari tabel `pengukuran`, boleh difilter `?perangkat=`.
- `api/upload.php`: POST, menerima JSON dari perangkat dan menyimpannya.
- `database.sql`: membuat database dan tabel `pengukuran` plus 3 baris contoh.
- `index.html`, `app.js`, `style.css`: dashboard sederhana (filter perangkat, 3 kartu ringkasan, tabel).
- Kondisi: belum selesai. Contohnya `data.php` dan `upload.php` memakai kolom `jarak`, tetapi `database.sql` tidak membuat kolom itu, dan dashboard tidak menampilkan jarak.

## A.1 Ringkasan singkat

- Runtime. Template: PHP dijalankan Apache per request, tidak ada proses yang hidup terus. SPARC: satu proses Python (uvicorn) yang hidup terus, menjalankan server HTTP dan sekaligus thread MQTT subscriber.
- Database. Template: MySQL lokal di XAMPP. SPARC: TiDB Cloud (kompatibel MySQL, lewat internet, wajib TLS).
- Input data. Template: endpoint `upload.php` dipanggil perangkat. SPARC: backend yang aktif subscribe ke broker, perangkat tidak memanggil backend sama sekali.
- Validasi. Template: manual dengan `if` dan regex. SPARC: model Pydantic `TelemetryPayload`.
- Konfigurasi. Template: file `config.php` di dalam folder web. SPARC: environment variable, dimuat dari `.env` yang di-gitignore.
- Autentikasi tulis. Template: header `X-API-Key`. SPARC: tidak ada (perangkat publish ke broker publik); perintah kontrol juga langsung dari dashboard ke broker.
- Pengujian. Template: tidak ada. SPARC: puluhan tes pytest dengan DB dan MQTT di-mock, plus skrip E2E.

## A.2 PHP/XAMPP + MySQL lokal vs FastAPI + TiDB Cloud

Template: tiap request membuka skrip PHP baru, skrip selesai, semua variabel hilang. Tidak ada state yang dibagi antar request. Ini sederhana dan susah salah, tetapi tidak bisa menjalankan pekerjaan di latar belakang.

SPARC: ada state yang hidup lama (`mqtt_state`, client MQTT, thread loop paho). Konsekuensinya ada hal yang tidak ada di template:
- Perlu `lifespan` untuk menyalakan dan mematikan koneksi MQTT dengan rapi.
- Perlu `threading.Lock` karena status MQTT ditulis oleh thread MQTT dan dibaca oleh thread request HTTP.
- Wajib 1 worker uvicorn. Dengan 2 worker ada 2 subscriber dan setiap pesan tersimpan dobel.
- Hosting gratis yang menidurkan service ikut mematikan subscriber (itu sebabnya ada saran ping berkala ke `GET /`).

Database: TiDB Cloud butuh TLS (`ssl` di `DB_CONFIG`), jaringan bisa lambat atau putus, jadi SPARC memasang `connect_timeout`, `read_timeout`, `write_timeout`. Template di localhost tidak butuh ini.

Zona waktu: template memaksa `SET time_zone = '+07:00'` lalu `NOW()` saat insert (waktu diisi server). SPARC menyimpan kolom `waktu` sebagai TIMESTAMP (UTC), memaksa sesi ke UTC lewat `init_command`, lalu mengubah ke WIB (ISO 8601 dengan `+07:00`) saat membaca di `_normalize_row`. Dua pendekatan berbeda untuk masalah yang sama: jangan sampai jam bergeser.

## A.3 Koneksi dan query database

Sama-sama baik:
- Keduanya pakai parameterized query (`%s` di PyMySQL, `?`/`:nama` di PDO), jadi aman dari SQL injection.
- Keduanya membuat koneksi per operasi dan menutupnya (PHP otomatis di akhir skrip; SPARC eksplisit di `finally`). Tidak ada connection pool di keduanya.

Beda:
- Template `data.php` tidak punya `LIMIT`. Semua baris dikirim. SPARC membatasi `limit` 1..200 dengan `Query(ge=1, le=200)`.
- Template memakai `PDO::ERRMODE_EXCEPTION` dan `FETCH_ASSOC`. SPARC memakai `DictCursor`.
- Template menulis `ORDER BY id DESC` dan SPARC juga (terbaru dulu).
- Template memilih kolom eksplisit; SPARC memakai `SELECT *` (lebih ringkas, tetapi kalau skema bertambah kolom, kolom itu ikut terkirim).
- SPARC punya `check_db()` (`SELECT 1`) untuk health check; template tidak punya.

## A.4 Struktur API dan validasi

Template (`upload.php`) justru lebih ketat di beberapa hal yang SPARC tidak butuh atau belum punya:
- Memeriksa metode (405 + header `Allow`), `Content-Type` (415), isi JSON (400), nilai (422), sukses 201. Urutan status code ini rapi dan layak ditiru kalau suatu hari ada endpoint tulis.
- Menolak nilai di luar rentang fisik (suhu -40..125, kelembapan 0..100, jarak 0..500). SPARC juga punya rentang (`isi_persen` 0..100, `berat_g` sesuai DECIMAL(7,2), `jumlah_paket` sesuai INT) lewat `Field(ge=, le=)`.
- Memeriksa tipe angka secara ketat (`is_int || is_float`), SPARC mendapat ini gratis dari Pydantic.

SPARC lebih kuat di:
- Validasi deklaratif dan satu tempat (`TelemetryPayload`), field asing diabaikan (`extra="ignore"`), `status_kunci` hanya `LOCKED`/`UNLOCKED` lewat `Literal`.
- Parsing boolean yang toleran dan tegas (`parse_bool_flag`): `"0"` pasti false.
- Aturan simpan (`should_save`) dipisah dari validasi sehingga bisa diuji sendiri.
- Parameter `limit` dan `event_type` divalidasi otomatis oleh FastAPI (422 kalau salah).

Bentuk respons: template `{ok: true/false, data|error}`. SPARC `{status: "ok", count, data}`. Kontrak ini ditetapkan di `CLAUDE.md`, jadi dashboard memeriksa `json.status === 'ok'`.

## A.5 Penanganan error

- Template `data.php`: menangkap semua `Throwable` dan mengirim `$e->getMessage()` ke klien. Itu bocor: pesan PDO bisa memuat host dan user database. Template `upload.php` lebih baik (log ke `error_log`, klien hanya dapat "Server error").
- SPARC: pesan mentah tidak pernah ke klien. `/api/logs` membalas teks generik; log server hanya memuat `_err_name(e)` (nama kelas + kode), bukan pesan pymysql yang bisa memuat host.
- SPARC punya lapisan error ekstra yang tidak ada di template: `process_message` tidak pernah melempar exception (JSON rusak, bukan object, skema salah, DB gagal, semuanya dibuang dengan log warning/error), dan `on_message` masih dibungkus `try/except` lagi supaya thread MQTT tidak mati.
- Frontend: template menangkap error di `muatData` dan menampilkan `err.message` ke pengguna. SPARC menampilkan teks tetap ("Gagal memuat ...") dan detail hanya ke `console`.

## A.6 Frontend: state dan pemisahan DOM

Template `app.js` terpisah rapi per tanggung jawab:
- `ambilData()` hanya fetch dan validasi respons, tidak menyentuh DOM.
- `tampilkanRingkasan(data)` dan `tampilkanTabel(data)` hanya merender dari data.
- `muatData()` mengatur alur: status "Memuat...", tombol di-disable, try/catch/finally.
- Tidak ada state global; data selalu mengalir lewat argumen.

SPARC `app.js` lebih kompleks karena ada dua sumber data (MQTT real-time dan REST):
- Ada dua state global: `semuaLogs` dan `timerMuatLog`.
- `renderTabel()` dan `muatLogs()` mengikuti pola template (fetch dipisah dari render).
- Tetapi handler `client.on('message')` mencampur tiga hal: parse JSON, menentukan keputusan (tampilkan banner? muat ulang log?), dan mengubah DOM, semuanya dalam satu fungsi. Inilah yang di desain demo-scenes disarankan dipisah ke `scene-logic.js` (fungsi murni yang bisa diuji `node --test`).
- Hal bagus yang sama-sama dilakukan: memakai `textContent` (bukan `innerHTML`), jadi data dari perangkat tidak bisa menyuntik HTML.

Filter: template memfilter di server (`?perangkat=`). SPARC memfilter di klien dari 30 baris terakhir yang sudah dimuat (`renderTabel`), padahal backend sudah mendukung `event_type`. Artinya filter hanya mencari di 30 baris terakhir.

## A.7 Keamanan dan konfigurasi

- Template: `config.php` ada di folder `api/` yang bisa dijangkau web server; kunci API di `upload.php` ditulis literal di source (`const API_KEY`), jadi ikut ter-commit kalau repo di-push; `data.php` terbuka tanpa autentikasi.
- SPARC: semua rahasia lewat env (`TIDB_*`), `.env` di-gitignore, hanya `.env.example` berisi placeholder. CORS bisa dibatasi lewat `ALLOWED_ORIGINS` (default `*`, longgar). Endpoint uji `POST /api/test-insert` mati secara default (404).
- Kelemahan SPARC yang disengaja atau diterima: `GET /api/logs` tanpa autentikasi; broker publik tanpa autentikasi sehingga siapa pun yang tahu topik `sparc/nuel/command` bisa mengirim perintah (dicatat sebagai R13 di dokumen desain).
- Kelemahan kecil: dashboard memuat library MQTT dari CDN (`unpkg`) dan font dari Google Fonts. Kalau internet venue bermasalah, itu pertama yang gagal, dan service worker tidak meng-cache CDN.

## A.8 Yang bisa diadopsi dari template

1. Urutan status code yang jelas (405, 415, 400, 422, 201) kalau nanti ada endpoint tulis.
2. Pola `ambil / render / orkestrasi` di frontend, untuk memisahkan handler MQTT dari DOM (sudah direncanakan di `scene-logic.js`).
3. Tombol di-disable saat memuat (`finally` mengaktifkan lagi). SPARC belum punya tombol muat ulang manual.
4. `database.sql` sebagai skrip skema yang bisa dijalankan ulang. Skema `sparc_logs` belum ada di repo sebagai file `.sql`; layak didokumentasikan (tanpa mengubah skema).

## A.9 Yang SPARC punya tetapi template tidak

Validasi Pydantic, reconnect MQTT otomatis, health check `mqtt_connected` dan `db_ok`, timeout DB, penanganan zona waktu, tes otomatis dengan mock, PWA (manifest + service worker), responsif <600px, label bahasa Indonesia untuk event.

---

# BAGIAN B. Walkthrough kode SPARC

## B.0 Peta file

- `sparc-backend/main.py`: seluruh backend (konfigurasi, kontrak, DB, MQTT, REST).
- `sparc-backend/requirements.txt`: dependensi dengan versi dikunci.
- `sparc-backend/.env.example`: daftar variabel env dengan nilai placeholder.
- `sparc-backend/README.md`: cara jalan lokal dan panduan deploy.
- `sparc-backend/tests/`: `conftest.py` (fake DB/MQTT), `test_api.py`, `test_payload.py`.
- `sparc-backend/scripts/e2e_mqtt.py`: uji ujung-ke-ujung ke broker asli.
- `sparc-dashboard/index.html`, `config.js`, `app.js`, `style.css`, `sw.js`, `manifest.json`, `assets/`.

## B.1 Alur data besar

1. ESP32 publish JSON telemetri ke topik `sparc/nuel/telemetry` di broker publik.
2. Backend (subscriber) menerima pesan, memvalidasi, memutuskan perlu disimpan atau tidak, lalu INSERT ke tabel `sparc_logs` di TiDB.
3. Dashboard juga subscribe ke topik yang sama lewat WebSocket Secure, jadi kartu (isi, berat, paket, kunci, banner tamper) berubah langsung tanpa lewat backend.
4. Dashboard mengambil riwayat dari `GET /api/logs` untuk tabel.
5. Tombol dashboard (Kunci, Buka Kunci, Tare, Matikan Alarm) publish langsung ke `sparc/nuel/command`. Backend tidak ikut campur.

Kontrak data (`status_kunci`, `tamper_alert`, daftar event, `save_log`) ada di `docs/CONTRACT.md` dan `CLAUDE.md`.

## B.2 `sparc-backend/main.py`

### Header, import, `load_dotenv()` (baris 1-32)
Docstring menjelaskan peran. `load_dotenv()` membaca `.env` ke environment (kalau file tidak ada, tidak error). `logging.basicConfig` mengatur format log dan level dari `LOG_LEVEL`. `log` adalah logger bernama `sparc` yang dipakai di seluruh file.

### `env_bool(name, default)` (baris 38)
Membaca env sebagai boolean. Nilai kosong atau tidak ada memakai default. `1/true/yes/on` dianggap true. Dipakai untuk `MQTT_TLS` dan `ENABLE_TEST_ENDPOINT`. Ada karena `bool("false")` di Python bernilai True, sehingga tidak boleh langsung dikonversi.

### Konfigurasi (baris 45-73)
- `DB_CONFIG`: kamus argumen untuk `pymysql.connect`. Host, port, user, password, nama DB dibaca dari env `TIDB_*`. `cursorclass=DictCursor` membuat hasil query berupa dict. `ssl` diaktifkan karena TiDB Cloud wajib TLS. Tiga timeout (`DB_CONNECT_TIMEOUT`, `DB_READ_TIMEOUT`, `DB_WRITE_TIMEOUT`) mencegah request menggantung. `init_command` memaksa zona waktu sesi UTC.
- `WIB`: zona waktu tetap UTC+7. Dipakai offset tetap (bukan `zoneinfo`) supaya tidak butuh paket tzdata di Windows.
- `MQTT_BROKER`, `MQTT_TLS`, `MQTT_PORT` (otomatis 8883 jika TLS, selain itu 1883), `MQTT_USERNAME`, `MQTT_PASSWORD`, `MQTT_TOPIC`, `MQTT_CLIENT_ID`. Demo EMQX memakai TLS dan kredensial dari `.env`; secret tidak ditulis di source. Client ID diberi akhiran acak (`secrets.token_hex(4)`) supaya tidak bentrok.
- `ALLOWED_ORIGINS`: daftar asal yang diizinkan CORS, dipisah koma, default `*`.
- `ENABLE_TEST_ENDPOINT`: saklar endpoint uji.

### Kontrak data (baris 79-135)
- `SAVED_EVENTS`: `frozenset` berisi 7 event yang disimpan. `TEST_EVENT = "CC_TEST"` adalah penanda data uji.
- `parse_bool_flag(value)`: menerima `bool`, `0/1`, atau string `0/1/true/false` (tidak peka huruf besar). Selain itu `ValueError`. Perhatikan `isinstance(value, bool)` diperiksa dulu karena di Python `bool` adalah subkelas `int`. String `"0"` menjadi False, bukan True (kesalahan klasik).
- `TelemetryPayload` (Pydantic): skema pesan.
  - `event`: string, pola huruf besar/angka/underscore, maksimal 30 karakter (sama dengan kolom `VARCHAR(30)`).
  - `isi_persen`: 0..100. `berat_g`: batas sesuai `DECIMAL(7,2)`. `jumlah_paket`: batas `INT`.
  - `status_kunci`: hanya `LOCKED` atau `UNLOCKED`.
  - `tamper_alert`: boolean, default False. `save_log`: boolean opsional (None artinya tidak dikirim).
  - `extra="ignore"`: field tak dikenal dibuang, sehingga firmware boleh menambah field tanpa merusak backend.
  - `_parse_flag` (validator mode `before`): menjalankan `parse_bool_flag` sebelum Pydantic mengonversi sendiri, supaya aturan `"0"` = False berlaku.
- `should_save(p)`: aturan simpan. Jika `save_log` ada, ikuti nilainya (true simpan, false jangan). Jika tidak ada, simpan hanya kalau `event` ada di `SAVED_EVENTS`. Jadi `TELEMETRY` tidak disimpan, dan `LOCK_CHANGED` lama juga tidak disimpan tanpa `save_log`.

### Database (baris 141-191)
- `get_db_connection()`: membuka koneksi baru. Dipisah sebagai fungsi agar mudah di-mock di tes.
- `_err_name(e)`: membuat ringkasan error seperti `OperationalError(2003)`. Tujuannya log tidak memuat pesan mentah pymysql yang bisa berisi host atau user.
- `insert_log(p)`: INSERT satu baris dengan query berparameter. `tamper_alert` diubah ke 1/0. `commit()` setelah eksekusi, `conn.close()` di `finally` sehingga koneksi tertutup walau error. Kolom `id` dan `waktu` diisi otomatis oleh database.
- `check_db()`: menjalankan `SELECT 1`; True jika berhasil, False jika error (hanya dicatat sebagai warning). Dipakai health check.

### MQTT (baris 197-286)
- `mqtt_state` + `_state_lock` + `_set_connected()`: bendera "terhubung" yang dibagi antara thread MQTT (penulis) dan thread HTTP (pembaca), dilindungi lock.
- `process_message(raw)`: inti pemrosesan satu pesan, mengembalikan string hasil (`invalid`, `skipped`, `saved`, `db_error`) dan tidak pernah melempar exception. Langkahnya: decode UTF-8 + `json.loads` (gagal = invalid); harus berupa object JSON (list/angka = invalid); validasi Pydantic (gagal = invalid, yang dicatat hanya nama field, bukan isinya); `should_save` (tidak = skipped); `insert_log` (gagal = db_error, dicatat); sukses = saved. Mengembalikan string memudahkan tes.
- `on_connect`: dipanggil setiap kali tersambung, termasuk setelah reconnect. Jika broker menolak (`is_failure`), bendera False. Jika sukses, bendera True dan subscribe ulang (QoS 1). Subscribe di sini (bukan sekali saja) penting: setelah putus-nyambung, langganan harus dipasang lagi.
- `on_disconnect`: menandai terputus dan mencatat warning. Reconnect dilakukan otomatis oleh paho.
- `on_message`: membungkus `process_message` dengan `try/except` luar. Kalau exception lolos ke callback paho, thread jaringan MQTT bisa mati dan backend berhenti menerima data diam-diam.
- `create_mqtt_client()`: mewajibkan username/password dari environment, membuat client paho (API versi 2), memasang autentikasi dan callback, `reconnect_delay_set(1, 30)` (jeda reconnect 1 sampai 30 detik), dan TLS jika `MQTT_TLS`.
- `lifespan(app)`: kode start dan stop server. Saat start: `connect_async` (tidak memblokir, server tetap naik walau broker mati) lalu `loop_start` (thread latar yang mengurus koneksi dan reconnect). Saat stop (setelah `yield`): disconnect, hentikan loop, bendera False. Client disimpan di `app.state`.

### REST API (baris 292-376)
- `FastAPI(..., lifespan=lifespan)` dan `CORSMiddleware` (asal dari `ALLOWED_ORIGINS`, metode GET/POST/OPTIONS). Tanpa CORS, browser memblokir dashboard (asal lain) memanggil API.
- `GET /` (`health_check`): mengembalikan `status`, nama layanan, `mqtt_connected`, dan `db_ok` (menjalankan `check_db()` setiap dipanggil, jadi ping berkala juga ikut membangunkan TiDB). Tidak pernah membocorkan detail error.
- `to_wib_iso(dt)`: mengubah datetime dari DB (naif, dianggap UTC) menjadi string ISO WIB seperti `2026-11-13T21:48:13+07:00`.
- `_normalize_row(row)`: memperbaiki satu baris sebelum dikirim: `tamper_alert` dari 0/1 menjadi `true/false`, `waktu` menjadi string WIB. Ini yang membuat kontrak boolean terpenuhi.
- `GET /api/logs`: parameter `limit` (default 30, 1..200) dan `event_type` (opsional, 1..30 karakter). Membuka koneksi, menjalankan SELECT berparameter (dengan atau tanpa filter), mengurutkan `id DESC`, menormalkan baris. Error DB dicatat lalu dibalas 500 dengan pesan generik. Koneksi ditutup di `finally`. Respons: `{"status":"ok","count":n,"data":[...]}`.
- `POST /api/test-insert`: kalau `ENABLE_TEST_ENDPOINT` mati, balas 404 (seolah tidak ada). Kalau aktif, menyisipkan satu baris `CC_TEST` dengan nilai tetap, supaya bisa dibersihkan dengan aman.

Belum ada: `GET /api/events` (direncanakan di dokumen desain, mengembalikan `SAVED_EVENTS` supaya dashboard tidak menyalin daftar event secara manual).

## B.3 Tes backend

- `conftest.py`: mengatur `ENABLE_TEST_ENDPOINT=false`, menambahkan folder backend ke `sys.path`, lalu mengimpor `main`. `FakeCursor`, `FakeConn`, dan `FakeDB` meniru PyMySQL dan mencatat setiap query (`executed`), jumlah commit dan close. `FakeDB.fail=True` membuat koneksi gagal dengan pesan yang sengaja memuat kata "secret-host" untuk membuktikan pesan itu tidak bocor. Fixture `fake_db` mengganti `get_db_connection`; `fake_mqtt` mengganti `create_mqtt_client` dengan `MagicMock`; `client` membuat `TestClient` penuh (lifespan ikut jalan tapi tanpa broker asli).
- `test_payload.py`: parsing `tamper_alert` (termasuk `"0"` = False dan nilai tidak valid ditolak), contoh payload kontrak, payload tidak valid/hilang field, field asing diabaikan, setiap event di `SAVED_EVENTS` tersimpan, daftar sama dengan kontrak, `LOCK_CHANGED` lama dan `TELEMETRY` tidak tersimpan, `save_log` true memaksa simpan dan false memblokir, dan `process_message` tidak pernah melempar (data sampah, skema salah, DB error, `on_message`).
- `test_api.py`: health check (termasuk DB mati tanpa bocor detail), perilaku callback MQTT (reconnect men-subscribe ulang, penolakan broker), lifespan memakai `connect_async`, konfigurasi client, batas `limit` (default, batas diterima, di luar batas ditolak 422), filter `event_type`, DB mati tidak membocorkan detail, koneksi tertutup walau query error, header CORS, endpoint uji mati secara default dan memakai `CC_TEST` saat aktif, tidak ada endpoint command, `env_bool`, konversi UTC ke WIB (termasuk lewat tengah malam), dan sesi DB dipaksa UTC.

Menjalankan: `pytest` dari folder `sparc-backend` (lihat README).

## B.4 `scripts/e2e_mqtt.py`

Skrip manual (bukan bagian pytest) yang butuh backend sungguhan berjalan dan broker. Langkah: ambil jumlah baris sebelum, publish lima pesan ke topik (TELEMETRY, teks bukan JSON, JSON dengan skema salah, bytes biner, `CC_TEST` dengan `save_log: true`), tunggu 6 detik, lalu bandingkan lewat REST API: server masih hidup, `CC_TEST` bertambah tepat 1, `tamper_alert` False, TELEMETRY tidak tersimpan. Exit code 0 jika semua benar. Berat unik acak (`marker`) dipakai untuk mengenali baris milik skrip ini. Semua data uji bertipe `CC_TEST` dan dibersihkan dengan `DELETE ... WHERE event_type = 'CC_TEST'` saja.

## B.5 File pendukung backend

- `requirements.txt`: fastapi, uvicorn (server), pydantic (validasi), PyMySQL + cryptography (koneksi TiDB; `cryptography` diperlukan untuk autentikasi MySQL modern), paho-mqtt, python-dotenv, pytest dan httpx (httpx dibutuhkan `TestClient`). Versi dikunci agar build sama di semua laptop.
- `.env.example`: daftar nama variabel dan placeholder (host TiDB contoh, port, user, password, nama DB, timeout, MQTT, `ALLOWED_ORIGINS`, `ENABLE_TEST_ENDPOINT`, `LOG_LEVEL`). Salin menjadi `.env` lalu isi nilai asli; `.env` tidak di-commit.
- `README.md`: cara jalan lokal, perintah produksi `uvicorn main:app --host 0.0.0.0 --port $PORT --workers 1`, alasan 1 worker, daftar env, catatan hosting gratis yang menidurkan service.

## B.6 `sparc-dashboard/index.html`

- `<head>`: viewport (wajib untuk HP), `theme-color`, ikon, `manifest.json` (PWA), font Google, `style.css`, dan library `mqtt.js` dari CDN (versi dikunci).
- `<body>`: header (logo + lencana status MQTT `#mqtt-status`), banner tamper `#tamper-banner` (awalnya `hidden`, berisi tombol `#btn-mute`), toolbar (filter `#filter-event` dengan 7 opsi sesuai kontrak, tombol `#btn-lock`, `#btn-unlock`, `#btn-tare`), empat kartu (`#val-isi` + bar `#bar-isi`, `#val-berat`, `#val-paket`, `#val-kunci`), teks status `#status-teks`, dan tabel dengan `<tbody id="log-rows">`.
- Skrip dimuat berurutan: `config.js` dulu lalu `app.js`, baru skrip kecil yang mendaftarkan service worker setelah halaman `load`. ID elemen tidak boleh diubah karena dipakai `app.js` (Aturan Keras 6).

## B.7 `sparc-dashboard/config.js`

Satu objek `window.SPARC_CONFIG` berisi `API_BASE` (alamat backend), `MQTT_URL` (WebSocket Secure port 8084), dua topik, dan `LOG_LIMIT`. Saat ini `API_BASE` satu nilai tetap (localhost); rencana di dokumen desain adalah memilihnya otomatis dari `window.location.hostname`.

## B.8 `sparc-dashboard/app.js`

Baris 1-24, konstanta:
- `CFG` mengambil `SPARC_CONFIG` (atau objek kosong), setiap nilai punya cadangan default. `API_BASE` dibersihkan dari garis miring akhir.
- `SAVED_EVENTS`: salinan daftar event tersimpan di sisi dashboard (satu dari beberapa salinan yang direncanakan disatukan lewat `/api/events`).
- `LABEL_KUNCI` dan `LABEL_EVENT`: kamus tampilan bahasa Indonesia. Nilai data tetap `LOCKED`/`UNLOCKED`; hanya tampilannya yang diterjemahkan. `LOCK_CHANGED` dipertahankan agar baris lama di database tetap punya label.

Baris 26-38: referensi elemen DOM diambil sekali di awal, dan dua state global `semuaLogs` (hasil fetch terakhir) serta `timerMuatLog` (untuk debounce).

`keBoolean(v)` (41): menerjemahkan nilai apa pun menjadi boolean (boolean langsung, angka 1, string `1/true`). Sengaja lebih longgar daripada backend dan mengembalikan false untuk hal tak dikenal.

`labelKunci(status)` dan `tampilkanStatusKunci(status)` (48-55): mengubah teks kartu kunci dan menyimpan nilai asli di atribut `data-status`, yang dipakai CSS untuk mewarnai (`#val-kunci[data-status="LOCKED"]`). Baris 58 menetapkan tampilan awal UNLOCKED sebelum perangkat melapor.

Blok MQTT (61-105):
- `mqtt.connect` ke broker lewat WSS dengan `clientId` acak (agar dua tab tidak saling menendang) dan `reconnectPeriod` 3 detik.
- `on('connect')`: lencana jadi "Terhubung" dan subscribe telemetri. Subscribe di dalam handler ini supaya terpasang lagi setiap reconnect.
- `on('close')`: lencana jadi "Terputus".
- `on('message')`: (1) abaikan topik lain; (2) `JSON.parse` dalam `try/catch`, payload rusak diabaikan; (3) pastikan berupa object; (4) perbarui kartu: persen isi dan lebar bar (dibatasi 0..100; merah jika >= 80), berat 1 desimal, jumlah paket, status kunci jika ada; (5) tampilkan atau sembunyikan banner tamper dari `tamper_alert`; (6) tentukan apakah pesan ini "disimpan" (`save_log` jika ada, selain itu cek `SAVED_EVENTS`), dan jika ya jadwalkan `muatLogs` 1 detik lagi dengan debounce (timer sebelumnya dibatalkan) supaya banjir pesan tidak menghasilkan banjir request, dan memberi waktu backend selesai INSERT.

`kirimPerintah(cmd)` (107): kalau MQTT belum tersambung, tampilkan pesan dan berhenti; kalau sudah, publish `{"command": cmd}` ke topik command. Empat tombol dipasang ke fungsi ini (LOCK, UNLOCK, TARE, MUTE_ALARM). Dropdown filter memanggil `renderTabel`.

Blok tabel (124-179):
- `FORMAT_WIB` dan `formatWaktu(w)`: memformat waktu ke zona `Asia/Jakarta` apa pun zona perangkat; kalau tidak bisa di-parse, tampilkan apa adanya.
- `renderTabel()`: menyaring `semuaLogs` sesuai dropdown, mengosongkan `tbody`, lalu membuat baris dengan `createElement` dan `textContent` (aman dari injeksi HTML). Baris dengan `tamper_alert` true diberi kelas `row-tamper`.
- `muatLogs()`: fetch `API_BASE/api/logs?limit=...`, periksa `res.ok` dan `json.status === 'ok'`, simpan ke `semuaLogs`, lalu render. Gagal jaringan atau server ditampilkan sebagai teks status dan detailnya ke console.
- Baris terakhir `muatLogs()` memuat log sekali saat halaman dibuka (tidak menunggu pesan MQTT).

## B.9 `sparc-dashboard/sw.js` dan `manifest.json`

- `sw.js` (service worker): `install` meng-cache daftar file statis (`STATIC_FILES`) lalu `skipWaiting`; `activate` menghapus cache versi lama dan `clients.claim`; `fetch` hanya menangani GET, same-origin, dan path yang ada di daftar. Strateginya network-first: ambil dari jaringan (dan simpan salinan), jika offline pakai cache. Request ke API, broker MQTT, CDN, dan origin lain tidak disentuh sama sekali. Catatan: setiap file statis baru wajib ditambahkan ke `STATIC_FILES` dan nama `CACHE` dinaikkan versinya.
- `manifest.json`: nama, `start_url`, `display: standalone` (terbuka seperti aplikasi), warna, dan ikon. Bersama service worker inilah yang membuat dashboard bisa "Add to Home Screen".

## B.10 `sparc-dashboard/style.css`

Gaya dasar: kontainer, header dan lencana (`.badge.online/.offline`), banner tamper (`.alert-banner`, `.hidden` untuk menyembunyikan), toolbar, tombol berwarna (`.btn-red`, `.btn-blue`, `.btn-neutral`, `.btn-danger`), kartu ringkasan berbasis grid, bar progres, tabel dengan pembungkus yang bisa di-scroll horizontal, pewarnaan status kunci lewat atribut `data-status`, dan sorotan baris tamper (`tr.row-tamper`). Blok `@media (max-width: 600px)` membuat kartu satu kolom, tombol cukup besar untuk jari, dan tabel tetap bisa digeser. Polesan visual lanjutan sengaja diserahkan ke tim Web.

---

# BAGIAN C. Catatan penting sebelum handoff dan demo

Hal-hal yang ditemukan saat membaca kode (tidak ada yang diubah):

1. Filter dropdown hanya menyaring 30 baris terakhir di browser. Jika event yang dicari lebih lama dari itu, tabel tampak kosong padahal datanya ada. Backend sebenarnya sudah mendukung `event_type`.
2. Daftar event tersimpan ada di beberapa tempat (`main.py`, `app.js`, opsi di `index.html`, tes). Rencana `GET /api/events` bertujuan menyatukannya.
3. `on_message` memproses pesan di thread jaringan paho, termasuk INSERT ke TiDB. Jika TiDB lambat (timeout sampai 15 detik), penerimaan pesan MQTT berikutnya ikut tertunda.
4. QoS 1 memungkinkan broker mengirim ulang pesan yang sama; backend tidak melakukan deduplikasi, jadi baris ganda mungkin terjadi pada jaringan buruk.
5. `GET /api/logs` dan `/` terbuka untuk siapa saja dan CORS default `*`. Untuk deploy, isi `ALLOWED_ORIGINS` dengan alamat dashboard.
6. Dashboard bergantung pada CDN `unpkg` untuk library MQTT. Jika jaringan venue memblokirnya atau memblokir WSS 8084, kartu real-time tidak jalan (tabel riwayat tetap bisa jalan lewat backend).
7. Paket gratis hosting dapat menidurkan backend; selama tidur, tidak ada data yang tersimpan. Gunakan ping berkala ke `GET /` dan buka `/` sebelum demo.
8. Nilai awal kartu kunci "Terbuka" hanyalah asumsi sebelum telemetri pertama tiba.
9. Template dosen punya `database.sql`; repo kita belum punya file skema `sparc_logs` (tabel sudah ada di TiDB). Dokumentasi skema (tanpa mengubahnya) membantu tim Data.

Pertanyaan untuk tim: apakah demo memakai backend deploy atau lokal (menentukan `API_BASE` dan `ALLOWED_ORIGINS`), dan apakah jaringan venue sudah dites untuk WSS 8084.
