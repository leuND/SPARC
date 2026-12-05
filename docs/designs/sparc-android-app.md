# Design: SPARC Android App (Capacitor) & Modular Setup

- **Tanggal:** 2026-12-04
- **Status:** APPROVED (hasil sesi grill ronde 1–5)
- **Acuan sebelumnya:** `docs/designs/sparc-dashboard-demo-scenes.md`
- **Target:** Demo UAS (~2 minggu, minggu ke-16)

---

## 1. Tujuan & Gambaran Besar

Mengubah `sparc-dashboard/` agar bisa berjalan sebagai **dua target dari satu codebase**:

1. **Web PWA (demo penguji):** diakses lewat URL publik tetap dari EnvShare. Tetap memakai default dari `config.js` / `config.local.js` agar penguji bisa langsung membuka dan mencoba tanpa setup.
2. **Android APK (app pemilik, dibungkus Capacitor):** di-install langsung ke HP pemilik tanpa Play Store. Dikirim **tanpa kredensial** dan mendukung setup perangkat secara modular (Scan QR, Isi Manual, atau Pair via BLE) serta notifikasi lokal saat paket masuk atau terjadi tamper.

---

## 2. Keputusan Arsitektur

| Area | Keputusan |
|---|---|
| **Codebase** | Satu codebase di `sparc-dashboard/`. Capacitor membungkus folder ini dan mendeteksi runtime native (`isNativeApp`). Tidak ada rewrite ke Flutter/Kotlin. |
| **Library MQTT** | `mqtt@5.16.1` (`mqtt.min.js`) dibundel lokal di `sparc-dashboard/vendor/mqtt.min.js` dan dimasukkan ke daftar cache `sw.js`. Tidak lagi bergantung pada CDN unpkg. |
| **Backend & Hosting** | Demo tetap memakai **EnvShare** (URL tetap). Hugging Face Spaces / Render / Koyeb dilewati. Backend tetap 1 perangkat dan skema `sparc_logs` **tidak diubah**. |
| **Ketahanan Backend Mati** | Di APK, status live dan kontrol (Kunci/Buka/Tare) tetap jalan langsung via MQTT WSS meski laptop/EnvShare mati. Riwayat log menampilkan pesan "riwayat tidak tersedia" (sejalan dengan R7). |
| **Mode Viewer (F8)** | **Dihapus.** Semua pengguna (web demo maupun APK) mendapat kontrol penuh. |
| **Kredensial di APK** | APK tidak menanam password EMQX. Saat pertama dibuka tanpa config tersimpan, tampilkan layar **Setup Perangkat** (Pair via Bluetooth, Scan QR, atau Isi Manual). |
| **Pengaturan (UI)** | Ikon ⚙️ di header membuka panel Pengaturan dengan 5 isian + tombol **Tes Koneksi** + **Simpan**. Semua `id` elemen HTML lama yang dipakai `app.js` tetap dipertahankan. |
| **Notifikasi Lokal** | Capacitor Local Notifications (+ getar, **tanpa suara alarm**) untuk `PACKAGE_DEPOSITED` dan `TAMPER_ALERT` saat app aktif atau di-background. |
| **Tamper Hardware** | Tanpa sensor baru. `PACKAGE_REMOVED` (perubahan isi/berat) saat `status_kunci == "LOCKED"` memicu `TAMPER_ALERT`. Buzzer pasif opsional. |
| **BLE Pairing** | Pemicu: tahan tombol **`*` di keypad selama 5 detik** (bukan tombol BOOT/GPIO0, menghindari risiko masuk mode flash). Aktif 2 menit, OLED tampilkan `"Pairing..."`. BLE hanya dipakai saat setup; operasi harian tetap WiFi → MQTT. **Prioritas terakhir — dikorbankan dulu jika waktu mepet.** |

---

## 3. Kontrak Data Bersama (Wajib Dipatuhi Sebelum Implementasi)

Kontrak di bawah mengikat `scene-logic.js`, `config.js`, `app.js`, halaman Pengaturan, parser QR, dan BLE pairing agar bisa dikerjakan secara modular atau paralel tanpa bentrok.

### 3.1 Skema Config Tersimpan

- **Storage key:** `sparc_config_v1`
- **Penyimpanan:** Capacitor `Preferences` saat di APK; `localStorage` saat di web.

```json
{
  "mqttUrl": "wss://te611ce3.ala.asia-southeast1.emqxsl.com:8084/mqtt",
  "mqttUsername": "",
  "mqttPassword": "",
  "deviceId": "nuel",
  "apiBase": ""
}
```

- Topik MQTT diturunkan otomatis dari `deviceId`:
  - Telemetry: `sparc/${deviceId}/telemetry`
  - Command: `sparc/${deviceId}/command`
- Nilai `deviceId` harus disanitasi (trim, lowercase, hanya `[a-z0-9_-]`, tidak boleh kosong atau mengandung `/`, `+`, `#`).

### 3.2 Prioritas Resolusi Config (`scene-logic.js`)

Fungsi murni di `scene-logic.js` (diuji dengan `node --test`):

1. **`apiBase`** (`pickApiBase` diperluas dengan `options = { isNativeApp, savedApiBase }`):
   - Query `?api=<url>` (web) → prioritas tertinggi.
   - `savedApiBase` (dari Pengaturan, jika tidak kosong).
   - Jika `isNativeApp === true` dan keduanya kosong → kembalikan `""` (**jangan** jatuh ke `http://localhost:8000`, karena Capacitor berjalan di `https://localhost`).
   - Jika web dan hostname `localhost`, `127.0.0.1`, atau `*.test` → `http://localhost:8000`.
   - Selain itu → `CONFIGURED_API_BASE`.
2. **Kredensial MQTT & `deviceId`** (`resolveRuntimeConfig`):
   - Jika `savedConfig` valid (minimal `mqttUrl`, `mqttUsername`, `mqttPassword`, `deviceId` terisi) → pakai `savedConfig`.
   - Jika `isNativeApp === true` dan `savedConfig` kosong/tidak lengkap → `needsSetup: true` (jangan konek MQTT dulu, tampilkan layar Setup Perangkat).
   - Jika web → fallback ke `SPARC_LOCAL_CONFIG` + default `config.js` (`needsSetup: false`).

### 3.3 Format Payload QR Setup

QR pada stiker kabinet berisi JSON:

```json
{
  "v": 1,
  "mqttUrl": "wss://te611ce3.ala.asia-southeast1.emqxsl.com:8084/mqtt",
  "mqttUsername": "browser-user",
  "mqttPassword": "browser-password",
  "deviceId": "nuel",
  "apiBase": "https://example-envshare-url"
}
```

- Field wajib: `mqttUrl` (harus diawali `wss://` atau `ws://`), `mqttUsername`, `mqttPassword`, `deviceId`.
- Field opsional: `v` (default `1`), `apiBase` (jika kosong, biarkan `""`).
- Parser (`parseSetupQr`) mengembalikan `{ ok: true, config }` atau `{ ok: false, error }` tanpa melempar exception.

### 3.4 Kontrak BLE Pairing (Minggu 2, Opsional jika Mepet)

- **Nama iklan BLE:** `SPARC-Setup-XXXX` (4 karakter hex terakhir MAC ESP32).
- **Timeout:** 120 detik setelah `*` ditahan 5 detik, lalu BLE dimatikan otomatis.
- **UUID (tetap antara app & firmware):**
  - Service UUID: `7a4b0001-5350-4152-4300-000000000001`
  - Characteristic Write (`CHAR_CONFIG_WRITE`): `7a4b0002-5350-4152-4300-000000000001`
    - Payload dari app ke ESP32 (JSON UTF-8):
      ```json
      {
        "ssid": "NamaWiFi",
        "wifiPass": "PasswordWiFi",
        "mqttHost": "te611ce3.ala.asia-southeast1.emqxsl.com",
        "mqttPort": 8883,
        "mqttUser": "esp32-user",
        "mqttPass": "esp32-password"
      }
      ```
  - Characteristic Read/Notify (`CHAR_DEVICE_INFO`): `7a4b0003-5350-4152-4300-000000000001`
    - Payload dari ESP32 ke app:
      ```json
      {
        "deviceId": "sparc-a1b2c3",
        "status": "ok"
      }
      ```
- Setelah menerima config valid, ESP32 menyimpan ke NVS (`Preferences.h`), mengirim status `ok` + `deviceId`, lalu restart dan konek ke WiFi + MQTT dengan topik `sparc/<deviceId>/...`. Jika NVS kosong, firmware fallback ke `secrets.h`.
- **Catatan backend:** setelah `deviceId` berubah dari `nuel` ke `sparc-a1b2c3`, update `MQTT_TOPIC_TELEMETRY` di `.env` backend (1 baris, tanpa ubah kode).

---

## 4. Amendemen terhadap Design Doc Sebelumnya

Merujuk ke `docs/designs/sparc-dashboard-demo-scenes.md`:

| Item Lama | Perubahan |
|---|---|
| **R2 (`API_BASE` by hostname)** | Diperluas: deteksi `isNativeApp` + prioritas `savedApiBase` dari Pengaturan agar Capacitor (`https://localhost`) tidak menembak `http://localhost:8000`. |
| **F8 (`?view=viewer`)** | Dihapus. Semua pengguna mendapat kontrol penuh. |
| **Distribution Plan** | Backend & web demo dijalankan lewat EnvShare (URL tetap), bukan Render/Koyeb. Deliverable menjadi Web PWA + Android APK. |
| **R10 (Suara alarm & push)** | Suara alarm tetap hanya dari buzzer kabinet (opsional). Notifikasi lokal di APK dibuka kembali untuk `PACKAGE_DEPOSITED` dan `TAMPER_ALERT` (tanpa suara alarm). |
| **Constraints (Broker publik)** | Sudah beralih ke EMQX Cloud privat dengan autentikasi (TLS/WSS). |
| **R13 / `TODOS.md`** | Kredensial di APK tidak lagi tertanam di kode (diisi pengguna saat setup). Kredensial web demo tetap memakai user EMQX khusus dengan ACL minimal ke `sparc/<id>/#`. |

---

## 5. Rencana Kerja 2 Minggu & Pembagian Tugas

### Prasyarat Lingkungan (User)
- Install **Android Studio** (termasuk Android SDK & JDK bawaan) sebelum tahap build APK.

### Minggu 1 — Fondasi App & Fitur Inti Demo *(Selesai)*

| Jalur | Tugas | Status |
|---|---|---|
| **Dashboard (Web + APK)** | 1. Bundel `mqtt@5.16.1` ke `sparc-dashboard/vendor/mqtt.min.js` + update `index.html` & `sw.js`. | Selesai |
| **Dashboard (Web + APK)** | 2. Logika config & parser QR di `scene-logic.js` + 21 unit test (`node --test`). | Selesai |
| **Dashboard (Web + APK)** | 3. UI mobile Apple-style (header dinamis, bottom pill bar, tombol Kunci/Buka tengah, 3 aktivitas terakhir, tab Riwayat & Pengaturan) + sinkron style kartu ke web. | Selesai |
| **Android (Capacitor)** | 4. Setup Capacitor, ikon launcher & PWA (`SPARC_logo_icon.png`), build & install APK. | Selesai |
| **Firmware** | 5. Integrasi **Keypad** (`PIN_WRONG`, `UNLOCK_KEYPAD`, `LOCKED` via `D`) + fix servo tutup tetap menahan saat ada paket. | Selesai |
| **Android (Native)** | 6. **Notifikasi Lokal** (`@capacitor/local-notifications`) untuk `PACKAGE_DEPOSITED` dan `TAMPER_ALERT`. | Selesai |

### Minggu 2 — Tamper, Backend Cadangan, & BLE Pairing (Opsional)

| Jalur | Tugas | Pemilik / Status |
|---|---|---|
| **Dashboard & APK** | 7. Scan QR kamera native (`@capacitor-mlkit/barcode-scanning`) di Pengaturan. | Selesai |
| **Firmware** | 8. Logika **Tamper** (`PACKAGE_REMOVED` saat `LOCKED` → `TAMPER_ALERT`, latch sampai `MUTE_ALARM` / unlock) + perbaikan loadcell (+ buzzer jika terbeli). | User (AI mentor / bantu setelah instruksi) |
| **Backend (Cadangan)** | 9. **Hugging Face Spaces (Docker)** tanpa kartu kredit: jalankan `uvicorn main:app --host 0.0.0.0 --port 7860 --workers 1`, masukkan isi `.env` ke *HF Secrets*. **Jangan nyala bersamaan dengan backend EnvKit lokal** agar log TiDB tidak dobel (biarkan Space *Paused* saat pakai laptop). | User (opsional cadangan demo) |
| **Rilis Demo** | 10. Siapkan QR setup untuk dibagikan, uji end-to-end dengan EnvShare / HF, (opsional) build *Signed Release APK* agar tanpa pop-up debug, lalu `git push`. | User |
| **BLE Pairing (cut first)** | 11. Sisi app (`@capacitor-community/bluetooth-le`) & firmware (`NimBLE-Arduino` + NVS + tahan `*` 5 detik + OLED `"Pairing..."`). | Opsional |

> **Aturan potong scope:** Jika waktu mepet menjelang UAS, **tugas 11 (BLE Pairing) yang pertama dipotong**. Keypad (5) dan Tamper (8) adalah adegan inti demo dan wajib selesai lebih dulu.

---

## 6. Aturan & Keterbatasan (Bahan Dokumentasi UAS)

### Aturan Repo yang Tetap Berlaku
- Jangan ubah `id` elemen HTML yang sudah dipakai `app.js`.
- Jangan ubah skema tabel `sparc_logs` atau hapus data massal di TiDB.
- Jangan bocorkan isi `.env` atau `secrets.h`.
- Jangan `git push` atau deploy dari AI.
- Jangan hapus file permanen (arsipkan ke `_archive/`).
- **Firmware (semi-strict):** AI tidak menyentuh kode firmware kecuali user sudah memahami bagian terkait dan memberi instruksi eksplisit.

### Keterbatasan Saat Ini & Pengembangan Lanjutan
1. **Multi-perangkat di backend:** Saat ini 1 backend hanya subscribe 1 topik. Versi komersial perlu wildcard `sparc/+/telemetry` dan kolom `device_id` di database.
2. **Push notification saat app tertutup penuh:** Notifikasi lokal hanya aktif saat app terbuka/di-background. Versi komersial butuh FCM (Firebase Cloud Messaging) yang dipicu dari backend.
3. **Keamanan BLE Pairing:** Mode pairing saat ini tanpa PIN/bonding (hanya dibatasi timeout 2 menit). Versi komersial perlu BLE pairing dengan passkey/enkripsi.
4. **Penyimpanan kredensial aman:** Capacitor `Preferences` menyimpan plain key-value. Versi komersial perlu Android Keystore / Secure Storage.
