# SPARC — Smart Package Reception Cabinet

SPARC adalah sistem kabinet penerima paket berbasis IoT yang terdiri dari firmware ESP32, backend FastAPI, dashboard web (PWA), dan aplikasi Android (Capacitor).

## Arsitektur Sistem

- **ESP32 (`src/`)**: membaca sensor jarak, level isi, berat, dan keypad; mengontrol servo tutup serta bendera kapasitas; mengirim telemetri/event dan menerima perintah melalui MQTT TLS (`8883`).
- **MQTT Broker (EMQX Cloud)**: perantara komunikasi real-time antara ESP32 (`sparc/<device_id>/telemetry`, `sparc/<device_id>/command`), backend, dan klien web/Android (`WSS 8084`).
- **Backend (`sparc-backend/`)**: layanan FastAPI yang men-subscribe topik telemetri, memvalidasi payload sesuai [docs/CONTRACT.md](docs/CONTRACT.md), menyimpan event ke TiDB Cloud (`sparc_db.sparc_logs`), dan menyediakan REST API riwayat.
- **Web PWA & Aplikasi Android (`sparc-dashboard/`, `android/`)**: satu codebase antarmuka untuk pemantauan real-time, kontrol kunci/tare/alarm, riwayat aktivitas, pengaturan perangkat modular (termasuk scan QR setup), serta notifikasi lokal di Android.

## Struktur Repositori

```text
.
├── src/                  # Firmware ESP32 (PlatformIO / Arduino)
├── sparc-backend/        # API & MQTT subscriber (FastAPI + PyMySQL)
├── sparc-dashboard/      # Dashboard Web PWA (HTML/CSS/JS statis + unit test)
├── android/              # Proyek Android (Capacitor)
├── docs/                 # Kontrak data, panduan, dan design doc
├── capacitor.config.json # Konfigurasi Capacitor (webDir: .cap-www)
├── package.json          # Script test & sinkronisasi Capacitor
└── platformio.ini        # Konfigurasi build & library ESP32
```

> Catatan branch: `main` memuat seluruh proyek termasuk aplikasi Android (`android/`), sedangkan branch `web-only` hanya memuat versi web (`sparc-dashboard/`) tanpa proyek Android.

---

## 1. Firmware ESP32 (`src/`)

- **Board & Framework**: `esp32doit-devkit-v1` (PlatformIO, Arduino).
- **Perangkat Keras & Pin (`src/config.h`)**:
  - HC-SR04 (deteksi tangan): Trig `GPIO 13`, Echo `GPIO 14`
  - I2C (OLED SH1106 `0x3C` & VL53L0X `0x29`): SDA `GPIO 21`, SCL `GPIO 22`
  - HX711 (load cell): DOUT `GPIO 32`, SCK `GPIO 33` (atau mode simulasi via `#define SIMULATE_LOADCELL`)
  - Servo tutup & bendera: Lid `GPIO 4`, Flag `GPIO 16`
  - Keypad 4x4: Baris `GPIO 25, 26, 27, 5`, Kolom `GPIO 17, 18, 19, 23`
- **Konfigurasi & Build**:
  1. Salin `src/example_secrets.h` menjadi `src/secrets.h` (git-ignored) lalu isi kredensial Wi-Fi, broker MQTT, dan `KEYPAD_PIN`.
  2. Compile dengan PlatformIO:
     ```powershell
     pio run
     ```

---

## 2. Backend (`sparc-backend/`)

- **Stack**: FastAPI, Uvicorn, Pydantic, PyMySQL, `paho-mqtt`.
- **Konfigurasi & Menjalankan Lokal**:
  1. Salin `sparc-backend/.env.example` menjadi `sparc-backend/.env` dan isi kredensial TiDB Cloud serta EMQX.
  2. Aktifkan virtual environment dan install dependency dari `sparc-backend/requirements.txt`.
  3. Jalankan dengan tepat **1 worker** agar pesan MQTT tidak tercatat ganda:
     ```powershell
     cd sparc-backend
     uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1
     ```
- **Endpoint Utama**: `GET /` (status), `GET /api/logs`, `GET /api/events`.
- **Hosting Cadangan**: jika dijalankan di Hugging Face Spaces (Docker), gunakan port `7860` dengan `--workers 1` dan simpan variabel `.env` pada *Variables and secrets* Space (jangan jalankan bersamaan dengan backend lokal ke database yang sama).

---

## 3. Menjalankan Web Dashboard di Lokal (`sparc-dashboard/`)

1. Salin `sparc-dashboard/config.local.example.js` menjadi `sparc-dashboard/config.local.js` (git-ignored) lalu isi kredensial EMQX browser.
2. Jalankan server statis lokal:
   ```powershell
   python -m http.server 5500 --directory sparc-dashboard
   ```
   Lalu buka `http://localhost:5500` (atau layani folder `sparc-dashboard/` melalui EnvKit/EnvShare).

---

## 4. Aplikasi Android (APK Siap Pakai)

Versi aplikasi Android tidak perlu di-build sendiri—file APK rilis siap pakai tersedia di halaman [GitHub Releases](https://github.com/leuND/SPARC/releases/latest).

### Cara Install & Setup MQTT di Aplikasi

1. Unduh file `.apk` terbaru dari [GitHub Releases](https://github.com/leuND/SPARC/releases/latest) dan install di perangkat Android (aktifkan izin install dari sumber tidak dikenal jika diminta).
2. Saat pertama kali dibuka, aplikasi langsung menampilkan halaman **Setup Perangkat** (kredensial tidak tertanam di dalam APK).
3. Lakukan konfigurasi dengan salah satu cara berikut:
   - **Scan QR Kamera**: ketuk **Scan QR Kamera** dan arahkan ke QR setup perangkat, atau tempel teks JSON QR pada kolom *Setup cepat dari teks QR* lalu ketuk **Terapkan QR**.
   - **Isi Manual**:
     - **Broker URL (WSS)**: alamat broker EMQX (`wss://...:8084/mqtt`)
     - **Username & Password MQTT**: kredensial akses broker
     - **ID Perangkat**: ID kabinet (misalnya `nuel`)
     - **URL Backend API (opsional)**: isi URL backend yang aktif jika ingin memuat riwayat log, atau kosongkan untuk pemantauan & kontrol live via MQTT saja
4. Ketuk **Tes Koneksi** untuk memastikan koneksi ke broker berhasil, lalu ketuk **Simpan & Hubungkan**.
5. Pengaturan dapat diubah kembali kapan saja melalui ikon roda gigi di pojok kanan atas.
