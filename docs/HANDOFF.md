# HANDOFF — Refactor backend & dashboard SPARC

Tanggal: 2026-11-15. Semua perubahan di-commit **lokal** (tidak ada push/remote/deploy).
Kontrak data acuan: [`CONTRACT.md`](CONTRACT.md).

```
96dc756 Tugas B: dashboard pakai FastAPI, kontrak LOCKED/UNLOCKED, PWA, responsif; arsip XAMPP; docs/CONTRACT.md
1891e9f backend: batasi event (VARCHAR 30) dan berat_g (DECIMAL 7,2) sesuai skema
d6b2354 Tugas A: refactor backend (validasi Pydantic, aturan simpan, MQTT non-blocking, tes)
89fdff9 baseline sebelum refactor
```

Revert satu tugas: `git revert <hash>`.

## Apa yang diubah per file

### Root
- `.gitignore` — isi lama dipertahankan, ditambah `.env`, `**/.env`, `__pycache__/`, `*.pyc`, `.venv/`,
  `venv/`, `_archive/**/config.php`, plus `sparc-dashboard/api/config.php` (supaya kredensial XAMPP
  tidak ikut baseline), `.pytest_cache/`, `.cache/`, `compile_commands.json` (artefak build, tidak disentuh).
- Repo git baru dengan `core.autocrlf=false` supaya git tidak pernah menulis ulang line ending file firmware.
- `docs/CONTRACT.md` — kontrak data final (topik, field, event, aturan simpan, API, catatan firmware).
- `docs/HANDOFF.md` — dokumen ini.

### `sparc-backend/`
- `main.py` — ditulis ulang:
  - Validasi `TelemetryPayload` (Pydantic): `event` `^[A-Z0-9_]{1,30}$`, `isi_persen` 0–100,
    `berat_g` ±99999.99, `jumlah_paket` ≥ 0, `status_kunci` ∈ {LOCKED, UNLOCKED}, `tamper_alert`
    bool (terima 0/1, "0"/"1"/"true"/"false"; `"0"` = false), `save_log` opsional. Field lain diabaikan.
  - `process_message()` tidak pernah melempar exception (JSON rusak, biner, bukan object, skema salah,
    DB error → log warning/error lalu dibuang). `on_message` dibungkus try/except tambahan.
  - Aturan simpan `should_save()` sesuai kontrak.
  - MQTT: `connect_async()` + `loop_start()`, `reconnect_delay_set(1, 30)`, subscribe ulang di
    `on_connect`, log di `on_disconnect`, client ID `sparc-backend-<hex acak>`, opsi TLS (`MQTT_TLS`).
  - Konfigurasi env: `MQTT_BROKER`, `MQTT_PORT`, `MQTT_TOPIC_TELEMETRY`, `MQTT_TLS`,
    `ALLOWED_ORIGINS`, `ENABLE_TEST_ENDPOINT`, `DB_*_TIMEOUT`, `LOG_LEVEL`.
  - DB: `connect_timeout`/`read_timeout`/`write_timeout`, koneksi selalu ditutup di `finally`.
  - `GET /` melaporkan `mqtt_connected` & `db_ok` (`SELECT 1`); error hanya dicatat sebagai nama tipe
    (pesan mentah pymysql bisa memuat host/user, jadi tidak pernah dikirim ke klien/log).
  - `GET /api/logs`: `limit` `Query(30, ge=1, le=200)`, filter `event_type`, `tamper_alert` dikembalikan
    sebagai boolean, format `{"status":"ok","count":n,"data":[...]}`.
  - `POST /api/test-insert`: 404 kecuali `ENABLE_TEST_ENDPOINT=true`; memakai `event_type = "CC_TEST"`.
- `requirements.txt` — versi dikunci sesuai yang terpasang dan lulus tes (termasuk `pytest`, `httpx`).
- `.env.example` — placeholder saja.
- `README.md` — jalan lokal, tes, endpoint, daftar env var, start command produksi, alasan wajib
  `--workers 1`, catatan sleep Render/Koyeb (ping berkala `GET /`).
- `tests/` — 89 tes pytest (DB & MQTT di-mock): aturan simpan, parsing `tamper_alert`, validasi payload,
  batas `limit`, filter `event_type`, koneksi ditutup saat error, tidak bocor kredensial, endpoint test
  mati default, konversi waktu ke WIB, `connect_async` dipakai, konfigurasi client MQTT, tidak ada endpoint command.
- `scripts/e2e_mqtt.py` — skrip E2E (publish ke broker → verifikasi lewat API).

### `sparc-dashboard/`
- `api/`, `bridge/` → dipindah ke `_archive/xampp/` (tidak dihapus; `config.php` di sana tetap di-ignore).
- `config.js` (baru) — `API_BASE` (default `http://localhost:8000`), URL broker, topik, `LOG_LIMIT`.
- `app.js` — `fetch(API_BASE + '/api/logs?limit=30')`, cek `json.status === 'ok'`, muat log sekali saat
  halaman dibuka, muat ulang hanya untuk event yang tersimpan (debounce 1 dtk, bukan setiap TELEMETRY),
  `tamper_alert` dibaca bool/0/1/string, label UI Indonesia (Terkunci/Terbuka, Paket Masuk, dst.)
  sementara nilai data tetap `LOCKED`/`UNLOCKED`, client ID MQTT acak, perintah tidak dikirim saat MQTT putus.
- `index.html` — opsi filter sesuai kontrak (+`PIN_WRONG`), default status kunci `Terbuka`
  (`data-status="UNLOCKED"`), `config.js` dimuat sebelum `app.js`, `manifest.json`, `theme-color`,
  registrasi service worker, MQTT.js dikunci ke `mqtt@5.16.1`. **Tidak ada `id` yang diubah.**
- `manifest.json` (baru) — nama SPARC, ikon `assets/SPARC_logo_icon_square.png` (1058×1058), `standalone`.
- `sw.js` (baru) — cache hanya daftar file statis same-origin (network-first, fallback cache offline).
  API, broker WSS, CDN, dan origin lain tidak di-cache.
- `style.css` — warna status kunci, baris tamper, `@media (max-width: 600px)`: kartu 1 kolom, tombol/select
  lebar penuh min 44px, tabel scroll horizontal.
- `readme_sparc_dashboard.md` — ditulis ulang untuk arsitektur FastAPI + TiDB (tanpa XAMPP/PHP).

## Hasil tes

| Uji | Hasil |
|---|---|
| `pip install -r requirements.txt` di venv (Python 3.14.3) | OK |
| `pytest -q` | **89 passed** (1 warning deprecation httpx dari Starlette, tidak berpengaruh) |
| `uvicorn main:app --port 8000` → `GET /` | `{"status":"online","mqtt_connected":true,"db_ok":true}` |
| `GET /api/logs?limit=0` / `POST /api/test-insert` (default) | 422 / 404 |
| E2E `TELEMETRY` | **tidak** tersimpan ✔ |
| E2E `CC_TEST` + `save_log: true` | tersimpan tepat 1 baris, `tamper_alert` "0" → `false` ✔ |
| E2E bukan JSON, biner, skema salah (`TERBUKA`) | dibuang dengan warning, server tetap hidup & `mqtt_connected:true` ✔ |
| Pembersihan | `DELETE FROM sparc_logs WHERE event_type = 'CC_TEST'` → 1 baris dihapus, sisa 0 `CC_TEST` |
| Dashboard `python -m http.server 5500` | `app.js` memanggil `/api/logs` sukses, CORS `*` OK, tabel terisi, MQTT Terhubung, tanpa error konsol |
| Real-time dashboard (publish TELEMETRY LOCKED, tamper 1) | kartu 85% / 777.5 g / 3 / "Terkunci", banner tamper tampil ✔ |
| PWA (Edge headless) | SW terdaftar & mengontrol halaman; cache hanya 8 file statis; di lebar ~500px kartu 1 kolom, tombol 44px, tabel `overflow-x:auto` |

Catatan: browser pane bawaan aplikasi tidak mengizinkan registrasi service worker (sw.js tidak pernah
di-request), jadi PWA diverifikasi lewat Edge headless. Semua proses background (uvicorn, http.server,
Edge) sudah dimatikan. Data di TiDB tidak diubah selain baris `CC_TEST` yang dibuat lalu dihapus.

## Belum selesai / butuh keputusan manusia

1. **Firmware MQTT**: sengaja belum dibuat. Ikuti `docs/CONTRACT.md`.
2. **Deploy** *(ditunda)*: belum dilakukan. Saat deploy, isi env di Render/Koyeb, set `ALLOWED_ORIGINS`
   ke URL dashboard, ubah `API_BASE` di `sparc-dashboard/config.js`, dan pasang ping berkala ke `GET /`.
3. **Autentikasi dashboard publik** *(ditunda)*: demo lokal memakai EMQX Cloud Serverless dengan
   kredensial lokal dan TLS. Kredensial MQTT yang dipakai browser dapat dilihat pengunjung jika
   dashboard dipublikasikan. Sebelum deploy, pilih antara user khusus dengan ACL topic minimum atau
   arsitektur backend-mediated; jangan deploy atau memakai ulang kredensial demo lokal.

### Sudah diputuskan & dikerjakan (putaran kedua)

- **Baris `TEST_CONNECTION`** (id 1) dihapus atas permintaan langsung pemilik proyek
  (`DELETE ... WHERE event_type = 'TEST_CONNECTION' AND id = 1`, 1 baris). Tabel `sparc_logs` sekarang kosong.
- **Skema DB** diverifikasi langsung ke TiDB (`SHOW COLUMNS`, hanya baca) dan cocok dengan batas validasi
  backend. Ditambah batas atas `jumlah_paket` ≤ 2147483647 (kolom `INT`).
- **Zona waktu WIB**: kolom `waktu` bertipe `TIMESTAMP` (disimpan UTC). Sesi DB backend dipaksa
  `time_zone = '+00:00'`, lalu `GET /api/logs` mengembalikan `waktu` sebagai ISO 8601 WIB
  (`2026-11-15T15:39:14+07:00`). Dashboard menampilkannya selalu dalam WIB (`Asia/Jakarta`), apa pun zona
  waktu perangkat. Diuji live: baris `CC_TEST` baru menunjukkan jam yang sama dengan jam WIB lokal, lalu dihapus.
  Cache service worker dinaikkan ke `sparc-static-v2`.

## Checklist tim

**Mekanik**
- [ ] Pastikan sensor ToF (VL53L0X) terpasang tegak lurus dasar kabinet supaya `isi_persen` 0–100 masuk akal.
- [ ] Load cell tidak tertekan dinding/pintu (berat negatif besar akan ditolak backend di luar ±99999.99 g).
- [ ] Uji sensor tamper/pintu saat `LOCKED` → harus memicu `TAMPER_ALERT`.

**Kalibrator**
- [ ] Kalibrasi HX711 (faktor skala) dan catat; `TARE` dari dashboard harus mengembalikan berat ≈ 0.
- [ ] Tentukan ambang "paket masuk/diambil" (selisih berat & waktu stabil) untuk memicu
      `PACKAGE_DEPOSITED`/`PACKAGE_REMOVED`.
- [ ] Tentukan jarak ToF kosong vs penuh untuk rumus `isi_persen`.

**Data**
- [ ] Cek `GET /api/logs?event_type=...` per event setelah firmware jalan.
- [ ] Jangan pernah jalankan backend >1 worker/instance (data dobel).

**Web**
- [ ] Ubah `API_BASE` di `config.js` saat deploy; naikkan versi `CACHE` di `sw.js` setiap rilis.
- [ ] Polesan visual lanjutan (ikon PWA ukuran 192/512 terpisah, grafik riwayat, dsb.).
- [ ] Uji install PWA di HP (butuh HTTPS).

**Lead — saat menulis firmware MQTT** (rujuk `docs/CONTRACT.md`)
- [ ] Client ID unik (`sparc-esp32-<MAC>`), reconnect otomatis, subscribe ulang `sparc/nuel/command` tiap reconnect.
- [ ] Publish `TELEMETRY` berkala (1–2 dtk) ke `sparc/nuel/telemetry` dengan **semua** field wajib.
- [ ] Publish event khusus saat terjadi: `PACKAGE_DEPOSITED`, `PACKAGE_REMOVED`, `LOCKED`,
      `UNLOCK_KEYPAD`, `UNLOCK_DASHBOARD`, `TAMPER_ALERT` (dengan `tamper_alert: true`), `PIN_WRONG`.
      `LOCK_CHANGED` sudah tidak dipakai.
- [ ] Latch `tamper_alert: true` di setiap pesan sejak `TAMPER_ALERT` sampai `MUTE_ALARM` atau kabinet
      dibuka; pesan yang mengakhirinya sudah membawa `false` (lihat "Siklus alarm tamper" di `docs/CONTRACT.md`).
- [ ] `status_kunci` hanya `"LOCKED"`/`"UNLOCKED"` (bukan `TERKUNCI`/`TERBUKA`), `tamper_alert` boolean JSON.
- [ ] Tangani perintah `{"command": "LOCK"|"UNLOCK"|"TARE"|"MUTE_ALARM"}`; kirim `LOCKED` setelah LOCK dan `UNLOCK_DASHBOARD` setelah UNLOCK (PIN benar di keypad kirim `UNLOCK_KEYPAD`).
- [ ] Uji dengan backend lokal + `python scripts/e2e_mqtt.py` dan lihat log backend untuk payload yang ditolak.
