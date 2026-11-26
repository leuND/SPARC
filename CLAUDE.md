# Tugas: Rapikan backend & dashboard SPARC sampai siap serah-terima tim

Kamu bekerja di folder proyek `ayoti/` (proyek IoT SPARC, Smart Package Reception Cabinet, tugas UAS).
Kerjakan semua tugas di bawah secara mandiri dalam loop: rencanakan, kerjakan, uji, perbaiki, ulangi.
Jangan berhenti untuk minta izin. Berhenti hanya kalau semua "Kriteria Selesai" terpenuhi atau kamu kena salah satu "Kondisi Stop".

## Konteks singkat

- ESP32 publish telemetri JSON ke `broker.emqx.io` topik `sparc/nuel/telemetry`.
- Dashboard publish perintah ke `sparc/nuel/command` dengan payload `{"command": "LOCK" | "UNLOCK" | "TARE" | "MUTE_ALARM"}` lewat WSS 8084. Biarkan alur ini (dashboard publish langsung ke broker). Jangan tambah endpoint command di backend.
- Backend `sparc-backend/main.py` (FastAPI) subscribe telemetri lalu simpan ke TiDB Cloud (`sparc_db.sparc_logs`), dan sediakan REST API.
- Kolom `sparc_logs`: `id, event_type, isi_persen, berat_g, jumlah_paket, status_kunci, tamper_alert, waktu`. Jangan ubah skema tabel.
- Firmware ESP32 belum punya kode MQTT. Itu sengaja, dikerjakan nanti oleh manusia.

## ATURAN KERAS (jangan dilanggar)

1. JANGAN sentuh sisi firmware sama sekali: `src/`, `include/`, `lib/`, `test/`, `firmware-archive/`, `platformio.ini`, `diagram.json`, `wokwi.toml`, `.pio/`, `.cache/`, `compile_commands.json`. Tidak boleh baca-tulis-hapus-format.
2. JANGAN `git push`, jangan buat remote, jangan deploy ke Render/Koyeb atau layanan apa pun.
3. JANGAN `TRUNCATE`, `DROP`, `ALTER`, atau `DELETE` massal di TiDB. Data uji yang kamu tulis wajib pakai `event_type = 'CC_TEST'` dan hanya baris `CC_TEST` itu yang boleh kamu hapus di akhir.
4. JANGAN tampilkan atau tulis isi `.env` (host, user, password) ke file lain, log, commit, atau output. Pakai `.env.example` dengan nilai placeholder.
5. JANGAN hapus file permanen. File lama dipindah ke `_archive/`.
6. Jangan ubah `id` elemen HTML yang dipakai `app.js`.

## Langkah 0: Titik aman

- Buat `.gitignore` di root (pertahankan isi lama) dan tambahkan: `.env`, `**/.env`, `__pycache__/`, `*.pyc`, `.venv/`, `venv/`, `_archive/**/config.php`.
- `git init` (kalau belum ada), lalu commit awal "baseline sebelum refactor". Pastikan `.env` TIDAK ikut ke-commit (cek `git ls-files`).
- Commit lokal per tugas yang selesai supaya mudah di-revert.

## Kontrak data final (wajib dipakai di backend, dashboard, dan dokumentasi)

- `status_kunci`: hanya `"LOCKED"` atau `"UNLOCKED"`.
- `tamper_alert`: boolean (`true`/`false`). Backend juga harus menerima `0/1` dan string `"0"/"1"/"true"/"false"` dengan benar (string `"0"` = false).
- `event` yang DISIMPAN ke database: `PACKAGE_DEPOSITED`, `PACKAGE_REMOVED`, `LOCKED`, `UNLOCK_KEYPAD`, `UNLOCK_DASHBOARD`, `TAMPER_ALERT`, `PIN_WRONG`. (`LOCKED`/`UNLOCK_KEYPAD`/`UNLOCK_DASHBOARD` menggantikan `LOCK_CHANGED`; diputuskan Lead 2026-11-26, lihat `docs/designs/sparc-dashboard-demo-scenes.md`.)
- `tamper_alert` di-latch firmware: tetap `true` di setiap pesan sejak `TAMPER_ALERT` sampai `MUTE_ALARM` atau kabinet dibuka (siklus lengkap di `docs/CONTRACT.md`).
- `event` `TELEMETRY` = update periodik untuk tampilan real-time, TIDAK disimpan.
- Field opsional `save_log` (bool): kalau `true`, simpan apa pun event-nya. Kalau `false`, jangan simpan.
- Aturan simpan: `save_log` true, ATAU (`save_log` tidak ada DAN event ada di daftar event yang disimpan).
- Contoh payload:
```json
{"event":"PACKAGE_DEPOSITED","isi_persen":75,"berat_g":1250,"jumlah_paket":2,"status_kunci":"LOCKED","tamper_alert":false}
```
- Tulis kontrak ini ke `docs/CONTRACT.md` supaya bisa dipakai saat menulis firmware nanti (cuma dokumentasi, firmware tetap tidak disentuh).

## Tugas A: Backend `sparc-backend/`

1. Validasi payload pakai Pydantic. Payload tidak valid: log warning dan buang, jangan bikin thread MQTT crash.
2. Terapkan aturan simpan di atas.
3. MQTT non-blocking: ganti `mqtt_client.connect()` jadi `connect_async()` + `loop_start()`, pasang `reconnect_delay_set(min_delay=1, max_delay=30)`, subscribe ulang di `on_connect`, log di `on_disconnect`. Server harus tetap start walau broker sedang down.
4. Client ID unik (misal `sparc-backend-<random>`), supaya tidak bentrok dengan client lain di broker publik.
5. Konfigurasi lewat env: `MQTT_BROKER`, `MQTT_PORT`, `MQTT_TOPIC_TELEMETRY`, `MQTT_TLS` (default false; kalau true pakai TLS port 8883), `ALLOWED_ORIGINS` (default `*`), `ENABLE_TEST_ENDPOINT` (default false).
6. `GET /api/logs`: `limit` default 30, minimal 1, maksimal 200 (pakai `Query(ge=1, le=200)`). Tambah filter opsional `event_type`. Koneksi DB ditutup di `finally`. Format respons tetap `{"status":"ok","count":n,"data":[...]}`.
7. `GET /`: health check yang juga melaporkan `mqtt_connected` (bool) dan `db_ok` (bool, cek `SELECT 1`). Jangan bocorkan pesan error mentah yang memuat kredensial.
8. `POST /api/test-insert`: hanya aktif kalau `ENABLE_TEST_ENDPOINT=true`, kalau tidak balas 404. Data uji pakai `event_type = "CC_TEST"`.
9. Koneksi DB pakai timeout (`connect_timeout`, `read_timeout`, `write_timeout`) supaya request tidak menggantung.
10. Kunci versi di `requirements.txt` (pakai versi yang terpasang dan terbukti jalan).
11. Buat `sparc-backend/.env.example` (placeholder saja).
12. Siapkan deploy tanpa men-deploy: buat `sparc-backend/README.md` berisi cara jalan lokal, start command produksi `uvicorn main:app --host 0.0.0.0 --port $PORT --workers 1`, alasan wajib 1 worker (lebih dari 1 = data dobel), daftar env var, dan catatan bahwa paket gratis Render/Koyeb bisa menidurkan service sehingga subscriber MQTT ikut mati (saran: ping berkala ke `GET /`).
13. Tulis tes `sparc-backend/tests/` (pytest + `fastapi.testclient`), dengan DB dan MQTT di-mock: aturan simpan, parsing `tamper_alert`, validasi payload, batas `limit`, endpoint test mati secara default.

## Tugas B: Dashboard `sparc-dashboard/`

1. Pindahkan `api/` dan `bridge/` ke `_archive/xampp/` (jangan dihapus).
2. Buat `config.js` berisi `API_BASE` (default `http://localhost:8000`) dan topik MQTT. Load sebelum `app.js`.
3. Ganti `fetch('api/logs.php')` jadi `fetch(API_BASE + '/api/logs?limit=30')`. Cek respons pakai `json.status === 'ok'`, bukan `json.ok`.
4. Ubah nilai default/tampilan status kunci ke `LOCKED`/`UNLOCKED`. Boleh tampilkan label Indonesia di UI (misal "Terkunci"), tapi nilai data tetap `LOCKED`/`UNLOCKED`.
5. `tamper_alert` dibaca sebagai boolean atau 0/1.
6. Isi dropdown filter event disesuaikan dengan daftar event di kontrak.
7. Muat log sekali saat halaman dibuka, bukan cuma setelah ada pesan MQTT.
8. PWA dasar: `manifest.json` (nama SPARC, ikon dari `assets/SPARC_logo_icon_square.png`, `display: standalone`), `sw.js` yang cache file statis saja (JANGAN cache request ke API atau broker), lalu daftarkan service worker di `index.html`. Tambah `<meta name="viewport">` kalau belum ada.
9. Responsif dasar di `style.css` (`@media` untuk layar di bawah 600px): kartu jadi 1 kolom, tombol cukup besar disentuh, tabel log bisa di-scroll horizontal. Polesan visual lanjutan biarkan untuk tim.
10. Tulis ulang `readme_sparc_dashboard.md` sesuai arsitektur baru (FastAPI + TiDB, tanpa XAMPP/PHP).

## Cara menguji (wajib dijalankan, bukan cuma ditulis)

1. `pip install -r requirements.txt` di venv, lalu `pytest` harus hijau semua.
2. Jalankan `uvicorn main:app --port 8000` di background. Cek `GET /` (lihat `mqtt_connected` dan `db_ok`).
3. Uji E2E pakai skrip Python kecil (paho-mqtt) yang publish ke `sparc/nuel/telemetry`:
   - payload `TELEMETRY` → harus TIDAK tersimpan,
   - payload `event: "CC_TEST"` dengan `save_log: true` → harus tersimpan,
   - payload rusak / bukan JSON → server tetap hidup.
   Verifikasi lewat `GET /api/logs?event_type=CC_TEST`.
4. Hapus hanya baris `CC_TEST` di akhir: `DELETE FROM sparc_logs WHERE event_type = 'CC_TEST'`.
5. Sajikan `sparc-dashboard/` dengan `python -m http.server 5500`, lalu pastikan `app.js` berhasil memanggil `/api/logs` (cek CORS) tanpa error. Kalau ada akses browser, buka dan cek konsol.
6. Matikan semua proses yang kamu jalankan di background sebelum selesai.

Kalau TiDB atau broker tidak bisa diakses dari mesin ini, jangan berhenti: pastikan tes mock hijau, lalu catat langkah E2E yang belum bisa dijalankan.

## Kondisi Stop (berhenti dan laporkan)

- Butuh mengubah file firmware untuk lanjut.
- Butuh mengubah skema tabel TiDB.
- Tes yang sama gagal 3 kali berturut-turut dengan pendekatan berbeda.
- Ada keputusan yang mengubah kontrak data di atas.

## Kriteria Selesai

- Semua tugas A dan B selesai dan sudah di-commit lokal.
- `pytest` hijau. Uji E2E jalan, atau dicatat kenapa tidak bisa.
- `git status` bersih, `.env` tidak ter-track, folder firmware tidak berubah (cek `git diff --stat` sejak baseline: tidak ada file firmware di daftar).

## Laporan akhir

Tulis `docs/HANDOFF.md` lalu ringkas di chat:
- apa yang diubah per file,
- hasil tes dan E2E,
- hal yang belum selesai atau butuh keputusan manusia,
- checklist untuk tim (Mekanik, Kalibrator, Data, Web) dan untuk Lead saat menulis firmware MQTT nanti, merujuk `docs/CONTRACT.md`.

## gstack (REQUIRED — global install)

**Before doing ANY work, verify gstack is installed:**

```bash
_GS=""
for _D in "${GSTACK_ROOT:-}" "$HOME/.claude/skills/gstack" "$HOME/.codex/skills/gstack" "$HOME/.factory/skills/gstack" "$HOME/.kiro/skills/gstack" "$HOME/.config/opencode/skills/gstack" "$HOME/.slate/skills/gstack" "$HOME/.cursor/skills/gstack" "$HOME/.openclaw/skills/gstack" "$HOME/.hermes/skills/gstack" "$HOME/.gbrain/skills/gstack" "$HOME/.copilot/skills/gstack" "$HOME/.gemini/antigravity-cli/skills/gstack" "$HOME/.gemini/skills/gstack" "$HOME/.gstack/repos/gstack"; do
  [ -z "$_GS" ] && [ -n "$_D" ] && [ -d "$_D/bin" ] && _GS="$_D"
done
[ -n "$_GS" ] && echo "GSTACK_OK: $_GS" || echo "GSTACK_MISSING"
```

If GSTACK_MISSING: STOP. Do not proceed. Tell the user:

> gstack is required for all AI-assisted work in this repo.
> Install it:
> ```bash
> git clone --depth 1 https://github.com/garrytan/gstack.git ~/.claude/skills/gstack
> cd ~/.claude/skills/gstack && ./setup --team
> ```
> Then restart your AI coding tool.

Do not skip skills, ignore gstack errors, or work around missing gstack.

Using gstack skills: After install, skills like /qa, /ship, /review
and /browse are available. Use /browse for all web browsing (Aside first, the bundled gstack browser as fallback).
Never use the mcp__claude-in-chrome__* tools.
For brainstorming (new ideas, exploring options before a plan), use the Superpowers
`brainstorming` skill instead of gstack's /office-hours. If Superpowers is not
installed, fall back to /office-hours. Use gstack for everything else (planning,
review, QA, shipping).
Use the resolved install path above for gstack file paths
(default: ~/.claude/skills/gstack).

The Skill gate in .claude/settings.json runs .claude/hooks/check-gstack.cjs with
Node.js and blocks when it cannot run. If a skill is blocked with "node: not
found", tell the user to install Node.js (https://nodejs.org); if it is blocked
with "Cannot find module ... check-gstack.cjs", the hook file is missing from
this checkout. Do not work around either block.
