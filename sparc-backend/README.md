# SPARC Backend (FastAPI + TiDB Cloud + MQTT)

Backend ini:

1. **Subscribe** telemetri ESP32 dari broker MQTT (`sparc/nuel/telemetry`).
2. **Validasi** payload pakai Pydantic (payload rusak di-log lalu dibuang, thread MQTT tidak crash).
3. **Simpan** event penting ke TiDB Cloud (`sparc_db.sparc_logs`) sesuai aturan simpan.
4. Menyediakan **REST API** untuk dashboard.

Perintah (LOCK/UNLOCK/TARE/MUTE_ALARM) **tidak** lewat backend: dashboard publish
langsung ke `sparc/nuel/command` via WSS 8084.

Kontrak payload lengkap: [`../docs/CONTRACT.md`](../docs/CONTRACT.md).

## Jalan lokal

```bash
cd sparc-backend
python -m venv .venv
# Windows: .venv\Scripts\activate    | Linux/Mac: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env      # lalu isi kredensial TiDB asli
# Isi MQTT_USERNAME dan MQTT_PASSWORD dengan akun EMQX lokal berhak minimum.
uvicorn main:app --reload --port 8000
```

Koneksi MQTT backend memakai TLS ke EMQX Cloud di port 8883. Jangan commit `.env`.

Cek: buka `http://localhost:8000/` → `{"status":"online","mqtt_connected":true,"db_ok":true,...}`.
Dokumentasi interaktif: `http://localhost:8000/docs`.

### Tes

```bash
pytest -q
```

Semua tes memakai DB & MQTT palsu (mock), jadi tidak butuh internet atau kredensial.

## Endpoint

| Method | Path | Keterangan |
|---|---|---|
| GET | `/` | Health check: `status`, `mqtt_connected` (bool), `db_ok` (bool, `SELECT 1`). Tidak membocorkan pesan error. |
| GET | `/api/events` | Daftar event tersimpan dari `SAVED_EVENTS`: `{"status":"ok","count":n,"data":[...]}`. Tidak mengakses database. |
| GET | `/api/logs?limit=30&event_type=PIN_WRONG` | `limit` 1–200 (default 30), `event_type` opsional. Respons `{"status":"ok","count":n,"data":[...]}`, urut `id` terbaru dulu. `tamper_alert` dikembalikan sebagai boolean, `waktu` sebagai ISO 8601 WIB (`+07:00`). |
| POST | `/api/test-insert` | Hanya aktif kalau `ENABLE_TEST_ENDPOINT=true` (selain itu 404). Menyisipkan baris `event_type = "CC_TEST"`. |

## Environment variable

| Nama | Default | Keterangan |
|---|---|---|
| `TIDB_HOST`, `TIDB_PORT`, `TIDB_USER`, `TIDB_PASSWORD`, `TIDB_DB` | – / `4000` / – / – / `sparc_db` | Kredensial TiDB Cloud (TLS otomatis). |
| `DB_CONNECT_TIMEOUT`, `DB_READ_TIMEOUT`, `DB_WRITE_TIMEOUT` | `10`, `15`, `15` | Timeout (detik) supaya request tidak menggantung. |
| `MQTT_BROKER` | `te611ce3.ala.asia-southeast1.emqxsl.com` | Host EMQX Cloud Serverless. |
| `MQTT_TLS` | `true` | TLS untuk koneksi backend ke broker. |
| `MQTT_PORT` | `8883` | Port MQTT over TLS. |
| `MQTT_USERNAME`, `MQTT_PASSWORD` | wajib diisi | Kredensial lokal EMQX; jangan commit atau tampilkan nilainya. |
| `MQTT_TOPIC_TELEMETRY` | `sparc/nuel/telemetry` | Topik yang di-subscribe. |
| `ALLOWED_ORIGINS` | `*` | Origin CORS, pisahkan koma. Di produksi isi URL dashboard. |
| `ENABLE_TEST_ENDPOINT` | `false` | Aktifkan `POST /api/test-insert`. |
| `LOG_LEVEL` | `INFO` | `DEBUG` untuk melihat event yang tidak disimpan. |
| `PORT` | – | Disediakan otomatis oleh Render/Koyeb. |

Client ID MQTT dibuat acak (`sparc-backend-xxxxxxxx`) setiap start supaya tidak
bentrok dengan client lain di broker publik. Koneksi MQTT non-blocking
(`connect_async` + `loop_start`) dengan reconnect otomatis 1–30 detik; server tetap
start walau broker sedang down, dan subscribe diulang setiap kali tersambung kembali.

## Deploy (belum di-deploy, ini panduannya)

Start command produksi:

```bash
uvicorn main:app --host 0.0.0.0 --port $PORT --workers 1
```

- Build command: `pip install -r requirements.txt`. Root directory: `sparc-backend`.
- Isi env var di dashboard Render/Koyeb (jangan upload `.env`).

**Kenapa wajib `--workers 1`?** Setiap worker uvicorn adalah proses terpisah yang
menjalankan subscriber MQTT sendiri. Dengan 2 worker, setiap pesan dari ESP32 diterima
2 kali dan **tersimpan dobel** di database. Jangan juga menjalankan lebih dari satu
instance/replica service ini dengan alasan yang sama.

**Catatan paket gratis:** Render (free) dan Koyeb (free/eco) bisa menidurkan service
saat tidak ada request HTTP. Saat tidur, subscriber MQTT ikut mati dan event dari ESP32
**hilang** (broker publik tidak menyimpan pesan untuk client yang offline). Solusi:
ping berkala ke `GET /` (mis. tiap 5–10 menit dengan UptimeRobot / cron-job.org), atau
pakai paket yang tidak tidur. Respons `GET /` juga sekaligus memantau `mqtt_connected`
dan `db_ok`.
