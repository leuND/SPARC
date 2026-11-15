# SPARC — Smart Package Receiving Cabinet

**SPARC** (*Smart Parcel Auto Receiving Container*) adalah sistem kotak penerima paket pintar berbasis **ESP32** yang dilengkapi pemantauan kapasitas & berat secara *real-time*, sistem keamanan berlapis (PIN *keypad* & deteksi *tamper*), serta integrasi *web dashboard* dengan pencatatan riwayat otomatis ke database **MySQL**.

---

## Fitur Utama
- **Pemantauan Kapasitas & Berat Real-Time:** Mengukur persentase volume isi kotak menggunakan sensor ToF (**VL53L0X**) dan total berat paket menggunakan *load cell* (**HX711**).
- **Sistem Keamanan & Anti-Tamper:**
  - Otentikasi PIN lokal melalui **Keypad 4x4** serta kontrol kunci jarak jauh dari *web dashboard*.
  - Deteksi pembukaan paksa atau pengurangan berat tidak sah saat status `TERKUNCI` yang langsung memicu alarm **Buzzer Pasif** dan peringatan merah di dashboard.
- **Komunikasi Dua Arah (MQTT):** Menggunakan protokol MQTT (*EMQX Broker*) untuk pengiriman telemetri instan (`sparc/nuel/telemetry`) dan pengiriman perintah jarak jauh (`LOCK`, `UNLOCK`, `TARE`, `MUTE_ALARM`) ke topik `sparc/nuel/command`.
- **Pencatatan Log Otomatis (MySQL):** *Bridge* Python mendengarkan setiap *event* penting dari broker MQTT dan menyimpannya ke database `sparc_db` untuk ditampilkan pada tabel riwayat aktivitas.

---

## Arsitektur Sistem
```text
[ ESP32 Hardware ]  <--- MQTT (TCP 1883) --->  [ Broker EMQX ]
                                                     |
                       +-----------------------------+-----------------------------+
                       | (WebSocket WSS 8084)                                      | (MQTT Subscribe)
                       v                                                           v
            [ Web Dashboard UI ]  <--- Fetch API (PHP) ---  [ MySQL (sparc_db) ] <--- [ Python Bridge ]
```

---

## Struktur Direktori
```text
sparc-dashboard/
├── api/
│   ├── config.php                        # Konfigurasi koneksi PDO ke MySQL
│   └── logs.php                          # Endpoint REST API untuk mengambil 30 log terbaru
├── assets/
│   ├── SPARC_logo_horizontal_light_bg.png
│   ├── SPARC_logo_icon.png
│   └── SPARC_logo_icon_square.png        # Favicon rasio 1:1
├── bridge/
│   └── mqtt_to_mysql.py                  # Subscriber MQTT yang menyimpan event ke MySQL
├── app.js                                # Logika MQTT.js, filter aktivitas & render tabel
├── index.html                            # Antarmuka utama dashboard SPARC
├── style.css                             # Styling tema SPARC (Plus Jakarta Sans)
└── README.md                             # Dokumentasi proyek
```

---

## Cara Menjalankan Sistem

### 1. Persiapan Database (XAMPP)
1. Jalankan layanan **Apache** dan **MySQL** melalui XAMPP Control Panel.
2. Buka `http://localhost/phpmyadmin` dan jalankan query SQL berikut:
   ```sql
   CREATE DATABASE IF NOT EXISTS sparc_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   USE sparc_db;

   CREATE TABLE sparc_logs (
       id INT AUTO_INCREMENT PRIMARY KEY,
       event_type VARCHAR(30) NOT NULL,
       isi_persen DECIMAL(5,2) NOT NULL,
       berat_g DECIMAL(7,2) NOT NULL,
       jumlah_paket INT NOT NULL,
       status_kunci VARCHAR(15) NOT NULL,
       tamper_alert TINYINT(1) NOT NULL DEFAULT 0,
       waktu DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
   );
   ```

### 2. Menjalankan Jembatan MQTT ke MySQL
Pastikan library Python sudah terpasang (`pip install paho-mqtt mysql-connector-python`), lalu jalankan skrip *bridge*:
```bash
python sparc-dashboard/bridge/mqtt_to_mysql.py
```

### 3. Membuka Web Dashboard
Pastikan folder `sparc-dashboard` sudah tertaut di dalam `C:\xampp\htdocs\sparc-dashboard`, lalu akses melalui browser:
```text
http://localhost/sparc-dashboard/
```
Pastikan indikator status di pojok kanan atas berubah menjadi hijau (**`MQTT: Terhubung`**).

---

## Format Payload MQTT

### Telemetri (`sparc/nuel/telemetry` — ESP32 $\rightarrow$ Dashboard & DB)
```json
{
  "event": "PAKET_MASUK",
  "isi_persen": 45.0,
  "berat_g": 320.5,
  "jumlah_paket": 1,
  "status_kunci": "TERKUNCI",
  "tamper_alert": 0,
  "save_log": true
}
```
*Nilai `event` yang didukung:* `PAKET_MASUK`, `PAKET_KELUAR`, `LOCK_CHANGED`, `TAMPER_ALERT`.

### Perintah Kontrol (`sparc/nuel/command` — Dashboard $\rightarrow$ ESP32)
```json
{
  "command": "LOCK"
}
```
*Nilai `command` yang didukung:* `LOCK`, `UNLOCK`, `TARE`, `MUTE_ALARM`.