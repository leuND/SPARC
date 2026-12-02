"""SPARC Cloud Backend.

- Subscribe telemetri ESP32 dari broker MQTT, validasi (Pydantic), lalu simpan
  event penting ke TiDB Cloud (tabel ``sparc_logs``).
- Menyediakan REST API untuk dashboard.

Kontrak data: lihat ``docs/CONTRACT.md`` di root repo.
"""

import json
import logging
import os
import secrets
import threading
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

import paho.mqtt.client as mqtt
import pymysql
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

load_dotenv()

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
log = logging.getLogger("sparc")


# ---------------------------------------------------------------------------
# Konfigurasi (semua lewat environment variable)
# ---------------------------------------------------------------------------
def env_bool(name: str, default: bool = False) -> bool:
    val = os.getenv(name)
    if val is None or val.strip() == "":
        return default
    return val.strip().lower() in ("1", "true", "yes", "on")


DB_CONFIG = {
    "host": os.getenv("TIDB_HOST"),
    "port": int(os.getenv("TIDB_PORT", "4000")),
    "user": os.getenv("TIDB_USER"),
    "password": os.getenv("TIDB_PASSWORD"),
    "database": os.getenv("TIDB_DB", "sparc_db"),
    "cursorclass": pymysql.cursors.DictCursor,
    "ssl": {"ssl": {}},  # TLS pakai sertifikat sistem (wajib untuk TiDB Cloud)
    "connect_timeout": int(os.getenv("DB_CONNECT_TIMEOUT", "10")),
    "read_timeout": int(os.getenv("DB_READ_TIMEOUT", "15")),
    "write_timeout": int(os.getenv("DB_WRITE_TIMEOUT", "15")),
    # Kolom `waktu` bertipe TIMESTAMP (disimpan UTC oleh TiDB). Sesi dipaksa UTC supaya
    # nilai yang dibaca pasti UTC, lalu dikonversi ke WIB di _normalize_row().
    "init_command": "SET time_zone = '+00:00'",
}

# Waktu Indonesia Barat (UTC+7, tanpa DST). Offset tetap -> tidak butuh paket tzdata di Windows.
WIB = timezone(timedelta(hours=7), "WIB")

MQTT_BROKER = os.getenv("MQTT_BROKER", "te611ce3.ala.asia-southeast1.emqxsl.com")
MQTT_TLS = env_bool("MQTT_TLS", True)
MQTT_PORT = int(os.getenv("MQTT_PORT") or (8883 if MQTT_TLS else 1883))
MQTT_USERNAME = os.getenv("MQTT_USERNAME", "")
MQTT_PASSWORD = os.getenv("MQTT_PASSWORD", "")
MQTT_TOPIC = os.getenv("MQTT_TOPIC_TELEMETRY", "sparc/nuel/telemetry")
MQTT_CLIENT_ID = f"sparc-backend-{secrets.token_hex(4)}"

ALLOWED_ORIGINS = [
    o.strip() for o in os.getenv("ALLOWED_ORIGINS", "*").split(",") if o.strip()
] or ["*"]
ENABLE_TEST_ENDPOINT = env_bool("ENABLE_TEST_ENDPOINT", False)


# ---------------------------------------------------------------------------
# Kontrak data
# ---------------------------------------------------------------------------
# LOCKED / UNLOCK_KEYPAD / UNLOCK_DASHBOARD menggantikan LOCK_CHANGED (lihat docs/CONTRACT.md).
SAVED_EVENTS = frozenset(
    {
        "PACKAGE_DEPOSITED",
        "PACKAGE_REMOVED",
        "LOCKED",
        "UNLOCK_KEYPAD",
        "UNLOCK_DASHBOARD",
        "TAMPER_ALERT",
        "PIN_WRONG",
    }
)
TEST_EVENT = "CC_TEST"

_TRUE_STR = {"1", "true"}
_FALSE_STR = {"0", "false"}


def parse_bool_flag(value) -> bool:
    """Terima bool, 0/1, atau string "0"/"1"/"true"/"false" (case-insensitive)."""
    if isinstance(value, bool):
        return value
    if isinstance(value, int) and value in (0, 1):
        return bool(value)
    if isinstance(value, str):
        s = value.strip().lower()
        if s in _TRUE_STR:
            return True
        if s in _FALSE_STR:
            return False
    raise ValueError("harus boolean, 0/1, atau '0'/'1'/'true'/'false'")


class TelemetryPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")

    event: str = Field(pattern=r"^[A-Z0-9_]{1,30}$")  # kolom VARCHAR(30)
    isi_persen: float = Field(ge=0, le=100)
    berat_g: float = Field(ge=-99999.99, le=99999.99)  # kolom DECIMAL(7,2)
    jumlah_paket: int = Field(ge=0, le=2_147_483_647)  # kolom INT
    status_kunci: Literal["LOCKED", "UNLOCKED"]
    tamper_alert: bool = False
    save_log: Optional[bool] = None

    @field_validator("tamper_alert", "save_log", mode="before")
    @classmethod
    def _parse_flag(cls, v):
        if v is None:
            return v
        return parse_bool_flag(v)


def should_save(p: TelemetryPayload) -> bool:
    """save_log=true -> simpan; save_log=false -> jangan; tidak ada -> cek daftar event."""
    if p.save_log is not None:
        return p.save_log
    return p.event in SAVED_EVENTS


# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------
def get_db_connection():
    return pymysql.connect(**DB_CONFIG)


def _err_name(e: Exception) -> str:
    """Ringkasan error tanpa pesan mentah (pesan pymysql bisa memuat host/user)."""
    code = e.args[0] if getattr(e, "args", None) and isinstance(e.args[0], int) else None
    return f"{type(e).__name__}" + (f"({code})" if code is not None else "")


def insert_log(p: TelemetryPayload) -> None:
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                """
                INSERT INTO sparc_logs
                (event_type, isi_persen, berat_g, jumlah_paket, status_kunci, tamper_alert)
                VALUES (%s, %s, %s, %s, %s, %s)
                """,
                (
                    p.event,
                    p.isi_persen,
                    p.berat_g,
                    p.jumlah_paket,
                    p.status_kunci,
                    1 if p.tamper_alert else 0,
                ),
            )
        conn.commit()
    finally:
        conn.close()


def check_db() -> bool:
    conn = None
    try:
        conn = get_db_connection()
        with conn.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
        return True
    except Exception as e:  # noqa: BLE001
        log.warning("[DB] health check gagal: %s", _err_name(e))
        return False
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:  # noqa: BLE001
                pass


# ---------------------------------------------------------------------------
# MQTT
# ---------------------------------------------------------------------------
mqtt_state = {"connected": False}
_state_lock = threading.Lock()


def _set_connected(value: bool) -> None:
    with _state_lock:
        mqtt_state["connected"] = value


def process_message(raw: bytes) -> str:
    """Proses satu pesan MQTT. Tidak pernah melempar exception.

    Return: "invalid" | "skipped" | "saved" | "db_error".
    """
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        log.warning("[MQTT] payload bukan JSON valid (%d byte), dibuang", len(raw))
        return "invalid"
    if not isinstance(data, dict):
        log.warning("[MQTT] payload JSON bukan object, dibuang")
        return "invalid"
    try:
        payload = TelemetryPayload.model_validate(data)
    except ValidationError as e:
        fields = ", ".join(".".join(str(x) for x in err["loc"]) for err in e.errors())
        log.warning("[MQTT] payload tidak valid (field: %s), dibuang", fields)
        return "invalid"

    if not should_save(payload):
        log.debug("[MQTT] event=%s tidak disimpan", payload.event)
        return "skipped"
    try:
        insert_log(payload)
    except Exception as e:  # noqa: BLE001
        log.error("[DB] gagal simpan event=%s: %s", payload.event, _err_name(e))
        return "db_error"
    log.info("[DB] tersimpan event=%s berat=%sg", payload.event, payload.berat_g)
    return "saved"


def on_connect(client, userdata, flags, reason_code, properties=None):
    if getattr(reason_code, "is_failure", False):
        _set_connected(False)
        log.warning("[MQTT] koneksi ditolak broker: %s", reason_code)
        return
    _set_connected(True)
    client.subscribe(MQTT_TOPIC, qos=1)
    log.info("[MQTT] terhubung ke %s:%s, subscribe %s", MQTT_BROKER, MQTT_PORT, MQTT_TOPIC)


def on_disconnect(client, userdata, disconnect_flags, reason_code, properties=None):
    _set_connected(False)
    log.warning("[MQTT] terputus (%s), mencoba reconnect otomatis...", reason_code)


def on_message(client, userdata, msg):
    try:
        process_message(msg.payload)
    except Exception:  # noqa: BLE001 - jangan sampai thread MQTT mati
        log.exception("[MQTT] error tak terduga saat memproses pesan")


def create_mqtt_client() -> mqtt.Client:
    if not MQTT_USERNAME or not MQTT_PASSWORD:
        raise RuntimeError("MQTT_USERNAME and MQTT_PASSWORD must be configured")
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=MQTT_CLIENT_ID)
    client.username_pw_set(MQTT_USERNAME, MQTT_PASSWORD)
    client.on_connect = on_connect
    client.on_disconnect = on_disconnect
    client.on_message = on_message
    client.reconnect_delay_set(min_delay=1, max_delay=30)
    if MQTT_TLS:
        client.tls_set()
    return client


@asynccontextmanager
async def lifespan(app: FastAPI):
    client = create_mqtt_client()
    # Non-blocking: server tetap start walau broker sedang down; loop_start
    # akan terus mencoba (re)connect di thread background.
    client.connect_async(MQTT_BROKER, MQTT_PORT, keepalive=60)
    client.loop_start()
    log.info("[MQTT] client_id=%s, menghubungkan ke %s:%s (TLS=%s)",
             MQTT_CLIENT_ID, MQTT_BROKER, MQTT_PORT, MQTT_TLS)
    app.state.mqtt_client = client
    try:
        yield
    finally:
        client.disconnect()
        client.loop_stop()
        _set_connected(False)


# ---------------------------------------------------------------------------
# REST API
# ---------------------------------------------------------------------------
app = FastAPI(title="SPARC Cloud Backend", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.get("/")
def health_check():
    with _state_lock:
        connected = mqtt_state["connected"]
    return {
        "status": "online",
        "service": "SPARC FastAPI + TiDB Cloud",
        "mqtt_connected": connected,
        "db_ok": check_db(),
    }


def to_wib_iso(dt: datetime) -> str:
    """DATETIME naive dari DB (UTC) -> ISO 8601 WIB, mis. '2026-11-13T21:48:13+07:00'."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(WIB).isoformat()


def _normalize_row(row: dict) -> dict:
    if "tamper_alert" in row and row["tamper_alert"] is not None:
        row["tamper_alert"] = bool(int(row["tamper_alert"]))
    if isinstance(row.get("waktu"), datetime):
        row["waktu"] = to_wib_iso(row["waktu"])
    return row


@app.get("/api/logs")
def get_logs(
    limit: int = Query(30, ge=1, le=200),
    event_type: Optional[str] = Query(None, min_length=1, max_length=30),
):
    conn = None
    try:
        conn = get_db_connection()
        with conn.cursor() as cursor:
            if event_type:
                cursor.execute(
                    "SELECT * FROM sparc_logs WHERE event_type = %s ORDER BY id DESC LIMIT %s",
                    (event_type, limit),
                )
            else:
                cursor.execute("SELECT * FROM sparc_logs ORDER BY id DESC LIMIT %s", (limit,))
            rows = [_normalize_row(r) for r in cursor.fetchall()]
    except Exception as e:  # noqa: BLE001
        log.error("[DB] gagal ambil logs: %s", _err_name(e))
        raise HTTPException(status_code=500, detail="Gagal mengambil data dari database")
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:  # noqa: BLE001
                pass
    return {"status": "ok", "count": len(rows), "data": rows}


@app.get("/api/events")
def get_events():
    events = sorted(SAVED_EVENTS)
    return {"status": "ok", "count": len(events), "data": events}


@app.post("/api/test-insert")
def test_insert():
    if not ENABLE_TEST_ENDPOINT:
        raise HTTPException(status_code=404, detail="Not Found")
    sample = TelemetryPayload(
        event=TEST_EVENT,
        isi_persen=50.0,
        berat_g=600.0,
        jumlah_paket=1,
        status_kunci="LOCKED",
        tamper_alert=False,
        save_log=True,
    )
    try:
        insert_log(sample)
    except Exception as e:  # noqa: BLE001
        log.error("[DB] test-insert gagal: %s", _err_name(e))
        raise HTTPException(status_code=500, detail="Gagal menyimpan data uji")
    return {"status": "inserted", "payload": sample.model_dump()}
