# Kontrak Data SPARC (final)

Dokumen ini adalah acuan tunggal untuk **firmware ESP32**, **backend** (`sparc-backend/main.py`)
dan **dashboard** (`sparc-dashboard/app.js`). Kalau ada yang ingin mengubah kontrak, ubah di sini
dulu, lalu sesuaikan ketiganya sekaligus.

## Topik MQTT (broker EMQX Cloud Serverless)

Host demo: `te611ce3.ala.asia-southeast1.emqxsl.com`.

| Topik | Arah | Isi |
|---|---|---|
| `sparc/nuel/telemetry` | ESP32 → backend & dashboard | Telemetri / event (JSON, lihat di bawah) |
| `sparc/nuel/command` | Dashboard → ESP32 | `{"command": "LOCK" \| "UNLOCK" \| "TARE" \| "MUTE_ALARM"}` |

Port: ESP32 & backend pakai MQTT over TLS `8883`; dashboard pakai WSS `8084` (`/mqtt`).
Perintah **tidak** lewat backend; dashboard publish langsung ke broker.
Setiap client memakai kredensial EMQX lokal yang tidak boleh di-commit. Beri hak topic minimum:
backend subscribe telemetry, dashboard subscribe telemetry/publish command, dan ESP32
subscribe command/publish telemetry. Kredensial yang dipakai dashboard browser terlihat oleh
pengguna halaman; jangan gunakan akun demo pada deployment publik.

## Payload telemetri

```json
{"event":"PACKAGE_DEPOSITED","isi_persen":75,"berat_g":1250,"jumlah_paket":2,"status_kunci":"LOCKED","tamper_alert":false}
```

| Field | Tipe | Wajib | Aturan |
|---|---|---|---|
| `event` | string | ya | Huruf besar/angka/`_`, maks 30 karakter. Lihat daftar event. |
| `isi_persen` | number | ya | 0–100 |
| `berat_g` | number | ya | gram, -99999.99 s.d. 99999.99 (kolom `DECIMAL(7,2)`) |
| `jumlah_paket` | integer | ya | ≥ 0 (kolom `INT`) |
| `status_kunci` | string | ya | **hanya** `"LOCKED"` atau `"UNLOCKED"` |
| `tamper_alert` | boolean | tidak (default `false`) | `true`/`false`. Backend juga menerima `0`/`1` dan `"0"`/`"1"`/`"true"`/`"false"`; string `"0"` = **false**. |
| `save_log` | boolean | tidak | Paksa simpan (`true`) / paksa tidak simpan (`false`). |

Field lain diabaikan (boleh ditambah untuk debug, mis. `rssi`). Payload yang tidak memenuhi tabel di
atas (atau bukan JSON object) **dibuang** backend dengan log warning.

## Daftar event

| `event` | Disimpan ke DB? | Kapan dikirim |
|---|---|---|
| `TELEMETRY` | **Tidak** | Update periodik untuk tampilan real-time (mis. tiap 1–2 detik). |
| `PACKAGE_DEPOSITED` | Ya | Paket baru terdeteksi masuk (berat naik & stabil). |
| `PACKAGE_REMOVED` | Ya | Paket diambil (berat turun) saat tidak terkunci / setelah PIN benar. |
| `LOCKED` | Ya | Kabinet dikunci (dari keypad, perintah `LOCK`, atau kunci otomatis). |
| `UNLOCK_KEYPAD` | Ya | Kabinet dibuka setelah PIN benar di keypad. |
| `UNLOCK_DASHBOARD` | Ya | Kabinet dibuka setelah firmware menjalankan perintah `UNLOCK` dari dashboard. |
| `TAMPER_ALERT` | Ya | Pembukaan paksa / berat berkurang saat `LOCKED`. Kirim `tamper_alert: true`. |
| `PIN_WRONG` | Ya | PIN salah di keypad. |

`LOCK_CHANGED` (kontrak lama) sudah diganti tiga event di atas. Baris lama dengan `LOCK_CHANGED`
tetap ada di database dan masih ditampilkan dashboard sebagai "Status Kunci (lama)", tetapi
firmware tidak boleh mengirimnya lagi. Catatan: event `LOCKED` sengaja sama dengan nilai
`status_kunci` `"LOCKED"`; keduanya field berbeda, jadi tidak bentrok.

## Siklus alarm tamper

- Firmware mengirim `tamper_alert: true` bersama `TAMPER_ALERT`, lalu **mempertahankannya** (latch)
  di setiap pesan berikutnya, baik `TELEMETRY` maupun event tersimpan lain, sampai menerima
  `MUTE_ALARM` atau kabinet dibuka (`UNLOCK_KEYPAD` / `UNLOCK_DASHBOARD`).
- Pesan yang mengakhiri latch sudah membawa `tamper_alert: false` (termasuk pesan `UNLOCK_*` itu
  sendiri), dan buzzer berhenti saat itu juga.
- Setelah latch hilang, pembukaan paksa berikutnya memicu `TAMPER_ALERT` baru dan latch aktif lagi.
- Suara alarm hanya berasal dari buzzer pasif di kabinet. Dashboard tidak membunyikan suara; semua
  layar menampilkan banner selama `tamper_alert` bernilai `true`.

## Aturan simpan (backend)

Simpan ke `sparc_logs` jika:

```
save_log == true
ATAU (save_log tidak ada DAN event ∈ {PACKAGE_DEPOSITED, PACKAGE_REMOVED, LOCKED, UNLOCK_KEYPAD, UNLOCK_DASHBOARD, TAMPER_ALERT, PIN_WRONG})
```

`save_log == false` → tidak pernah disimpan, apa pun event-nya.

## Tabel `sparc_db.sparc_logs` (skema tidak boleh diubah)

Tipe kolom (diverifikasi dengan `SHOW COLUMNS`): `id INT AUTO_INCREMENT`, `event_type VARCHAR(30)`,
`isi_persen DECIMAL(5,2)`, `berat_g DECIMAL(7,2)`, `jumlah_paket INT`, `status_kunci VARCHAR(15)`,
`tamper_alert TINYINT(1)`, `waktu TIMESTAMP DEFAULT CURRENT_TIMESTAMP`. Batas validasi backend mengikuti tipe ini.

| Kolom | Isi dari payload |
|---|---|
| `id` | auto increment |
| `event_type` | `event` |
| `isi_persen`, `berat_g`, `jumlah_paket`, `status_kunci` | field yang sama |
| `tamper_alert` | `1`/`0` (dikembalikan API sebagai `true`/`false`) |
| `waktu` | `TIMESTAMP`, diisi otomatis saat insert (disimpan UTC). API mengembalikannya sebagai ISO 8601 **WIB**, mis. `"2026-11-13T21:48:13+07:00"`. |

`event_type = 'CC_TEST'` dicadangkan untuk data uji (boleh dihapus kapan saja).

## REST API (backend)

- `GET /` → `{"status":"online","service":"...","mqtt_connected":bool,"db_ok":bool}`
- `GET /api/logs?limit=30&event_type=...` → `{"status":"ok","count":n,"data":[...]}` (`limit` 1–200)
- `POST /api/test-insert` → hanya jika `ENABLE_TEST_ENDPOINT=true`, selain itu 404.

## Catatan untuk penulis firmware

- Kirim `TELEMETRY` berkala **dan** event khusus saat kejadian terjadi (event khusus juga membawa
  semua field supaya baris DB lengkap).
- Saat `SIMULATE_LOADCELL=1`, firmware memperkirakan perubahan berat 100 g per paket jika jarak
  ToF berubah minimal 5 mm setelah lid tertutup dan stabil 2 detik (jarak berkurang = masuk;
  bertambah = diambil). Event `PACKAGE_DEPOSITED` dan `PACKAGE_REMOVED` dikirim tanpa
  `save_log:false`, sehingga tetap disimpan ke database sama seperti saat memakai load cell asli.
- Pakai client ID unik (mis. `sparc-esp32-<MAC>`), subscribe ulang `sparc/nuel/command` setiap reconnect.
- `status_kunci` jangan pakai bahasa Indonesia (`TERKUNCI`/`TERBUKA`) — akan ditolak backend.
- Kirim `tamper_alert` sebagai boolean JSON (`true`/`false`), bukan string.
- Setiap perubahan kunci dilaporkan, apa pun sumbernya: `LOCKED` setiap kali mengunci, `UNLOCK_KEYPAD`
  setelah PIN benar, `UNLOCK_DASHBOARD` setelah menjalankan perintah `UNLOCK`. Dengan begitu dashboard
  dan log selalu tahu status kunci yang sebenarnya dan siapa yang membukanya.
