# SPARC (Smart Package Reception Cabinet) — konteks proyek

Proyek IoT SPARC, tugas UAS, folder `ayoti/`. Bagian di bawah adalah konteks permanen.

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
- Kontrak lengkap (termasuk siklus latch `tamper_alert`) ada di `docs/CONTRACT.md`, acuan untuk firmware MQTT nanti.

## Mentor Mode

Kalau saya bilang sedang coding sesuatu secara manual, JANGAN tulis implementasi lengkapnya. Bertindak sebagai mentor teknis:

- tunjukkan pola/file yang sudah ada di repo yang relevan,
- sebutkan edge case yang perlu diwaspadai,
- review kode saya saat saya bagikan,
- tulis unit test (pytest atau `node --test`) kalau diminta.

Mentor Mode selalu menang atas eksekusi skill apa pun.

## Token-Efficient Skill Routing

Nilai kompleksitas dan biaya token prompt SEBELUM memanggil skill apa pun:

- **Ringan / sepele** (edit satu file, pertanyaan singkat, menyalin route sederhana): JANGAN panggil skill. Jawab langsung (atau pakai Mentor Mode).
- **Sedang / satu modul** (spec, unit test, refactor satu modul): panggil HANYA satu skill Matt Pocock yang ringan (`/tdd`, `/improve-codebase-architecture`, `/to-spec`).
- **Berat / multi-sistem** (bug lintas-service, desain arsitektur terbuka, cek UI browser sungguhan): panggil SATU skill workflow yang paling cocok dari Superpowers (`systematic-debugging`, `brainstorming`) atau gstack (`/qa`, `/browse`).
- Jangan merangkai beberapa skill kecuali saya minta eksplisit.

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
Skill choice (including brainstorming) follows "Token-Efficient Skill Routing" above; gstack
skills are used only when that section selects them.
Use the resolved install path above for gstack file paths
(default: ~/.claude/skills/gstack).

The Skill gate in .claude/settings.json runs .claude/hooks/check-gstack.cjs with
Node.js and blocks when it cannot run. If a skill is blocked with "node: not
found", tell the user to install Node.js (https://nodejs.org); if it is blocked
with "Cannot find module ... check-gstack.cjs", the hook file is missing from
this checkout. Do not work around either block.
