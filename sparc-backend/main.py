import json
import os
from contextlib import asynccontextmanager
import paho.mqtt.client as mqtt
import pymysql
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

load_dotenv()

# Konfigurasi TiDB Cloud
DB_CONFIG = {
    "host": os.getenv("TIDB_HOST"),
    "port": int(os.getenv("TIDB_PORT", 4000)),
    "user": os.getenv("TIDB_USER"),
    "password": os.getenv("TIDB_PASSWORD"),
    "database": os.getenv("TIDB_DB", "sparc_db"),
    "cursorclass": pymysql.cursors.DictCursor,
    "ssl": {"ssl": {}},  # Menggunakan sertifikat TLS sistem tanpa file .pem manual
}

MQTT_BROKER = os.getenv("MQTT_BROKER", "broker.emqx.io")
MQTT_PORT = int(os.getenv("MQTT_PORT", 1883))
MQTT_TOPIC = os.getenv("MQTT_TOPIC_TELEMETRY", "sparc/nuel/telemetry")


def get_db_connection():
    return pymysql.connect(**DB_CONFIG)


def save_telemetry_to_db(payload: dict):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            sql = """
                INSERT INTO sparc_logs 
                (event_type, isi_persen, berat_g, jumlah_paket, status_kunci, tamper_alert)
                VALUES (%s, %s, %s, %s, %s, %s)
            """
            cursor.execute(
                sql,
                (
                    payload.get("event", "TELEMETRY"),
                    float(payload.get("isi_persen", 0)),
                    float(payload.get("berat_g", 0)),
                    int(payload.get("jumlah_paket", 0)),
                    str(payload.get("status_kunci", "LOCKED")),
                    1 if payload.get("tamper_alert") else 0,
                ),
            )
        conn.commit()
        print(f"[DB SAVED] Event={payload.get('event')} | Berat={payload.get('berat_g')}g")
    except Exception as e:
        print(f"[DB ERROR] Gagal simpan data: {e}")
    finally:
        conn.close()


# Callback MQTT
def on_connect(client, userdata, flags, reason_code, properties=None):
    print(f"[MQTT] Terhubung ke {MQTT_BROKER} (code: {reason_code})")
    client.subscribe(MQTT_TOPIC)
    print(f"[MQTT] Mendengarkan topik: {MQTT_TOPIC}")


def on_message(client, userdata, msg):
    try:
        raw_text = msg.payload.decode("utf-8")
        data = json.loads(raw_text)
        print(f"[MQTT IN] {data}")
        save_telemetry_to_db(data)
    except json.JSONDecodeError:
        print(f"[MQTT WARN] Payload bukan JSON valid: {msg.payload}")
    except Exception as e:
        print(f"[MQTT ERROR] {e}")


mqtt_client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
mqtt_client.on_connect = on_connect
mqtt_client.on_message = on_message


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: jalankan MQTT listener di thread background
    mqtt_client.connect(MQTT_BROKER, MQTT_PORT, 60)
    mqtt_client.loop_start()
    yield
    # Shutdown: hentikan MQTT secara bersih
    mqtt_client.loop_stop()
    mqtt_client.disconnect()


app = FastAPI(title="SPARC Cloud Backend", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def health_check():
    return {"status": "online", "service": "SPARC FastAPI + TiDB Cloud"}


@app.get("/api/logs")
def get_logs(limit: int = 30):
    try:
        conn = get_db_connection()
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT * FROM sparc_logs ORDER BY id DESC LIMIT %s", (limit,)
            )
            rows = cursor.fetchall()
        conn.close()
        return {"status": "ok", "count": len(rows), "data": rows}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/test-insert")
def test_insert():
    sample_data = {
        "event": "TEST_CONNECTION",
        "isi_persen": 50.0,
        "berat_g": 600.0,
        "jumlah_paket": 1,
        "status_kunci": "LOCKED",
        "tamper_alert": False,
    }
    save_telemetry_to_db(sample_data)
    return {"status": "inserted", "payload": sample_data}