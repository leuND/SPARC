# SPARC — Smart Package Reception Cabinet (Dashboard)

**SPARC** adalah kabinet penerima paket pintar berbasis **ESP32**: memantau kapasitas (ToF
**VL53L0X**) dan berat (load cell **HX711**) secara real-time, keamanan berlapis (PIN **keypad 4x4**,
deteksi **tamper** + buzzer), dan dashboard web dengan riwayat aktivitas di **TiDB Cloud**.

Dashboard ini adalah web statis (HTML/CSS/JS, bisa di-install sebagai **PWA**). Tidak lagi memakai
XAMPP/PHP; kode lama ada di `_archive/xampp/`.

---

## Arsitektur

```text
[ ESP32 ] --MQTT/TLS 8883--> [ EMQX Cloud Serverless ] <--MQTT/TLS 8883-- [ Backend FastAPI ] --TLS--> [ TiDB Cloud ]
                              ^      |                        ^                       (sparc_logs)
              perintah (WSS 8084)    | telemetri (WSS 8084)   | GET /api/logs
                              |      v                        |
                          [ Dashboard (web statis / PWA) ] ---+
```

- **Real-time**: dashboard subscribe `sparc/nuel/telemetry` langsung dari broker (WSS 8084).
- **Perintah**: tombol Kunci/Buka/Tare/Matikan Alarm publish `{"command": "..."}` langsung ke
  `sparc/nuel/command`. Backend tidak dilibatkan.
- **Riwayat**: backend menyimpan event penting ke TiDB; dashboard mengambilnya via
  `GET {API_BASE}/api/logs?limit=30` saat halaman dibuka dan setiap ada event yang disimpan.
- Broker demo: `te611ce3.ala.asia-southeast1.emqxsl.com`. Dashboard memakai WSS `8084/mqtt`;
  backend memakai MQTT/TLS `8883`. Topic tetap `sparc/nuel/telemetry` dan `sparc/nuel/command`.

Kontrak payload: [`../docs/CONTRACT.md`](../docs/CONTRACT.md). Backend: [`../sparc-backend/README.md`](../sparc-backend/README.md).

---

## Struktur

```text
sparc-dashboard/
├── assets/                    # Logo (SPARC_logo_icon_square.png = favicon & ikon PWA)
├── config.js                  # API_BASE, URL broker, topik MQTT  ← ubah saat deploy
├── config.local.js            # Kredensial browser lokal; di-ignore Git, jangan dibagikan
├── config.local.example.js    # Template tanpa kredensial
├── app.js                     # Logika MQTT.js, muat log, filter & render tabel
├── index.html                 # UI utama (load config.js sebelum app.js, daftar service worker)
├── manifest.json              # Manifest PWA (display: standalone)
├── sw.js                      # Service worker: cache file statis saja (API & broker tidak di-cache)
├── style.css                  # Tema SPARC + responsif < 600px
└── readme_sparc_dashboard.md
```

---

## Menjalankan lokal

1. Salin `sparc-backend/.env.example` menjadi `sparc-backend/.env`, lalu isi kredensial TiDB
   dan MQTT EMQX (`MQTT_USERNAME`, `MQTT_PASSWORD`). Backend memakai TLS port 8883.
2. Salin `config.local.example.js` menjadi `config.local.js`, lalu isi kredensial browser EMQX.
   Gunakan akun browser terpisah dengan ACL minimum: subscribe telemetry, publish command.
   File ini di-ignore Git dan tidak boleh dimasukkan ke ZIP atau deploy publik.
3. Jalankan backend (lihat `sparc-backend/README.md`) di `http://localhost:8000`.
4. Sajikan dashboard:
   ```bash
   cd sparc-dashboard
   python -m http.server 5500
   ```
5. Buka `http://localhost:5500`. Badge kanan atas harus **MQTT: Terhubung** dan tabel terisi.

Service worker hanya aktif di `http://localhost` atau HTTPS. Setelah mengubah file statis, naikkan
versi `CACHE` di `sw.js` (mis. `sparc-static-v2`) supaya klien mengambil versi baru.

## Deploy (catatan)

- Hosting statis apa saja (GitHub Pages, Netlify, Vercel, dsb.). Ubah `API_BASE` di `config.js` ke
  URL backend produksi, dan isi `ALLOWED_ORIGINS` di backend dengan URL dashboard.
- Dashboard di HTTPS wajib memanggil backend lewat HTTPS juga (mixed content diblokir browser).
- Jangan deploy `config.local.js` atau memakai ulang kredensial demo: nilai yang dikirim ke browser
  dapat dilihat pengunjung. Tentukan model auth deployment terpisah sebelum dashboard dipublikasikan.

---

## Nilai yang ditampilkan

| Data | Nilai di payload / DB | Label di UI |
|---|---|---|
| Status kunci | `LOCKED` / `UNLOCKED` | Terkunci / Terbuka |
| Event | `PACKAGE_DEPOSITED`, `PACKAGE_REMOVED`, `LOCKED`, `UNLOCK_KEYPAD`, `UNLOCK_DASHBOARD`, `TAMPER_ALERT`, `PIN_WRONG` | Paket Masuk, Paket Diambil, Dikunci, Dibuka via Keypad, Dibuka via Dashboard, Peringatan Tamper, PIN Salah |
| Event lama | `LOCK_CHANGED` (baris sebelum kontrak diganti) | Status Kunci (lama) |
| Tamper | `true`/`false` (atau `0`/`1`) | Banner merah + tombol Matikan Alarm |
| Waktu | ISO 8601 WIB dari API (`2026-11-13T21:48:13+07:00`) | `13 Nov 2026, 21.48.13 WIB` (selalu WIB, apa pun zona waktu perangkat) |

Event `TELEMETRY` hanya memperbarui kartu real-time, tidak muncul di tabel riwayat.

### Perintah (`sparc/nuel/command`)

```json
{"command": "LOCK"}
```

Nilai: `LOCK`, `UNLOCK`, `TARE`, `MUTE_ALARM`.
